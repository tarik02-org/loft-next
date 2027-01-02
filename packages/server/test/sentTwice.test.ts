// @module-tag database
import { atAddress } from "@loft/domain/McpServer";
import type * as Scope from "effect/Scope";
import type { SENT_AGAIN } from "@loft/domain/sentAgain";
import { waitUntil } from "@loft/domain/testing/waiting";
import { onlyIn } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import { expect, it } from "@effect/vitest";

import { makeMachine, setUpAsking } from "./support/loft/apiServer.ts";
import { forFile } from "./support/forFile.ts";
import { localAs, WITH_LOCAL } from "./support/loft/local.ts";

const machine = await forFile(makeMachine);
const server = await forFile(machine.start(WITH_LOCAL));

/** As a script asks, and as the app does with an ID of what is to be made. */
const { headers, exitOf, ask } = await forFile(setUpAsking(server));
const until = <A>(what: string, look: () => Effect.Effect<A, unknown, Scope.Scope>, isSo: (found: A) => boolean) =>
  Effect.suspend(look).pipe(waitUntil(what, isSo));

const [zone] = await forFile(ask("zones.list"));
const here = await forFile(
  Effect.flatMap(server.loft(headers), (loft) => localAs(loft, { name: "here", zones: onlyIn(zone.id) })),
);
const message = (text: string) => ({ text, attachmentIds: [] });
const begin = {
  place: { parentId: null, environmentIds: [here.id] },
  model: "demo/echo",
  effort: null,
  message: message("hello"),
};
const rested = (id: string) =>
  until(
    `thread ${id} at rest`,
    () => ask("threads.some", { threadIds: [id] }),
    ([thread]) => thread.state !== "running",
  );
const thread = Effect.fnUntraced(function* (place: object = begin.place) {
  const started = yield* ask("threads.start", { ...begin, place });
  yield* rested(started.id);
  return started;
});
const template = await forFile(
  Effect.gen(function* () {
    return {
      name: "node",
      provider: (yield* ask("machines.providers"))[0].id,
      image: "node:26",
      cpus: 1,
      memoryMb: 512,
      setup: "",
      folders: ["~/work"],
      retention: {},
      zones: onlyIn(zone.id),
    };
  }),
);
type Once = {
  [Tag in keyof typeof SENT_AGAIN]: (typeof SENT_AGAIN)[Tag] extends "once" ? Tag : never;
}[keyof typeof SENT_AGAIN];
interface Case {
  readonly payload: () => Effect.Effect<object, unknown, Scope.Scope>;
  /** All that there is of what it makes. */
  readonly count: (payload: Readonly<Record<string, unknown>>) => Effect.Effect<number, unknown, Scope.Scope>;
}
const listed = (tag: string) => () =>
  Effect.gen(function* () {
    return (yield* ask(tag)).length;
  });
/** Messages of a person that the thread shows, once its agent rests. */
const said = Effect.fnUntraced(function* ({ threadId }: Readonly<Record<string, unknown>>) {
  yield* rested(String(threadId));
  const { turns } = yield* ask("threads.turns", { threadId, before: Number.MAX_SAFE_INTEGER });
  return turns
    .flatMap(({ items }: { readonly items: ReadonlyArray<unknown> }) => items)
    .filter(({ content }: { readonly content: { readonly _tag: string } }) => content._tag === "User").length;
});

const keys = new Set<unknown>();

