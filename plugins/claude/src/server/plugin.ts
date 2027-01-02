import * as NodeServices from "@effect/platform-node/NodeServices";
import { EngineId } from "@loft/domain/Engine";
import type { Protocol } from "@loft/domain/Provider";
import type { Engine } from "@loft/engine/Engine";
import { Addresses } from "@loft/plugin/server/Addresses";
import { Engines } from "@loft/plugin/server/Engines";
import { Folder } from "@loft/plugin/server/Folder";
import { Harnesses } from "@loft/plugin/server/Harnesses";
import { Models } from "@loft/plugin/server/Models";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import { Setup } from "@loft/plugin/server/Setup";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as SqlClient from "effect/sql/SqlClient";

import { REGISTRY_OPTION } from "../registry.ts";
import { openSession } from "./ClaudeSession.ts";
import { Unreached } from "./Place.ts";
import type { Place } from "./Place.ts";
import { makePrograms } from "./Programs.ts";
import { entryPartsOf, makeSessionRows } from "./SessionRows.ts";
import { makePlans } from "./askingPlans.ts";
import type { Plans } from "./askingPlans.ts";
import { alwaysThinks } from "./alwaysThinks.ts";
import { makeClaudeCode } from "./claudeCode.ts";
import type { ClaudeCode } from "./claudeCode.ts";
import { lifetimesOf } from "./isolation.ts";
import { sweep } from "./leftovers.ts";
import { migrations } from "./migrations.ts";
import { makeOnHosts } from "./onHosts.ts";
import { makeOnServer } from "./onServer.ts";
import type { OnServerOptions } from "./onServer.ts";
import { ClaudeOptions } from "./options.ts";
import { installedProgram, platformHere } from "./processes.ts";
import { makeProgram } from "./program.ts";

interface ClaudeEngineOptions extends Omit<OnServerOptions, "providers"> {
  /** Whether the program is there. Until then nothing is offered that needs it. */
  readonly isThere?: () => boolean;
  readonly mostPrograms: number;
  readonly claudeCode: ClaudeCode;
  readonly plans: Plans;
}

const PROTOCOL: Protocol = "anthropic-messages";

/** Nothing listens here, so whoever is sent to it gets nowhere. */
const NOWHERE = "http://127.0.0.1:9";
/** Subagents have programs of their own, and so has everything that waits for a person. */
const MOST_PROGRAMS = 24;

export const makeClaudeEngine = Effect.fn("makeClaudeEngine")(function* ({
  isThere = () => true,
  mostPrograms,
  claudeCode,
  plans,
  ...onServer
}: ClaudeEngineOptions) {
  const beside = yield* makeOnServer({ ...onServer, providers: (yield* Models).providers });
  const onHosts = yield* makeOnHosts({ claudeCode, app: onServer.app, plans });
  const place: Place = {
    ...onHosts,
    reach: Effect.fnUntraced(function* (model) {
      const keeper = yield* onHosts.keeperOf(model);
      return keeper === undefined ? yield* beside.reach(model) : yield* onHosts.reach(model);
    }),
  };
  // Not all that there is: a session is to close with the scope of who opens it, and not with the plugin's.
  const services = Context.make(SqlClient.SqlClient, yield* SqlClient.SqlClient).pipe(
    Context.add(SecureRandom.SecureRandom, yield* SecureRandom.SecureRandom),
  );
  const programs = yield* makePrograms(mostPrograms);
  yield* sweep();
  const engine: Engine = {
    id: EngineId.make("claude"),
    name: "Claude Agent",
    can: { steer: true, goOn: false, streamCalls: true, compact: true },
    // Models of an account need no program here, so the engine is there before that is.
    get protocols() {
      return isThere() ? [PROTOCOL] : [];
    },
    options: ClaudeOptions,
    effortsOf: (model, efforts) => (alwaysThinks(model) ? efforts.filter((level) => level !== "off") : efforts),
    lifetimesOf,
    models: Effect.succeed([]),
    open: (options) => openSession({ ...options, place, programs }).pipe(Effect.provideContext(services)),
    forget: Effect.fnUntraced(function* (native) {
      const rows = yield* makeSessionRows(native);
      const session = yield* rows.find;
      if (typeof session?.harness === "string") {
        yield* place.forget(session.harness, native);
      }
      yield* rows.forget;
    }, Effect.provideContext(services)),
  };
  return engine;
}, Effect.provide(SecureRandom.layerWebCrypto));

