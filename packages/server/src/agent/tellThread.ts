import { ask } from "@loft/database/Store";
import * as Tool from "@loft/engine/Tool";
import type { NotFound, Rejected } from "@loft/domain/error";
import { parseMentionHref, renderMention } from "@loft/domain/Mention";
import * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { Access } from "../access/Access.ts";
import { isOfOthers } from "../history/Mark.ts";
import { pending, ThreadInbox } from "../history/ThreadInbox.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import { Projects } from "../projects/Projects.ts";
import { scriptOf } from "../scripts/scriptCalls.ts";
import { makeStarting } from "../starting/starting.ts";
import type { Picked } from "../starting/whoIsMeant.ts";
import { MODEL_CHOICE } from "../starting/whoIsMeant.ts";
import { Ceilings } from "../threads/Ceilings.ts";
import { alongOf } from "../threads/Forwards.ts";
import type { HandedOn } from "../threads/Forwards.ts";
import { Threads } from "../threads/Threads.ts";
import { ThreadEvents } from "../threads/ThreadEvents.ts";
import { ThreadWakes } from "../threads/ThreadWakes.ts";
import { makeReadable } from "../threads/readable.ts";
import { makeSendingWork } from "./sendingWork.ts";
import { untilOver } from "./endings.ts";
import { makeBeginOnce } from "./sending.ts";
import { Subagents } from "./Subagents.ts";
import { Files, Forward, makeHandingOn, shownWith } from "./handingOn.ts";
import { Started, startedOf } from "./starts.ts";
import { APART, makeWhenRead, WITHOUT_WAKING } from "./whenRead.ts";

export const Wake = Schema.optionalKey(
  Schema.Boolean.annotate({
    description: "With `false`, leave a note for the current or next turn without waking the thread",
  }),
);

export const gone = Tool.failed("There is no such thread, or it is in a zone you cannot reach.");

const refusedBy = (error: NotFound | Rejected) => (error._tag === "NotFound" ? gone : Tool.toFailure(error));

/** The thread that an agent names: by its link, or by the bare ID that it was given for a subagent. */
export const threadNamed = (name: string): Thread.ThreadId | undefined => {
  const target = parseMentionHref(name.trim());
  if (target === undefined) {
    return name.includes(":") ? undefined : Thread.ThreadId.make(name.trim());
  }
  return target.plugin === undefined && target.kind === "thread" ? Thread.ThreadId.make(target.id) : undefined;
};

/** With when its agent reads it, where that is known. */
export const sentTo = ({ id, title }: Pick<Thread.Thread, "id" | "title">, read?: string): string =>
  `Sent to ${renderMention({ kind: "thread", id, label: title })}${read === undefined ? "" : `. ${read}`}`;

const changeOf = (thread: Thread.Thread, { work, inWords }: Picked) => {
  const before = [thread.profile?.name, thread.model, thread.engine, thread.effort].filter(Boolean);
  const after = typeof work.model === "string" ? [work.model, work.engine, work.effort].filter(Boolean) : [inWords];
  return `${before.join(", ")} → ${after.join(", ")}`;
};

