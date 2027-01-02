import { ask } from "@loft/database/Store";
import { STATUS_TOOL } from "@loft/domain/OwnTool";
import type * as Thread from "@loft/domain/Thread";
import * as Tool from "@loft/engine/Tool";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { History } from "../history/History.ts";
import { ThreadInbox } from "../history/ThreadInbox.ts";
import { Machines } from "../machines/Machines.ts";
import { alongOf } from "../threads/Forwards.ts";
import { answerIn, itemsSinceMessage, sinceMessage } from "../threads/lastWord.ts";
import { nameOfLeft } from "../threads/outcomes.ts";
import { isBackgroundCommand } from "./bashTool.ts";
import { GoingCalls } from "./GoingCalls.ts";
import { Files, Forward, makeHandingOn } from "./handingOn.ts";
import { numberOf } from "./heldCall.ts";
import { makeHolds } from "./holds.ts";
import { isTasked } from "./role.ts";

const READ = "Your answer has been read: leave `answer` out then, unless it changes.";
const UNSAID =
  "Nothing that you wrote has reached anyone yet. Call this again with your whole answer in `answer`, or with `<nothing />` there if nobody has to hear of it.";

/** With which an agent ends its turn: it says how things stand, and what it answers. */
export const makeStatusTool = Effect.fn("makeStatusTool")(function* (
  thread: Pick<Thread.Thread, "id" | "parent" | "projectId" | "startedBy">,
) {
  const history = yield* History;
  const inbox = yield* ThreadInbox;
  const handing = yield* makeHandingOn(thread);
  const machines = yield* Machines;
  const going = yield* GoingCalls;
  const holdsOf = yield* makeHolds();

  /** What is still to come before the work is over, but for what the agent leaves running. */
  const waitsOf = Effect.fnUntraced(function* (keepRunning: ReadonlyArray<string>) {
    const [first] = yield* ask(inbox.unanswered(thread.id));
    const holds = (yield* holdsOf(thread, { isStopped: false }))(first ?? { at: 0 });
    const names: Array<string> = [];
    let hasBackground = false;
    for (const one of holds) {
      // A message back to the parent can itself wait for this answer.
      if (one._tag === "Thread" && one.threadId === thread.parent?.threadId) {
        continue;
      }

      const call = one._tag === "Call" ? going.find(thread.id, one.callId) : undefined;
      const n = call?.name === "bash" && isBackgroundCommand(call.input) ? numberOf(call) : undefined;
      if (n === undefined) {
        names.push(`“${one.name}”`);
      } else if (!keepRunning.includes(nameOfLeft(n))) {
        hasBackground = true;
        names.push(`“${one.name}” (${nameOfLeft(n)})`);
      }
    }
    return { names, hasBackground };
  });

  return Tool.own({
    name: STATUS_TOOL,
    description:
      "Ends your turn and gives your answer. End every turn with it, also where you only answer a question: write the whole answer in `answer`, as what you write beside a call may not reach anyone. Call it alone, once nothing else is left to do now.",
    input: Schema.Struct({
      state: Schema.Literals(["done", "waiting", "blocked"]).annotate({
        description:
          "`done` if you have answered or the work is over, `waiting` if something you started or watch wakes you later, `blocked` if you cannot go on without something: say in the answer what that is",
      }),
      answer: Schema.optionalKey(
        Schema.NonEmptyString.annotate({
          description:
            "For whoever gave you the work, in Markdown. Leave it out only if it would repeat what they have read",
        }),
      ),
      keep_running: Schema.optionalKey(
        Schema.Array(Schema.NonEmptyString).annotate({
          description:
            "Only for servers or watchers you leave running: their call names, such as `call-1`, from `bash` with `background: true`. Never for tests or builds. This does not keep a sandbox awake or wake it for a portal",
        }),
      ),
      forward: Forward,
      files: Files,
    }),
    resumable: true,
    run: Effect.fnUntraced(function* ({ state, answer, forward, files, keep_running = [] }, { callId }) {
      // If it was refused one, it is done without, and could not end that wait itself.
      yield* machines.needsNone(thread.id);
      const { names, hasBackground } =
        state === "done" ? yield* waitsOf(keep_running) : { names: [], hasBackground: false };
      if (names.length > 0) {
        const hint = hasBackground
          ? " To leave servers or watchers running, pass their call names in `keep_running`. Never do that for tests or builds."
          : "";
        const isRead = answer === undefined || isTasked(thread) ? "" : ` ${READ}`;
        return yield* Tool.failed(
          `Not yet: you still wait for ${names.join(", ")}. Say that you are \`waiting\`, and \`done\` once it has come. If you do not need it, stop or end it first.${hint}${isRead}`,
        );
      }
      // What a model writes beside a call may have come as a thought, or not at all.
      if (
        answer === undefined &&
        state !== "waiting" &&
        answerIn(sinceMessage(yield* itemsSinceMessage(history, thread.id))) === undefined
      ) {
        return yield* Tool.failed(UNSAID);
      }

      const handed = yield* handing.take({ forward, files }, { threadId: thread.id, callId });
      yield* handing.keep(handed);
      return { text: "Your turn is over.", endsTurn: true, ...alongOf(handed) };
    }),
  });
});
