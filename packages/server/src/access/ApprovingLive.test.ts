import { PluginId } from "@loft/domain/Plugin";
import { ProjectId } from "@loft/domain/Project";
import { resolve } from "@loft/domain/Settings";
import { threadOf } from "@loft/domain/testing/threads";
import { ThreadId } from "@loft/domain/Thread";
import * as Tool from "@loft/engine/Tool";
import type { Approval, ToApprove } from "@loft/plugin/server/Approvers";
import type { Shown } from "@loft/plugin/server/PluginTool";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { History } from "../history/History.ts";
import { Projects } from "../projects/Projects.ts";
import { Ceilings } from "../threads/Ceilings.ts";
import { Threads } from "../threads/Threads.ts";
import { makeApproving } from "./ApprovingLive.ts";
import { MayAsks } from "./MayAsks.ts";
import { Requests } from "./Requests.ts";

const ID = ThreadId.make("00000000-0000-4000-8000-000000000001");
const ACTION = { kind: "tool.call", target: "pulls/merge", detail: "#12" } as const;
const ALLOWED = { _tag: "Allow", reason: "you asked to merge #12", by: 0 } as const;
const quoted = (position: number) =>
  ({ id: `${ID}/${position}/text/0-5`, words: "Merge", who: "person", at: 1, thread: null }) as const;

/** A work of one thread, whose first message goes before as many others. */
const aroundWork = ({
  turn = () => "one",
  asks = [],
  since = [],
}: {
  readonly turn?: () => string;
  readonly asks?: ReadonlyArray<typeof ACTION>;
  readonly since?: ReadonlyArray<string>;
}) => {
  const all = ["Merge #12", ...since].map((text, position) => ({
    position,
    createdAt: position + 1,
    content: { _tag: "User", text } as const,
  }));
  return Layer.mergeAll(
    Layer.mock(Ceilings, {}),
    Layer.mock(History, {
      openTurn: () => Effect.sync(() => ({ key: turn(), items: [] })),
      exchanges: (_id, { isOfAgents = false }) =>
        Effect.succeed(
          isOfAgents
            ? []
            : all.map((said) => ({ said, sentAt: said.createdAt, key: null, after: [], isAfterOthers: false })),
        ),
      itemsAround: () => Effect.succeed(all.slice(0, 1)),
    }),
    Layer.mock(MayAsks, {}),
    Layer.mock(Projects, { settingsIn: () => Effect.succeed(resolve([])) }),
    Layer.mock(Requests, {
      ofThread: () => Effect.succeed([]),
      declined: () => Effect.succeed([]),
      allowedOnce: () => Effect.succeed([]),
      openInWork: () =>
        Effect.succeed(asks.map((action) => ({ threadId: ID, action, about: null, isLeft: true, createdAt: 5 }))),
    }),
    Layer.mock(Threads, {
      get: () => Effect.succeed(threadOf(ID)),
      meta: () => Effect.succeed(threadOf(ID)),
      workFrom: () => Effect.succeed([threadOf(ID)]),
    }),
  );
};

it.effect("asks an approver again about what is left open only once the agent names something else for it", () =>
  Effect.gen(function* () {
    let turn = "one";
    let asked = 0;
    const around = aroundWork({ turn: () => turn, asks: [ACTION] });
    yield* Effect.gen(function* () {
      const approving = yield* makeApproving();
      yield* approving.register(PluginId.make("judge"), {
        title: "The judge",
        decide: () => Effect.sync((): Approval => ({ _tag: "Ask", reason: String((asked += 1)) })),
      });
      const decide = approving.decide({
        threadId: ID,
        projectId: ProjectId.make("p"),
        action: ACTION,
        category: "dangerous",
      });
      expect(yield* decide).toBeUndefined();
      yield* approving.goBy(ID, [quoted(0)]);
      expect(yield* decide).toMatchObject({ approval: { _tag: "Ask" } });
      // Until a model says something else is no reason.
      expect(yield* decide).toBeUndefined();
      yield* approving.goBy(ID, [quoted(0)]);
      expect(yield* decide).toBeUndefined();
      expect(asked).toBe(1);

      for (let position = 1; position <= 1024; position++) {
        yield* approving.goBy(ID, [quoted(position)]);
        yield* decide;
      }
      expect(yield* decide).toBeUndefined();
      yield* approving.goBy(ID, [quoted(0)]);
      expect(yield* decide).toMatchObject({ approval: { _tag: "Ask" } });

      turn = "two";
      expect(yield* approving.goesBy(ID)).toEqual([]);
    }).pipe(Effect.provide(around), Effect.scoped);
  }),
);

it.effect("asks an approver without the words that go along where not all that the person said since fits", () =>
  Effect.gen(function* () {
    const heard: Array<ToApprove> = [];
    const asking = Effect.fnUntraced(
      function* ({ count, forwards = [0] }: { readonly count: number; readonly forwards?: ReadonlyArray<number> }) {
        const approving = yield* makeApproving();
        yield* approving.register(PluginId.make("judge"), {
          title: "The judge",
          decide: (one) => Effect.sync((): Approval => (heard.push(one), { _tag: "Ask" })),
        });
        yield* approving.decide({
          threadId: ID,
          projectId: ProjectId.make("p"),
          action: ACTION,
          category: "dangerous",
          forwards: forwards.map(quoted),
        });
        const said = heard
          .splice(0)
          .map(({ steps }) => steps.flatMap((step) => (step._tag === "Said" ? [step.text] : [])));
        expect(said).toHaveLength(1);
        expect(said[0]?.at(-1)).toBe(`Word ${count - 1}`);
        return said[0]?.includes("Merge #12");
      },
      (effect, { count }) =>
        effect.pipe(
          Effect.provide(aroundWork({ since: Array.from({ length: count }, (_, index) => `Word ${index}`) })),
          Effect.scoped,
        ),
    );

    expect(yield* asking({ count: 30 })).toBe(true);
    expect(yield* asking({ count: 80 })).toBe(false);
    // Nor is it for the order of an agent which of many are left out: one may take back another.
    expect(yield* asking({ count: 30, forwards: [0, 0, 0, 0, 0, 0] })).toBe(true);
    expect(yield* asking({ count: 30, forwards: [1, 2, 3, 4, 5, 0] })).toBe(false);
  }),
);

it.effect("leaves it to the person where it does not come out in which repository something is done", () =>
  Effect.gen(function* () {
    const places: Array<ToApprove["repository"]> = [];
    const approving = yield* makeApproving();
    yield* approving.register(PluginId.make("judge"), {
      title: "The judge",
      decide: ({ repository }) => Effect.sync((): Approval => (places.push(repository), ALLOWED)),
    });
    const shop = { name: "acme/shop", number: 12, isOfProject: true, isOfThread: false, others: [] };
    const decide = (repository: NonNullable<Shown["repository"]>) =>
      approving.decide({
        threadId: ID,
        projectId: ProjectId.make("p"),
        action: ACTION,
        category: "dangerous",
        repository,
      });
    const known = yield* decide(Effect.succeed(shop));
    const unknown = yield* decide(Tool.failed("No such repository"));
    expect([known?.approval._tag, unknown?.approval._tag, places]).toEqual(["Allow", "Ask", [shop]]);
  }).pipe(Effect.provide(aroundWork({})), Effect.scoped),
);