/** Each request that makes something. One that is new does not compile until it is here. */
const cases: Readonly<Record<Once, Case | "elsewhere">> = {
  // One has to call: `computers.test.ts`.
  "computers.allow": "elsewhere",
  // It needs a service that knows the token: `connections.test.ts`.
  "connections.connect": "elsewhere",
  // And one whose plugin runs: there too.
  "connections.createApp": "elsewhere",
  "credentials.create": {
    payload: () =>
      Effect.sync(() => ({
        store: "loft",
        name: "tracker-token",
        description: "",
        zones: onlyIn(zone.id),
        value: { _tag: "Secret", value: "a value" },
      })),
    count: Effect.fnUntraced(function* () {
      return (yield* ask("credentials.list")).credentials.length;
    }),
  },
  "credentials.update": {
    payload: Effect.fnUntraced(function* () {
      return {
        ref: yield* ask("credentials.create", {
          store: "loft",
          name: "harbour-key",
          description: "",
          zones: onlyIn(zone.id),
          value: { _tag: "NewSsh" },
        }),
        description: "",
        zones: onlyIn(zone.id),
        value: { _tag: "NewSsh" },
      };
    }),
    // All that it has had so far.
    count: Effect.fnUntraced(function* ({ ref }) {
      return keys.add(yield* ask("credentials.publicKey", { ref })).size;
    }),
  },
  "environments.create": {
    payload: () =>
      Effect.sync(() => ({ name: "there", target: { _tag: "Ssh", host: "nimbus" }, zones: onlyIn(zone.id) })),
    count: listed("environments.list"),
  },
  // It is about what becomes of a machine in between: `manyMachines.test.ts`.
  "machines.changeMany": "elsewhere",
  "machines.create": {
    payload: Effect.fnUntraced(function* () {
      return {
        templateId: (yield* ask("machines.createTemplate", { ...template, name: "for-one" })).id,
        projectId: null,
      };
    }),
    count: listed("machines.list"),
  },
  // It is tried first, which needs a bucket: `storages.test.ts`.
  // It needs a provider that writes down speech: `speech.test.ts`.
  "speech.write": "elsewhere",
  "storages.add": "elsewhere",
  "machines.createTemplate": { payload: () => Effect.succeed(template), count: listed("machines.templates") },
  "mcp.create": {
    payload: () =>
      Effect.sync(() => ({
        name: "tracker",
        at: atAddress("https://tracker.example.com/mcp"),
        signIn: { _tag: "None" },
        zones: onlyIn(zone.id),
        level: null,
      })),
    count: listed("mcp.list"),
  },
  "levels.create": {
    payload: () => Effect.sync(() => ({ name: "night shift", lines: [] })),
    count: listed("levels.list"),
  },
  "policies.create": {
    payload: () => Effect.sync(() => ({ name: "careful", lines: [], holds: [] })),
    count: listed("policies.list"),
  },
  "presets.create": {
    payload: () =>
      Effect.succeed({ name: "Quiet", mode: "default", priority: 1, settings: { isQuiet: true }, holds: [] }),
    count: listed("presets.list"),
  },
  "agents.create": {
    payload: () => Effect.succeed({ name: "Reader", uses: ["thread"], settings: { level: "read" } }),
    count: listed("agents.list"),
  },
  "profiles.create": {
    payload: () =>
      Effect.sync(() => ({
        name: "quick",
        engine: "pi",
        model: "demo/echo",
        effort: null,
        compactAt: null,
        maxSteps: null,
        options: {},
      })),
    count: listed("profiles.list"),
  },
  "projects.create": {
    payload: () => Effect.sync(() => ({ parentId: null, name: "Boats", settings: {} })),
    count: listed("projects.list"),
  },
  "projects.move": {
    payload: Effect.fnUntraced(function* () {
      return { projectId: (yield* thread()).projectId, parentId: null, name: "Harbour" };
    }),
    count: listed("projects.list"),
  },
  // It puts skills where `skills.write` does, after a look at a place outside.
  "skills.choose": "elsewhere",
  "skills.write": {
    payload: () =>
      Effect.sync(() => ({ name: "knots", description: "How to tie them", instructions: "Twice around." })),
    count: listed("skills.list"),
  },
  "subscriptions.subscribe": {
    payload: Effect.fnUntraced(function* () {
      return {
        threadId: (yield* thread()).id,
        server: "Loft",
        event: "thread.failed",
        arguments: {},
        note: "Look at it",
        until: { events: null, at: null },
      };
    }),
    count: listed("subscriptions.list"),
  },
  "terminals.open": {
    payload: Effect.fnUntraced(function* () {
      return { projectId: (yield* thread()).projectId, environmentId: here.id };
    }),
    count: Effect.fnUntraced(function* ({ projectId }) {
      return (yield* ask("terminals.shells", { projectId })).length;
    }),
  },
  "threads.edit": {
    payload: Effect.fnUntraced(function* () {
      return { threadId: (yield* thread()).id, position: 1, message: message("hello again") };
    }),
    // The first version and the new one.
    count: Effect.fnUntraced(function* ({ threadId }) {
      yield* rested(String(threadId));
      const { places } = yield* ask("threads.versions", { threadId });
      return places[0]?.branchIds.length ?? 1;
    }),
  },
  "threads.fork": {
    payload: Effect.fnUntraced(function* () {
      return { threadId: (yield* thread()).id };
    }),
    count: listed("threads.list"),
  },
  "threads.makeProject": {
    payload: Effect.fnUntraced(function* () {
      const { id, projectId } = yield* thread();
      yield* thread({ projectId });
      return { threadId: id };
    }),
    count: listed("projects.list"),
  },
  "threads.goOn": {
    payload: Effect.fnUntraced(function* () {
      const { id } = yield* ask("threads.start", { ...begin, message: message("$ sleep 60") });
      yield* until(
        "the command",
        () => ask("terminals.commands", { threadId: id }),
        (all) => all.length > 0,
      );
      yield* ask("threads.stop", { threadId: id });
      yield* rested(id);
      return { threadId: id };
    }),
    count: Effect.fnUntraced(function* ({ threadId }) {
      yield* rested(String(threadId));
      const { turns } = yield* ask("threads.turns", { threadId, before: Number.MAX_SAFE_INTEGER });
      return turns.length;
    }),
  },
  "threads.send": {
    payload: Effect.fnUntraced(function* () {
      return { threadId: (yield* thread()).id, message: message("more") };
    }),
    count: said,
  },
  "threads.start": { payload: () => Effect.succeed(begin), count: listed("threads.list") },
  "zones.create": {
    payload: () => Effect.sync(() => ({ name: "elsewhere", settings: {} })),
    count: listed("zones.list"),
  },
};

