import * as NodeSocket from "@effect/platform-node/NodeSocket";
import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import { EnvironmentId, EnvironmentName, EnvironmentUnavailable } from "@loft/domain/Environment";
import type { Environment } from "@loft/domain/Environment";
import { ProjectId } from "@loft/domain/Project";
import { TemplateId } from "@loft/domain/Template";
import { NO_ZONE } from "@loft/domain/Zones";
import { projectOf } from "@loft/domain/testing/threads";
import { Environments } from "@loft/plugin/server/Environments";
import type { Woken } from "@loft/plugin/server/Environments";
import { Projects } from "@loft/plugin/server/Projects";
import { Hosts } from "@loft/plugin/server/Hosts";
import type { HostsBelow } from "@loft/plugin/server/Hosts";
import { Keychain } from "@loft/plugin/server/Keychain";
import { PortClosed, PortLost } from "@loft/plugin/server/PortConnection";
import type { PortConnection } from "@loft/plugin/server/PortConnection";
import { CraftId } from "@loft/plugin-crafts/contract/CraftId";
import { CraftPages } from "@loft/plugin-crafts/contract/CraftPages";
import type { KnownCraft } from "@loft/plugin-crafts/contract/CraftPages";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Socket from "effect/socket/Socket";

import type { OpenPortal } from "../src/Portal.ts";
import { Crafts } from "../src/server/Crafts.ts";
import { PortalStoreTest } from "../src/server/PortalStoreTest.ts";
import { PortalsLive } from "../src/server/PortalsLive.ts";

export const HOME = "https://loft.example";
export const DOMAIN = "pages.example";
export const PROJECT = ProjectId.make("5a0b9f0e-6d1c-4a51-9d0c-1f3a7b0c2d01");

const environmentOf = (name: string, last: number): Environment => ({
  id: EnvironmentId.make(`6a0e0a5c-6d0c-4a51-9d0c-1f3a7b0c2d1${last}`),
  name: EnvironmentName.make(name),
  target: { _tag: "Local" },
  zones: NO_ZONE,
});
/** This machine, and a sandbox that sleeps. */
export const STUDIO = environmentOf("studio", 1);
export const ASLEEP: Environment = {
  ...environmentOf("night", 2),
  target: { _tag: "Made", templateId: TemplateId.make("7a0e0a5c-6d0c-4a51-9d0c-1f3a7b0c2d11") },
};
export const unavailable = (tag: EnvironmentUnavailable["reason"]["_tag"], detail: string) =>
  new EnvironmentUnavailable({ environment: ASLEEP.name, reason: { _tag: tag }, detail });
/** What comes of waking it, how often that was asked, and how often its server takes no connection after that. */
export const sleeper = {
  wakes: Effect.succeed<Woken>({ _tag: "Awake" }) as Effect.Effect<Woken, EnvironmentUnavailable>,
  asked: 0,
  isAwake: false,
  closedFor: 0,
};

export let inUse: Effect.Effect<ReadonlyArray<EnvironmentId>> = Effect.succeed([]);

const text = new TextEncoder();

const lost = (cause: Socket.SocketError) => new PortLost({ cause });
/** A connection to a port of this machine, as the server makes one. */
const connect = Effect.fnUntraced(function* (port: number) {
  const socket = yield* NodeSocket.makeNet({ host: "127.0.0.1", port, allowHalfOpen: true });
  const pull = yield* Socket.readerBytes(socket);
  const connection: PortConnection = {
    output: Stream.fromPull(
      Effect.succeed(
        Effect.mapError(pull, (error) =>
          error.reason._tag === "SocketCloseError" && error.reason.code === 1000 ? Cause.Done() : lost(error),
        ),
      ),
    ),
    input: Sink.unwrap(
      Effect.map(socket.writer, ({ writeAll }) => Sink.forEachArray((all) => Effect.mapError(writeAll(all), lost))),
    ),
  };
  return connection;
});

/** What the plugin has taken of the hosts that lead to Loft. */
export const taken = new Map<string, HostsBelow["answer"]>();

/** Whether the project was deleted, and can be restored. */
export const isDeleted = { now: false };