/** Its own program, which it needs for models of providers alone. */
type Program =
  /** Or it will be, once there is such a model. */
  | { readonly _tag: "Coming" }
  | { readonly _tag: "There"; readonly command: string }
  | { readonly _tag: "Failed"; readonly why: string };

/** Runs agents with the Claude Agent SDK, whose program is a process for each agent that works. */
export const claudePlugin = ServerPlugin.make({
  id: "claude",
  name: "Claude Agent",
  description:
    "Runs agents with the Claude Agent SDK, on Claude models of the providers you add: by an API key, or in a Claude Code that you are signed in to. With an API key its program takes 340 MB here, and each agent that works is a process of its own.",
  tables: { migrations },
  layer: Layer.effectDiscard(
    Effect.gen(function* () {
      yield* Effect.forkScoped(entryPartsOf(yield* SqlClient.SqlClient).shortenOld);
      const mostPrograms = yield* Config.Int("LOFT_CLAUDE_PROCESSES").pipe(
        Config.withDefault(MOST_PROGRAMS),
        Effect.orDie,
      );
      const version = yield* Config.String("LOFT_VERSION").pipe(Config.withDefault("dev"), Effect.orDie);
      const registry = (yield* Addresses).get(REGISTRY_OPTION);
      const claudeCode = yield* makeClaudeCode(registry);
      const { plans, telling } = yield* makePlans();
      const installed = yield* installedProgram;
      const { there, get } = yield* makeProgram({
        folder: yield* (yield* Folder).path,
        registry,
        platform: yield* platformHere,
      });
      // At once, so that agents go on without a pause after a restart.
      const here = Option.isSome(installed) ? installed : yield* there;
      const program = yield* SubscriptionRef.make<Program>(
        Option.isSome(here) ? { _tag: "There", command: here.value } : { _tag: "Coming" },
      );
      yield* Engines.put(
        yield* makeClaudeEngine({
          command: SubscriptionRef.changes(program).pipe(
            Stream.filter((now) => now._tag !== "Coming"),
            Stream.runHead,
            Effect.flatMap((now) => {
              const found = Option.getOrThrow(now);
              return found._tag === "There"
                ? Effect.succeed(found.command)
                : Effect.fail(
                    new Unreached({ reason: `Couldn't download Claude Agent: ${found.why}`, isUnable: true }),
                  );
            }),
          ),
          isThere: () => SubscriptionRef.getUnsafe(program)._tag === "There",
          claudeCode,
          plans,
          mostPrograms: Math.max(1, mostPrograms),
          wall: NOWHERE,
          app: `loft/${version}`,
        }),
      );
      yield* Harnesses.put(claudeCode.program);
      yield* Layer.build(telling(claudeCode));
      if (Option.isSome(here)) {
        return;
      }
      const { changes, providers } = yield* Models;
      const isWanted = Effect.map(providers, (all) =>
        all.some(({ models }) => models.some(({ protocol }) => protocol === PROTOCOL)),
      );
      yield* changes.pipe(
        Stream.mapEffect(() => isWanted),
        Stream.takeUntil((isIt) => isIt),
        Stream.runDrain,
        Effect.andThen(
          (yield* Setup).run((tell) =>
            SubscriptionRef.set(program, { _tag: "Coming" }).pipe(
              Effect.andThen(get(tell)),
              Effect.tapError(({ detail }) => SubscriptionRef.set(program, { _tag: "Failed", why: detail })),
              Effect.flatMap((command) => SubscriptionRef.set(program, { _tag: "There", command })),
            ),
          ),
        ),
        Effect.forkScoped({ startImmediately: true }),
      );
    }),
  ).pipe(Layer.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto))),
});

export default claudePlugin;
