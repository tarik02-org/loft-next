import { throughOutages } from "@loft/database/statements";
import type { EngineSessionId } from "@loft/domain/Engine";
import { tagged } from "@loft/domain/messageTags";
import type { Tool, Toolset } from "@loft/engine/Tool";
import { INSTRUCTIONS_CONTEXT_ID, ToolListJson } from "@loft/domain/ThreadContext";
import type * as Thread from "@loft/domain/Thread";
import { Caller } from "@loft/plugin/server/Caller";
import type { At, Changed, PlacedText, Spoken, ToldLast } from "@loft/plugin/server/Told";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Plural from "@loft/utils/Plural";
import * as Arr from "effect/Array";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Equivalence from "effect/Equivalence";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { Contexts } from "../context/Contexts.ts";
import type { Known, News, Tools } from "../context/Contexts.ts";
import { instructionsOf, LOFT } from "../context/part.ts";
import type { LeftOut, Part } from "../context/part.ts";
import { isOfCalledSkill } from "./calledSkills.ts";
import type { PlacedContexts } from "./placedContexts.ts";
import { Plugins } from "../plugins/Plugins.ts";
import type { ContextOfPlugin } from "../plugins/Plugins.ts";

const spokenId = (rest: string) => `spoken/${rest}`;
/** Whether an agent was told it because of a message, and not because of how things are. */
const isOfMessage = ({ id }: Pick<Part, "id">): boolean => id.startsWith(spokenId(""));

/** How long an agent waits for what plugins have to say. */
const PATIENCE = Duration.seconds(3);
/** In characters, of what one says. */
const LONGEST = 20_000;

const areSame = Arr.makeEquivalence<Toolset["tools"]>(Equivalence.strictEqual());
const encodeTools = Schema.encodeEffect(ToolListJson);

const isPart = (one: Part | LeftOut | undefined): one is Part => one !== undefined && "text" in one;
const isLeftOut = (one: Part | LeftOut | undefined): one is LeftOut => one !== undefined && "problem" in one;

/** A toolset, and whose it is. */
export interface OfferedTools {
  readonly source: Tools["source"];
  readonly toolset: Pick<Toolset, "name" | "description" | "isDeferred"> & { readonly tools: ReadonlyArray<Tool> };
}

interface ThreadContextOptions {
  readonly thread: Pick<Thread.Thread, "id" | "projectId" | "parent">;
  /** Loft's ID of the engine's session. */
  readonly sessionId: EngineSessionId;
  /** What Loft itself tells with a message, whenever it is not as the agent was told last. */
  readonly own: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    readonly text: Effect.Effect<string | undefined>;
  }>;
  /** What Loft itself has to say of what has changed since. */
  readonly ownChanges: ReadonlyArray<Extract<ContextOfPlugin, { readonly when: "changes" }>>;
  /** What Loft itself delivers in `<context>` only when its known state changes. */
  readonly ownContextChanges?: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    readonly tellSince: (last: Pick<ToldLast, "known" | "isForgotten">) => Effect.Effect<Changed>;
  }>;
  /** Whether a program outside has a hand in what the agent is told now. */
  readonly isForOutside: Effect.Effect<boolean>;
  readonly placed: PlacedContexts;
}

const contextOf = (texts: ReadonlyArray<string>) =>
  tagged("context", [
    "Nobody wrote what is in here: it tells how things are now, and takes the place of what you were told before under the same title.",
    ...texts.map((text) => `\n${text}`),
  ]);

