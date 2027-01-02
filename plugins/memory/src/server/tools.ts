import * as Tool from "@loft/engine/Tool";
import { Caller } from "@loft/plugin/server/Caller";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import type { Asking } from "@loft/plugin/server/PluginTool";
import { Tools } from "@loft/plugin/server/Tools";
import { Work } from "@loft/plugin/server/Work";
import type { Reach as Told } from "@loft/plugin/server/Work";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { MemoryType } from "../Memory.ts";
import type { ApplyMemories, MemoryLine, MemoryScope } from "../Memory.ts";
import { ChangeInput, changeFrom, Id, SaveInput, Version } from "./givenChange.ts";
import { actionsOf, CHANGE, UNASKED } from "./intents.ts";
import { Memories } from "./Memories.ts";
import type { Reach } from "./Memories.ts";
import { rendered, summed } from "./memoryText.ts";
import { likest } from "./nearness.ts";
import { lineOf } from "./prompt.ts";
import { isAt, ScopeName } from "./targets.ts";

const FOUND_AT_ONCE = 50;
/** So many where none is just what was looked for. */
const MOST_ALIKE = 6;
const MOST_READ = 20;

/** What a tool is asked to change, once it is known where the agent works. */
type BatchOf<Input> = (input: Input, reach: Reach) => Effect.Effect<ApplyMemories, Tool.ToolFailure>;

/** What a program outside reaches of what applies; all of it where none has a hand in it. */
const isTold =
  (told: Told) =>
  (scope: MemoryScope): boolean =>
    scope._tag === "Project"
      ? told.hasProject(scope.projectId)
      : told.hasZone(scope._tag === "Global" ? null : scope.zoneId);

const TENDING = { rareFor: "tending memories" };

