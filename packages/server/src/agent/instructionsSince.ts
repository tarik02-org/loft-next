import { ask } from "@loft/database/Store";
import type { NotFound } from "@loft/domain/error";
import type { ProjectId } from "@loft/domain/Project";
import { Source } from "@loft/domain/Settings";
import type { Said } from "@loft/domain/Settings";
import type { ThreadId } from "@loft/domain/Thread";
import { INSTRUCTIONS_CONTEXT_ID } from "@loft/domain/ThreadContext";
import type { PendingInstructions } from "@loft/domain/ThreadContext";
import type { Changed, ToldLast } from "@loft/plugin/server/Told";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { Contexts } from "../context/Contexts.ts";
import { INSTRUCTIONS_PREFIX } from "../context/part.ts";
import type { Part } from "../context/part.ts";
import { nextToGo, ThreadInbox } from "../history/ThreadInbox.ts";
import { Projects } from "../projects/Projects.ts";
import { Threads } from "../threads/Threads.ts";

/** One place's instructions, identified without its display name so renames alone do not re-send them. */
export const KnownInstruction = Schema.Struct({
  kind: Source.fields.kind,
  id: Schema.NullOr(Schema.String),
  value: Schema.String,
});
export type KnownInstruction = typeof KnownInstruction.Type;

const Known = Schema.Array(KnownInstruction);
const readKnown = Schema.decodeUnknownOption(Known);
const isKind = Schema.is(Source.fields.kind);

const sameChain = (one: ReadonlyArray<KnownInstruction>, other: ReadonlyArray<KnownInstruction>): boolean =>
  Equal.equals(one, other);

export const knownInstructionsOf = (instructions: ReadonlyArray<Said<string>>): ReadonlyArray<KnownInstruction> =>
  instructions.map(({ source: { kind, id }, value }) => ({ kind, id, value }));

/** Reconstructs the instruction chain that was written into a session's initial prompt parts. */
export const knownInstructionsFromParts = (parts: ReadonlyArray<Part>): ReadonlyArray<KnownInstruction> =>
  parts.flatMap(({ id: partId, text }) => {
    if (!partId.startsWith(INSTRUCTIONS_PREFIX)) {
      return [];
    }
    const rest = partId.slice(INSTRUCTIONS_PREFIX.length);
    const slash = rest.indexOf("/");
    const kind = slash === -1 ? rest : rest.slice(0, slash);
    if (!isKind(kind)) {
      return [];
    }
    const id = slash === -1 ? null : rest.slice(slash + 1);
    const sep = text.indexOf("\n\n");
    const value = sep === -1 ? text : text.slice(sep + 2);
    return [{ kind, id, value }];
  });

const headingOf = ({ kind, name }: Source): string =>
  `## Instructions: ${kind === "global" ? "for everything" : `${kind} ${name}`}`;

export const renderChangedInstructions = (current: ReadonlyArray<Said<string>>): string => {
  if (current.length === 0) {
    return "The instructions for this conversation have changed. There are no custom instructions any more; disregard the earlier ones.";
  }

  return [
    "The instructions for this conversation have changed. Follow these from now on in place of the earlier ones.",
    ...(current.length > 1
      ? [
          "",
          "The instructions below are from several places, the widest first. Where they disagree, the later one counts.",
        ]
      : []),
    ...current.flatMap(({ source, value }) => ["", headingOf(source), "", value]),
  ].join("\n");
};

/** What an agent needs to hear when its effective instructions changed since it was told last. */
export function instructionsNews(
  current: ReadonlyArray<Said<string>>,
  {
    known,
    isForgotten,
    prompt,
  }: Pick<ToldLast, "known" | "isForgotten"> & {
    /** The instructions standing in this session's initial prompt. */
    readonly prompt: ReadonlyArray<KnownInstruction>;
  },
): Changed {
  const now = knownInstructionsOf(current);
  const before = known === undefined ? prompt : Option.getOrElse(readKnown(known), () => prompt);
  if (sameChain(before, now) && (!isForgotten || sameChain(prompt, now))) {
    return { text: "", known: now };
  }

  return { text: renderChangedInstructions(current), known: now };
}

/** Tracks effective instructions for a thread's project and delivers updates in `<context>` on change. */
export const instructionsSince = (projectId: ProjectId, promptParts: () => ReadonlyArray<Part> | undefined) =>
  Effect.map(Projects, ({ settingsIn }) => ({
    id: INSTRUCTIONS_CONTEXT_ID,
    title: "Instructions",
    tellSince: (last: Pick<ToldLast, "known" | "isForgotten">) =>
      Effect.map(Effect.orDie(settingsIn(projectId)), ({ instructions }) => {
        const frozen = promptParts();
        const prompt = frozen === undefined ? knownInstructionsOf(instructions) : knownInstructionsFromParts(frozen);
        return instructionsNews(instructions, { ...last, prompt });
      }),
  }));

/**
 * Pending instruction update waiting to be delivered on a thread's next turn, or `null` when up to date. One that went
 * with a message is pending until the agent takes that, which may be long while it works.
 */
export const pendingInstructionsOf: (
  threadId: ThreadId,
) => Effect.Effect<PendingInstructions | null, NotFound, Contexts | Projects | ThreadInbox | Threads> = Effect.fn(
  "instructionsSince.pending",
)(function* (threadId) {
  const inbox = yield* ThreadInbox;
  const carrier = (yield* ask(inbox.untaken(threadId))).find(({ hasInstructions }) => hasInstructions);
  const handedOver = carrier && (yield* ask(inbox.instructionsWith(carrier.id)));
  if (carrier !== undefined && handedOver !== undefined) {
    return { text: handedOver.text, cleared: handedOver.cleared === true, carrier: carrier.id };
  }

  const contexts = yield* Contexts;
  const known = yield* contexts.knownInstructions(threadId);
  if (known === undefined) {
    return null;
  }

  const thread = yield* (yield* Threads).get(threadId);
  const { instructions } = yield* Effect.orDie((yield* Projects).settingsIn(thread.projectId));
  const { text } = instructionsNews(instructions, {
    known: known.known,
    isForgotten: known.isForgotten,
    prompt: knownInstructionsFromParts(known.prompt),
  });
  if (text === "") {
    return null;
  }

  const next = yield* nextToGo(inbox, threadId);
  return { text, cleared: instructions.length === 0, ...(next !== undefined && { carrier: next }) };
});