/** What the agent of one session is told by plugins, and a record of all that it is told. */
export const makeThreadContext = Effect.fn("makeThreadContext")(function* ({
  thread: { id: threadId, projectId, parent },
  sessionId,
  own,
  ownChanges,
  ownContextChanges = [],
  isForOutside,
  placed,
}: ThreadContextOptions) {
  const plugins = yield* Plugins;
  const contexts = yield* Contexts;

  const isSubagent = parent !== null;

  const caller = Caller.of({ threadId, projectId, isSubagent });

  /** What it says, or why it is left out; nothing if it has nothing to say. */
  const hear = Effect.fnUntraced(function* <Said>(
    { plugin, name, id, title }: ContextOfPlugin,
    said: Effect.Effect<Said | null, Error, Caller>,
    textIn: (said: Said) => string,
  ): Effect.fn.Return<{
    readonly about: Omit<Part, "text">;
    readonly part: Part | LeftOut | undefined;
    readonly told: Said | null;
  }> {
    const about = { id: `${plugin}/${id}`, source: { kind: "plugin", name }, title } as const;
    // On its own, as nobody waits for one that does not let itself be interrupted.
    const asked = yield* Effect.forkDetach(
      Effect.exit(Effect.provideService(said, Caller, caller)).pipe(
        Effect.annotateLogs({ plugin }),
        Effect.withSpan("plugin context", { attributes: { "loft.plugin": plugin } }),
      ),
    );
    const giveUp = Effect.forkDetach(Fiber.interrupt(asked));
    const exit = yield* Fiber.join(asked).pipe(
      Effect.timeoutOption(PATIENCE),
      Effect.onInterrupt(() => giveUp),
    );
    if (Option.isNone(exit)) {
      yield* giveUp;
      yield* Effect.logWarning("A plugin took too long to say what agents are told", { plugin, part: id });
      return { about, part: { ...about, problem: "slow" }, told: null };
    }
    if (Exit.isFailure(exit.value)) {
      yield* Effect.logWarning("A plugin did not say what agents are told", { plugin, part: id }, exit.value.cause);
      return { about, part: { ...about, problem: "failed" }, told: null };
    }
    const told = exit.value.value;
    const text = told === null ? "" : textIn(told).trim();
    return {
      about,
      part: text === "" ? undefined : { ...about, text: `# ${title}\n\n${Excerpt.counted(text, LONGEST)}` },
      told,
    };
  });
  const askAll = (when: "message" | "session") =>
    Effect.flatMap(plugins.contexts(projectId), (all) =>
      Effect.forEach(
        all.flatMap((one) => (one.when === when ? [one] : [])),
        (one) =>
          Effect.map(
            hear(one, one.text, (text) => text),
            ({ part }) => part,
          ),
        { concurrency: "unbounded" },
      ),
    );
  /** What there is to know of what a message brings. */
  const askOf = (spoken: Spoken) =>
    spoken.writers.length + spoken.mentions.length === 0
      ? Effect.succeed([])
      : Effect.flatMap(plugins.contexts(projectId), (all) =>
          Effect.forEach(
            all.flatMap((one) => (one.when === "spoken" ? [one] : [])),
            (one) =>
              Effect.map(
                hear(one, one.tellOf(spoken), (parts) => parts.map(({ text }) => text).join("\n")),
                ({ part, told }): ReadonlyArray<Part | LeftOut> =>
                  told === null
                    ? part === undefined
                      ? []
                      : [part]
                    : told.map(({ id, title, text }) => ({
                        id: spokenId(`${one.plugin}/${one.id}/${id}`),
                        source: { kind: "plugin", name: one.name },
                        title,
                        text: `# ${title}\n\n${Excerpt.counted(text, LONGEST)}`,
                      })),
              ),
            { concurrency: "unbounded" },
          ),
        ).pipe(Effect.map((all) => all.flat()));
  /** What has changed since the agent was told last. Without a text it only knows something else. */
  const askChanges = Effect.fnUntraced(function* (changes: Known["changes"]) {
    const all = [...ownChanges, ...(yield* plugins.contexts(projectId)).filter((one) => one.when === "changes")];
    const isOutside = yield* isForOutside;
    const asked = yield* Effect.forEach(
      all,
      (one) => {
        const last = changes.get(`${one.plugin}/${one.id}`);
        const since = {
          known: last?.known,
          isForgotten: last?.isForgotten === true,
          isForOutside: isOutside,
          lastSaid: contexts.lastSaid(threadId),
        };
        return Effect.map(
          hear(one, one.tellSince(since), ({ text }) => text),
          ({ about, part, told }): Part | LeftOut | undefined =>
            told === null ? part : { ...about, text: isPart(part) ? part.text : "", known: told.known },
        );
      },
      { concurrency: "unbounded" },
    );
    return asked.filter(
      (one) => !isPart(one) || one.text !== "" || !Equal.equals(changes.get(one.id)?.known, one.known),
    );
  });
  /** What is told by place now. */
  const askPlaced = Effect.gen(function* () {
    const ofPlugins = (yield* plugins.contexts(projectId)).flatMap((one) =>
      one.when === "place"
        ? [
            {
              id: `${one.plugin}/${one.id}`,
              ask: (at: At) => hear(one, one.tellAt(at), ({ text }: PlacedText) => text),
            },
          ]
        : [],
    );
    return yield* placed({ id: threadId, projectId }, ofPlugins);
  });

  /** Once: what changes in the instructions has all of the conversation read anew. */
  const atFirst = yield* Effect.cached(throughOutages(askAll("session")));

  /** What it was told by place last. */
  let byPlace: ReadonlyArray<Part | LeftOut | undefined> = [];

  /** Whether something was left out as it was told last. Nobody knows of the time before the session was opened. */
  let hadLeftOut = true;

  let instructed: string | undefined;
  let equipped: ReadonlyArray<Toolset["tools"]> | undefined;

  return {
    /** What is said in the instructions by place, and by plugins as the session began. */
    contributed: Effect.gen(function* () {
      byPlace = yield* askPlaced;
      return [...byPlace, ...(yield* atFirst)].filter(isPart);
    }),
    /** To be said once the engine has them. */
    instructed: Effect.fnUntraced(function* (parts: ReadonlyArray<Part>) {
      const text = instructionsOf(parts);
      if (text !== instructed) {
        yield* contexts.instructed(sessionId, [...parts, ...[...byPlace, ...(yield* atFirst)].filter(isLeftOut)]);
        instructed = text;
      }
    }),
    equipped: Effect.fnUntraced(function* (offered: ReadonlyArray<OfferedTools>) {
      const tools = offered.map(({ toolset }) => toolset.tools);
      if (equipped !== undefined && areSame(tools, equipped)) {
        return;
      }
      const parts = yield* Effect.forEach(offered, ({ source, toolset }, index) =>
        Effect.map(
          Effect.orDie(
            encodeTools(toolset.tools.map(({ name, description, parameters }) => ({ name, description, parameters }))),
          ),
          (text): Tools => ({
            // The tools of one set may come in several parts.
            id: `${toolset.name}${offered.slice(0, index).some((one) => one.toolset.name === toolset.name) ? `-${index + 1}` : ""}`,
            source,
            title: Plural.count(toolset.tools.length, "tool"),
            text,
            isDeferred: toolset.isDeferred,
          }),
        ),
      );
      yield* contexts.equipped(sessionId, parts);
      equipped = tools;
    }),
    /** What plugins have to say with the next message, and what to do once the agent has it. */
    news: Effect.fnUntraced(function* (spoken: Spoken) {
      const ofLoft = yield* Effect.forEach(own, ({ id, title, text }) =>
        Effect.map(text, (words): Part | undefined =>
          words === undefined ? undefined : { id, source: LOFT, title, text: `# ${title}\n\n${words}` },
        ),
      );
      const said = [...ofLoft, ...(yield* askAll("message")), ...(yield* askOf(spoken))].filter(
        (one) => one !== undefined,
      );
      // A skill that was called stays, whatever is called later.
      const { parts, changes } = yield* contexts.known(sessionId);
      const ownContext = yield* Effect.forEach(ownContextChanges, ({ id, title, tellSince }) => {
        const last = changes.get(id);
        return Effect.map(
          tellSince({ known: last?.known, isForgotten: last?.isForgotten === true }),
          ({ text, known }): { readonly part: Part; readonly rawText: string } => {
            const trimmed = text.trim();
            return {
              part: {
                id,
                source: LOFT,
                title,
                text: trimmed === "" ? "" : `# ${title}\n\n${trimmed}`,
                known,
              },
              rawText: trimmed,
            };
          },
        );
      });
      const updatedInstructions = ownContext.find(
        ({ part: { id }, rawText }) => id === INSTRUCTIONS_CONTEXT_ID && rawText !== "",
      );
      const instructions: Thread.InstructionsItem | undefined =
        updatedInstructions === undefined
          ? undefined
          : {
              _tag: "Instructions",
              text: updatedInstructions.rawText,
              ...(Array.isArray(updatedInstructions.part.known) && updatedInstructions.part.known.length === 0
                ? { cleared: true as const }
                : {}),
            };
      const changedContext = ownContext
        .map(({ part }) => part)
        .filter((one) => one.text !== "" || !Equal.equals(changes.get(one.id)?.known, one.known));
      const since = yield* askChanges(changes);
      const changed = since.filter(isPart);
      const isOfChanges = ({ id }: Pick<Part, "id">) =>
        changes.has(id) || changed.some((one) => one.id === id) || changedContext.some((one) => one.id === id);
      const known = parts.filter((part) => !isOfCalledSkill(part) && !isOfChanges(part));
      const knownTexts = new Map(known.map((part) => [part.id, part.text]));
      const told = said.filter(isPart).filter(({ id, text }) => knownTexts.get(id) !== text);
      const gone = known.filter((part) => !isOfMessage(part) && !said.some(({ id }) => id === part.id));
      const news: News = {
        told: [...told, ...changedContext, ...changed],
        leftOut: [...said, ...since].filter(isLeftOut),
        gone: gone.map(({ id }) => id),
      };
      const updated = changedContext.filter(({ text }) => text !== "");
      const newly = changed.filter(({ text }) => text !== "");
      const before = updated.length === 0 ? undefined : contextOf(updated.map(({ text }) => text));
      const context =
        told.length + gone.length === 0
          ? undefined
          : contextOf([
              ...told.map(({ text }) => text),
              ...(gone.length === 0 ? [] : [`Not so any more: ${gone.map(({ title }) => title).join(", ")}.`]),
            ]);
      const text = [
        ...(context === undefined ? [] : [context]),
        ...(newly.length === 0
          ? []
          : [
              tagged("news", [
                "Nobody wrote what is in here: it tells what has changed since you were told last. It is no leave to do the same with anything else.",
                ...newly.map((part) => `\n${part.text}`),
              ]),
            ]),
      ].join("\n\n");
      const isNothing = news.told.length + gone.length + news.leftOut.length === 0;
      return {
        /** Holds for the message already, and so stands before it. */
        before,
        text: text === "" ? undefined : text,
        instructions,
        told:
          isNothing && !hadLeftOut
            ? Effect.void
            : Effect.tap(contexts.told(sessionId, news), () =>
                Effect.sync(() => {
                  hadLeftOut = news.leftOut.length > 0;
                }),
              ),
      };
    }),
  };
});
export type ThreadContext = Effect.Success<ReturnType<typeof makeThreadContext>>;
/** What the set of Loft's own tools is called. */
export const LOFT_SET = "loft";
/** Those of them that every agent has from the start. */
export const ownTools = (tools: ReadonlyArray<Tool>): OfferedTools => ({
  source: LOFT,
  toolset: { name: LOFT_SET, description: "", isDeferred: false, tools },
});