it.live.each(Object.entries(cases).flatMap(([tag, one]) => (one === "elsewhere" ? [] : [{ tag, ...one }])))(
  "does $tag once, however often it is sent, and answers the same",
  ({ tag, payload, count }) =>
    Effect.gen(function* () {
      const wanted = { ...(yield* payload()), newId: crypto.randomUUID() };
      const before = yield* count(wanted);
      const first = yield* ask(tag, wanted);
      // By now the first one is over, with all that came of it.
      yield* count(wanted);
      const again = yield* ask(tag, wanted);
      expect(again?.id ?? again).toEqual(first?.id ?? first);
      expect(yield* count(wanted)).toBe(before + 1);
    }),
);

it.live("tells whoever sent a message which one it is, and has it once if it comes twice at the same moment", () =>
  Effect.gen(function* () {
    const { id } = yield* thread();
    const newId = crypto.randomUUID();
    const wanted = { threadId: id, message: message("more"), newId };
    yield* Effect.all([ask("threads.send", wanted), ask("threads.send", wanted)], { concurrency: "unbounded" });
    yield* rested(id);
    const { turns } = yield* ask("threads.turns", { threadId: id, before: Number.MAX_SAFE_INTEGER });
    const names = turns
      .flatMap(({ items }: { readonly items: ReadonlyArray<unknown> }) => items)
      .flatMap(({ content }: { readonly content: { readonly text: string; readonly sentAs?: string } }) =>
        content.text === "more" ? [content.sentAs] : [],
      );
    expect(names).toEqual([`sent:${newId}`]);
  }),
);

it.live("does it twice for two presses", () =>
  Effect.gen(function* () {
    const project = { parentId: null, name: "Boats", settings: {} };
    const [one, two] = [
      yield* ask("projects.create", { ...project, newId: crypto.randomUUID() }),
      yield* ask("projects.create", { ...project, newId: crypto.randomUUID() }),
    ];
    expect(two.id).not.toBe(one.id);
  }),
);

it.live("takes the same answer to a question twice, and no other one", () =>
  Effect.gen(function* () {
    const { id } = yield* ask("threads.start", {
      ...begin,
      message: message(`! start_project ${JSON.stringify({ name: "Tea", task: "Make it" })}`),
    });
    const [request] = yield* until(
      "the question",
      () => ask("requests.ofThread", { threadId: id }),
      (all) => all.length > 0,
    );
    const answer = { _tag: "Declined" };
    // Both at once, before its agent has gone on and the question with it.
    const [one, two] = yield* Effect.all(
      [
        exitOf("requests.answer", { requestId: request.id, answer }),
        exitOf("requests.answer", { requestId: request.id, answer }),
      ],
      { concurrency: "unbounded" },
    );
    const refusals = [one, two].flatMap((exit) => (exit._tag === "Failure" ? [exit.cause[0].error._tag] : []));
    // The one that comes when the question is gone is told so, which the app takes for done.
    expect(refusals.filter((tag) => tag !== "NotFound")).toEqual([]);
    expect(refusals.length).toBeLessThan(2);
  }),
);