/** Lets an agent write to the agent of any thread that it may read. */
export const makeTellThread = Effect.fn("makeTellThread")(function* ({
  id: threadId,
  projectId,
  parent,
  startedBy,
}: Pick<Thread.Thread, "id" | "projectId" | "parent" | "startedBy">) {
  const beginOnce = yield* makeBeginOnce(threadId);
  const { stopFor } = yield* Subagents;
  const starting = yield* makeStarting();
  const sending = yield* makeSendingWork();
  const access = yield* Access;
  const projects = yield* Projects;
  const readable = yield* makeReadable(projectId);
  const handing = yield* makeHandingOn({ id: threadId, projectId });
  const threads = yield* Threads;
  const inbox = yield* ThreadInbox;
  const threadStore = yield* ThreadStore;
  const { wake } = yield* ThreadWakes;
  const events = yield* ThreadEvents;
  const ceilings = yield* Ceilings;
  const whenRead = yield* makeWhenRead();
  const reads = (...of: Parameters<typeof whenRead.before>) =>
    whenRead.before(...of).pipe(Effect.catchTag("NotFound", () => Effect.fail(gone)));

  return Tool.own({
    name: "tell_thread",
    rareFor: "other threads and projects",
    description: [
      "Write to the agent of another thread: more to do, a correction while it works, a question, or news that it needs. It knows nothing of this conversation. The person sees the message in both.",
      "Give a `message` or `continue: true` to resume failed or stopped work without a message. To switch first, choose as in `start_thread` (`start_options` lists the choices).",
      'A switch lets the current turn finish (`when: "next_turn"`, the default). With `when: "now"`, stop it as with `stop_thread` and start the next turn. This cancels your wait for its answer: send a `message` to ask again, or `continue: true` to resume without one.',
      "By default you get its answer once it is done: do not poll. With `wake: false` you neither wait for an answer nor resume work with `continue`. To only see how it stands or what was said there, `read_mention` is enough.",
      "If you only need a decision of the person, ask them here with `ask_person`, and no other thread.",
    ].join(" "),
    input: Schema.Struct({
      thread: Schema.String.annotate({ description: "Its link, or the ID of your subagent" }),
      message: Schema.optionalKey(Schema.NonEmptyString),
      continue: Schema.optionalKey(Schema.Boolean),
      ...MODEL_CHOICE,
      when: Schema.optionalKey(
        Schema.Literals(["now", "next_turn"]).annotate({
          description:
            '`"now"` needs `model`, `harness`, `effort` or `profile`, and cannot go with `wake: false`. Subagents cannot stop a turn.',
        }),
      ),
      forward: Forward,
      files: Files,
      wake: Wake,
      wait: Schema.optionalKey(
        Schema.Boolean.annotate({
          description: "With `false` its answer does not come to you, unless it is a subagent of yours",
        }),
      ),
    }),
    output: Started,
    // A message is found by the call, so a call that runs again sends no second one.
    resumable: true,
    run: Effect.fnUntraced(function* (
      {
        thread: name,
        message,
        continue: continues = false,
        when = "next_turn",
        forward,
        files,
        wake: wakes = true,
        wait: isAwaited = wakes,
        ...asked
      },
      call,
    ) {
      const changes = Object.keys(asked).length > 0;
      if (when === "now" && (!changes || !wakes)) {
        return yield* Tool.failed(
          'With `when: "now"`, choose a `model`, `harness`, `effort` or `profile` and leave out `wake: false`.',
        );
      }
      if (!wakes && (continues || isAwaited)) {
        return yield* Tool.failed("With `wake: false`, leave out `wait: true` and `continue: true`.");
      }
      if (continues === (message !== undefined)) {
        return yield* Tool.failed("Give either a `message` or `continue: true`.");
      }
      if (continues && (forward !== undefined || files !== undefined)) {
        return yield* Tool.failed("`forward` and `files` need a message.");
      }
      const { callId } = call;
      const script = scriptOf(call);
      const asker = { threadId, callId };
      const id = threadNamed(name);
      const target = id === undefined ? undefined : yield* readable.thread(id, asker, "act");
      if (target === undefined) {
        return yield* gone;
      }
      if (target.id === threadId) {
        return yield* Tool.failed("That is this conversation itself.");
      }
      const looked = yield* handing.look({ forward, files }, asker);
      const isToldOf = (yield* ceilings.of(asker)) === undefined;
      if ((continues || changes) && isOfOthers(yield* threads.markSent(asker, target.id))) {
        return yield* Tool.failed("Only the person's agents can change a thread's model or continue its work.");
      }
      const choice = changes
        ? yield* starting.pick(asked, {
            settings: yield* projects.settingsOf(target).pipe(Effect.catchTag("NotFound", refusedBy)),
            levels: ceilings.levels(asker),
            usual: Effect.succeed(target),
            preferred: target.engine,
          })
        : undefined;
      const sent = (read: string, handed: HandedOn | undefined) => ({
        value: startedOf(target.id),
        text: sentTo(target, read),
        ...alongOf(handed),
      });
      const child = target.parent?.threadId === threadId;
      // What a thread comes to goes back to who started it unasked, so a message alone may go there too.
      const isReport = !changes && !continues && target.id === (parent?.threadId ?? startedBy?.threadId);
      const usual = isReport ? "allow" : undefined;
      const detail = [
        target.title,
        ...(when === "now" ? ["Stop the current turn if running, including its calls and subagents."] : []),
        ...(choice === undefined ? [] : [changeOf(target, choice)]),
        message === undefined ? "Continue without a message" : shownWith(message, looked),
      ].join("\n\n");
      const current = Effect.gen(function* () {
        const now = yield* readable.thread(target.id, asker, "act");
        if (
          now === undefined ||
          now.projectId !== target.projectId ||
          now.parent?.threadId !== target.parent?.threadId ||
          (choice !== undefined && changeOf(now, choice) !== changeOf(target, choice))
        ) {
          return yield* gone;
        }
        if ((changes || continues) && isOfOthers(yield* threads.markSent(asker, target.id))) {
          return yield* Tool.failed("Only the person's agents can change a thread's model or continue its work.");
        }
        return now;
      });
      const guard = yield* sending.allow(
        asker,
        projectId,
        Effect.gen(function* () {
          const now = yield* current;
          const project = yield* projects.get(now.projectId).pipe(Effect.catchTag("NotFound", refusedBy));
          const { lowering, fingerprint } = yield* access.escalation(asker, now);
          const { actions, placement } = yield* sending.across(projectId, project, { detail, usual });
          actions.unshift({ kind: "thread.tell", target: project.name, detail });
          if (when === "now") {
            actions.push({ kind: "thread.stop", target: project.name, detail });
          }
          if (lowering !== undefined) {
            actions.push({
              kind: "thread.escalate",
              target: now.id,
              called: now.title,
              detail,
              ...(usual === undefined ? {} : { usual }),
              doubt: `Its agent can do more with this work than the one asking. The receiving thread is on “${lowering.from}”, the sender on “${lowering.to.join("” and “")}”.`,
            });
          }
          return actions.map((action) =>
            Object.assign({}, action, {
              thread: target.title || target.id,
              forwards: looked.citations,
              approvalScope: `${placement}:${target.id}`,
              authority: fingerprint,
            }),
          );
        }),
        target.id,
      );
      const now = yield* current;
      const key = child ? callId : `tell:${threadId}:${callId}`;
      const already = yield* ask(inbox.has(target.id, continues ? `goOn:${key}` : key));
      const handed = already ? undefined : yield* handing.take({ forward, files }, asker);
      const interrupt = when === "now" && !already && now.state === "running";
      if (interrupt) {
        if (parent !== null) {
          return yield* Tool.failed('A subagent cannot stop a turn. Use `when: "next_turn"`.');
        }
        yield* beginOnce(callId);
        yield* guard.verify;
        yield* stopFor(threadId, now);
        // Stop can return while the run still ends. Until then goOn would do nothing.
        const ended = yield* untilOver(Effect.map(ask(threadStore.workOf(target.id)), (work) => work.isUnfinished));
        if (Option.isNone(ended)) {
          return yield* Tool.failed("The thread is still stopping. Check it before trying again.");
        }
      }
      const deliver = <A>(action: Effect.Effect<A, NotFound | Rejected>) => {
        const changed =
          choice === undefined || already ? action : Effect.andThen(threads.update(target.id, choice.work), action);
        return guard.deliver(changed).pipe(Effect.catchTag(["NotFound", "Rejected"], refusedBy));
      };
      if (message === undefined) {
        yield* deliver(threads.goOn(target.id, key, child ? { threadId, script } : undefined));
        yield* wake(target.id);
        return {
          value: startedOf(target.id),
          text: `Continued ${renderMention({ kind: "thread", id: target.id, label: target.title })}`,
        };
      }
      const resume =
        interrupt && !child && (yield* pending(inbox, target.id)).some((one) => one.isHeld && !one.isThrottled);
      const before = interrupt ? yield* threads.meta(target.id).pipe(Effect.catchTag("NotFound", refusedBy)) : now;
      const read = resume
        ? "The current turn was stopped for the switch."
        : wakes
          ? yield* reads(before, { by: child ? "itsAgent" : "agent", isToldOf })
          : WITHOUT_WAKING;
      const letter = { text: message, handed, key, script };
      // A message without a teller is a new task for a subagent, which always owes an answer.
      if (child && wakes) {
        yield* deliver(threads.enqueue(target.id, { ...letter, source: "agent", sender: asker }));
        yield* wake(target.id);
        yield* events.publish({ _tag: "Wakes" });
        return sent(read, handed);
      }
      const tell = threads.tell(target.id, { ...letter, by: { ...asker, isAwaited }, wake: wakes });
      const signal = yield* deliver(resume ? Effect.andThen(threads.goOn(target.id), tell) : tell);
      if (signal) {
        yield* wake(target.id);
      }
      if (!wakes) {
        return sent(read, handed);
      }
      yield* events.publish({ _tag: "Wakes" });
      const isApart = yield* whenRead.isApart(
        target.id,
        (one) => one._tag === "User" && one.by?.threadId === threadId,
        now.levelChosenAt,
      );
      return sent(isApart ? APART : read, handed);
    }),
  });
});