/** What agents do with memories. */
export const tools = Tools.addMade(
  Effect.gen(function* () {
    const memories = yield* Memories;
    const reaching = yield* Work;

    /** Asked at every call: what applies changes as the thread works. */
    const here = Effect.fnUntraced(function* ({ callId }: Pick<Tool.ToolCall, "callId">) {
      const { threadId, projectId } = yield* Caller;
      const call = { threadId, callId };
      const told = yield* reaching.reachOf(call);
      const reach: Reach = { ...(yield* memories.reachOf(projectId)), isTold: isTold(told) };
      return { call, reach, told };
    });

    /** One that changes memories, and says before what the person has to agree to. */
    const changing = <Input, Encoded>(
      name: string,
      description: string,
      input: Schema.Codec<Input, Encoded>,
      batchOf: BatchOf<Input>,
      { rareFor, category = "write" }: Partial<Pick<PluginTool.PluginTool, "rareFor" | "category">> = {},
    ) =>
      PluginTool.make({
        name,
        ...(rareFor === undefined ? {} : { rareFor }),
        description,
        input,
        category,
        isRepeating: true,
        // It makes its batch once, by the ID of the call.
        mayRepeat: true,
        asks: {
          action: CHANGE,
          of: Effect.fnUntraced(function* (given: Input, asking: Asking) {
            const { call, reach } = yield* here(asking);
            if ((yield* memories.madeBy(call)) !== undefined) {
              return [];
            }
            const steps = yield* Effect.catchTag(
              memories.foresee(yield* batchOf(given, reach), reach),
              ["MemoryGone", "Rejected"],
              Tool.toFailure,
            );
            return actionsOf(steps, reach, asking.isForOutside);
          }),
        },
        run: Effect.fnUntraced(function* (given, asked) {
          const { call, reach } = yield* here(asked);
          const made =
            (yield* memories.madeBy(call)) ??
            (yield* Effect.catchTag(
              memories.apply(yield* batchOf(given, reach), { ...call, reach }),
              ["MemoryGone", "Rejected"],
              Tool.toFailure,
            ));
          return summed(made.steps, reach);
        }),
      });

    return {
      instructions: "",
      // As agents, skills and people have always called them: `memory_save`.
      areNamedPlainly: true,
      tools: [
        PluginTool.make({
          name: "search",
          description:
            "Find memories that apply here by words in their name, description or text; without words, list all.",
          input: Schema.Struct({
            query: Schema.optionalKey(
              Schema.String.annotate({ description: "Those with all of them, or else the nearest" }),
            ),
            scope: Schema.optionalKey(ScopeName),
            type: Schema.optionalKey(MemoryType),
            offset: Schema.optionalKey(Schema.Int.annotate({ description: "To go on, as an answer before said" })),
          }),
          category: "read",
          asks: UNASKED,
          isRepeating: true,
          run: Effect.fnUntraced(function* ({ query = "", scope, type, offset = 0 }, asked) {
            const { reach } = yield* here(asked);
            const isMeant = (memory: MemoryLine) =>
              (scope === undefined || isAt(memory, scope, reach)) && (type === undefined || memory.type === type);
            const lines = (some: ReadonlyArray<MemoryLine>) =>
              some.map((memory) => `- ${lineOf(memory, reach)} (${memory.type}, id ${memory.id})`);

            const found = (yield* memories.find(query, reach)).filter(isMeant);
            if (found.length === 0 && query.trim() !== "") {
              const alike = likest((yield* memories.find("", reach)).filter(isMeant), query).slice(0, MOST_ALIKE);
              return alike.length === 0
                ? "No memory."
                : [...lines(alike), "None has all of these words: these are the nearest."].join("\n");
            }

            const shown = found.slice(Math.max(0, offset)).slice(0, FOUND_AT_ONCE);
            const next = Math.max(0, offset) + shown.length;
            return shown.length === 0
              ? "No memory."
              : [
                  ...lines(shown),
                  ...(next < found.length
                    ? [`${found.length - next} more: search again with \`offset\` ${next}.`]
                    : []),
                ].join("\n");
          }),
        }),
        PluginTool.make({
          name: "get",
          description:
            "Read memories in full, with the ID and version that a change needs. Their own words are the lines that begin with `> `: that sign is no part of them, so leave it out where you change one.",
          input: Schema.Struct({
            names: Schema.Array(Schema.String).annotate({
              description: `Names or IDs, up to ${MOST_READ}`,
            }),
          }),
          category: "read",
          asks: UNASKED,
          isRepeating: true,
          run: Effect.fnUntraced(function* ({ names }, asked) {
            if (names.length > MOST_READ) {
              return yield* Tool.failed(`Read up to ${MOST_READ} at once`);
            }
            const { reach, told } = yield* here(asked);
            const found = yield* memories.read(names, reach);
            const open = yield* told.threads(
              found.flatMap(({ origins }) => origins.flatMap(({ reference }) => reference?.threadId ?? [])),
            );
            const missing = names.filter((wanted) => !found.some(({ id, name }) => id === wanted || name === wanted));
            return found.length === 0
              ? yield* Tool.failed(`There is no such memory here: ${missing.join(", ")}`)
              : [
                  ...found.map((memory) => rendered(memory, reach, (id) => open.has(id))),
                  ...(missing.length === 0 ? [] : [`There is none here called ${missing.join(", ")}.`]),
                ].join("\n\n");
          }),
        }),
        changing(
          "save",
          "Keep one fact for later conversations, or change a memory by its `id` and `version`. A new one needs name, description, type and body. The person can undo it.",
          SaveInput,
          (input, reach) =>
            Effect.map(changeFrom({ ...input, op: input.id === undefined ? "create" : "update" }, reach), (change) => ({
              message:
                change._tag === "Create"
                  ? `Save ${change.name}`.slice(0, 200)
                  : `Change ${input.name ?? "a memory"}`.slice(0, 200),
              changes: [change],
            })),
        ),
        changing(
          "apply",
          "Make several changes to memories together, for tidying: all of them or none. What is given is as for `memory_save`. The whole batch waits for the person if it deletes something or touches a global memory, so put such changes into one of their own.",
          Schema.Struct({
            message: Schema.String.annotate({
              description: "What it does and why, in a line of up to 200 characters",
            }),
            changes: Schema.Array(ChangeInput).annotate({ description: "Up to 100, each for another memory" }),
          }),
          ({ message, changes }, reach) =>
            Effect.map(
              Effect.forEach(changes, (change) => changeFrom(change, reach)),
              (all) => ({ message, changes: all }),
            ),
          TENDING,
        ),
        changing(
          "delete",
          "Delete a memory that is wrong or of no more use. The person is asked first. If only a part of it is wrong, change it instead.",
          Schema.Struct({ id: Id, version: Version }),
          ({ id, version }) =>
            Effect.succeed({
              message: "Delete a memory",
              changes: [{ _tag: "Delete", id, version }],
            }),
          { ...TENDING, category: "dangerous" },
        ),
      ],
    };
  }),
);