/** What Loft is for the plugin, with a project that has both environments. */
export const LoftHere = Layer.mergeAll(
  Layer.succeed(Hosts, {
    home: HOME,
    originOf: (host) => `https://${host}`,
    add: ({ domain, answer }) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          taken.set(domain, answer);
        }),
        () => Effect.sync(() => taken.delete(domain)),
      ),
  }),
  Layer.mock(Environments, {
    inUseOnSettle: (uses) =>
      Effect.sync(() => {
        inUse = uses;
      }),
    get: (id) => Effect.succeed(id === ASLEEP.id ? ASLEEP : STUDIO),
    ofProject: (id) =>
      Effect.succeed(id === PROJECT ? { main: STUDIO, all: [STUDIO, ASLEEP] } : { main: undefined, all: [] }),
    listening: ({ id }) =>
      id === ASLEEP.id
        ? Effect.fail(unavailable("Asleep", "it sleeps"))
        : Effect.succeed([
            { port: 22, program: "sshd", isOwn: false },
            { port: 5173, program: undefined, isOwn: true },
          ]),
    wake: () =>
      Effect.suspend(() => {
        sleeper.asked += 1;
        return Effect.tap(sleeper.wakes, ({ _tag }) =>
          Effect.sync(() => {
            sleeper.isAwake = _tag === "Awake";
          }),
        );
      }),
    connect: Effect.fnUntraced(function* ({ id }, port) {
      if (id === ASLEEP.id && !sleeper.isAwake) {
        return yield* unavailable("Asleep", "it sleeps");
      }
      if (id === ASLEEP.id && sleeper.closedFor > 0) {
        sleeper.closedFor -= 1;
        return yield* new PortClosed({ port });
      }
      return yield* Effect.mapError(connect(port), () => new PortClosed({ port }));
    }),
  }),
  Layer.mock(Projects, {
    list: Effect.sync(() => (isDeleted.now ? [] : [projectOf(PROJECT, { name: "Tides" })])),
  }),
  Layer.mock(Keychain, {
    seal: (name, secret) => Effect.succeed(text.encode(`${name} ${Redacted.value(secret)}`)),
    open: (name, sealed) => {
      const [of, secret = ""] = new TextDecoder().decode(sealed).split(" ");
      return Effect.succeed(of === name ? Option.some(Redacted.make(secret)) : Option.none());
    },
  }),
  Digest.layerWebCrypto,
  SecureRandom.layerWebCrypto,
  WithoutDatabase,
);

/** What agents have shown, and whether the plugin that has it runs. */
export const shown = { pages: new Map<CraftId, KnownCraft & { readonly html: string }>(), isOff: false };
export const POLICY = "sandbox allow-scripts; default-src 'none'";
export const craftOf = (html: string, more: Partial<KnownCraft> = {}): KnownCraft => {
  const craft = {
    id: CraftId.make(crypto.randomUUID()),
    projectId: PROJECT,
    title: "The tides",
    path: "docs/tides.html",
    ...more,
  };
  shown.pages.set(craft.id, { ...craft, html });
  return craft;
};
const CraftsHere = Layer.succeed(Crafts, {
  now: Effect.sync(() =>
    shown.isOff
      ? undefined
      : CraftPages.of({
          get: (id) => Effect.sync(() => shown.pages.get(id)),
          ofProject: (id) => Effect.sync(() => [...shown.pages.values()].filter(({ projectId }) => projectId === id)),
          page: (id) =>
            Effect.sync(() => {
              const page = shown.pages.get(id);
              return page && { html: page.html, policy: POLICY };
            }),
        }),
  ),
});

/** Portals over a store in memory. */
export const PortalsHere = PortalsLive.pipe(
  Layer.provideMerge(PortalStoreTest),
  Layer.provideMerge(CraftsHere),
  Layer.provideMerge(LoftHere),
);

export const wanted = (more: Partial<OpenPortal> = {}): OpenPortal => ({
  projectId: PROJECT,
  target: { _tag: "Port", environmentId: STUDIO.id, port: 5173 },
  name: "Tides",
  audience: "me",
  lasts: "day",
  ...more,
});
