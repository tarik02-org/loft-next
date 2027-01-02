import { storableJson } from "@loft/database/storable";
import { CallId } from "@loft/domain/CallId";
import { MessageItem } from "@loft/domain/Thread";
import type { ReportItem, ThreadId } from "@loft/domain/Thread";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { canWake } from "./throttled.ts";
import { answeredKey, reportKey, ThreadInbox } from "./ThreadInbox.ts";
import { change, idOf, scriptName, ThreadRows } from "./ThreadRowsTest.ts";
import type { StoredInboxMessage, StoredThread } from "./ThreadRowsTest.ts";

const Json = Schema.fromJsonString(MessageItem);
const [encode, decode] = [Schema.encodeSync(Json), Schema.decodeSync(Json)];
/** As it comes back from where it is stored. */
const stored = (message: MessageItem) => decode(storableJson(encode(message)));

const isAmong = (ids: ReadonlyArray<string>) => (row: StoredInboxMessage) => ids.includes(row.id);
const isReport = (message: MessageItem | null): message is ReportItem => message?._tag === "Report";
const fromOf = (message: MessageItem | null) => (message?._tag === "User" ? message.from : undefined);
const byOf = (message: MessageItem | null) =>
  message?._tag === "User" || message?._tag === "Restart" ? message.by : undefined;
/** What the agent that a thread works for wrote, and no other one. */
const isTask = ({ message }: StoredInboxMessage) => fromOf(message) === "agent" && byOf(message) === undefined;
const askerOf = ({ parent, startedBy }: StoredThread) =>
  parent?.threadId ?? (startedBy?.isAwaited === true ? startedBy.threadId : undefined);

/**
 * `ThreadInbox` in memory, with what tests without a database ask. Of a transaction that fails, what it was given stays. It
 * has no message that nobody can read.
 */
export const ThreadInboxTest = Layer.unwrap(
  Effect.gen(function* () {
    const { threads, inbox, scripts, next } = yield* ThreadRows;

    const those = (is: (row: StoredInboxMessage) => boolean) =>
      [...inbox.values()].filter(is).toSorted((one, other) => one.seq - other.seq);
    const ofThread = (id: ThreadId) => those(({ threadId }) => threadId === id);
    const waiting = (id: ThreadId) => ofThread(id).filter(({ isDelivered }) => !isDelivered);
    const withKey = (id: ThreadId, key: string) => ofThread(id).find((row) => row.key === key);
    const hasOthers = (id: string) => those(({ withId }) => withId === id).length > 0;
    const asWaiting = ({ id, at, message, instructions, isHeld, isThrottled, ceiling }: StoredInboxMessage) =>
      message === null
        ? []
        : [
            {
              id,
              at,
              message,
              isHeld,
              isThrottled,
              hasOthers: hasOthers(id),
              hasInstructions: instructions !== undefined && instructions !== null,
              ceiling,
            },
          ];
    const set = (
      is: (row: StoredInboxMessage) => boolean,
      to: (row: StoredInboxMessage) => Partial<StoredInboxMessage>,
    ) => Effect.sync(() => change(inbox, is, to));

    const insert = Effect.fnUntraced(function* (
      threadId: ThreadId,
      key: string | null,
      row: Partial<StoredInboxMessage>,
    ) {
      if (!threads.has(threadId)) {
        return yield* Effect.die(new Error("There is no such thread"));
      }
      if (key !== null && withKey(threadId, key) !== undefined) {
        return undefined;
      }
      const seq = next();
      const id = idOf(seq);
      inbox.set(id, {
        message: null,
        isDelivered: false,
        isHeld: false,
        isThrottled: false,
        askedBy: null,
        script: null,
        withId: null,
        wokeAt: null,
        ceiling: null,
        ...row,
        id,
        threadId,
        key,
        seq,
        at: yield* Clock.currentTimeMillis,
      });
      return id;
    });

    return Layer.mock(ThreadInbox, {
      waiting: (id) =>
        Effect.sync(() => ({
          fitting: waiting(id)
            .filter(({ withId }) => withId === null)
            .flatMap(asWaiting),
          broken: [],
        })),
      // What takes one is not here: with these, an agent has taken what it was given.
      untaken: (id) => Effect.sync(() => waiting(id).flatMap(asWaiting)),
      has: (id, key) => Effect.sync(() => withKey(id, key) !== undefined),
      takeBack: (id, party) =>
        Effect.map(
          set(
            (row) => row.threadId === id && !row.isDelivered && row.ceiling?.some((one) => one.id === party) === true,
            () => ({ isDelivered: true, message: null, isThrottled: false }),
          ),
          (taken) => taken.length,
        ),
      takeOut: (id, messageId) =>
        Effect.sync(() => {
          const row = inbox.get(messageId);
          if (row?.threadId !== id || row.message === null) {
            return undefined;
          }
          if (!row.isHeld || row.isDelivered) {
            return "had";
          }
          inbox.set(messageId, { ...row, isDelivered: true, message: null });
          change(
            inbox,
            (one) => one.withId === messageId && !one.isDelivered && !canWake(one.message),
            () => ({ withId: null, isHeld: false }),
          );
          return "taken";
        }),
      reword: (id, key, text) =>
        Effect.map(
          set(
            (row) => row.threadId === id && row.key === key && !row.isDelivered && row.message?._tag === "User",
            ({ message }) => (message?._tag === "User" ? { message: { ...message, text } } : {}),
          ),
          (reworded) => reworded.length > 0,
        ),
      withdraw: (id, key) =>
        Effect.map(
          set(
            (row) => row.threadId === id && row.key === key && !row.isDelivered,
            () => ({ isDelivered: true, message: null, isThrottled: false }),
          ),
          (withdrawn) => withdrawn.length > 0,
        ),
      questions: (id) =>
        Effect.sync(() =>
          ofThread(id).flatMap(({ id: messageId, askedBy, isDelivered }) =>
            askedBy === null ? [] : [{ id: messageId, askedBy, isDelivered }],
          ),
        ),
      unanswered: (id) =>
        Effect.sync(() => {
          const asked = [...threads.values()].filter((row) =>
            id === undefined ? row.state !== "running" : row.id === id,
          );
          const tasks = asked.flatMap((thread) => {
            const [asker, task] = [askerOf(thread), ofThread(thread.id).findLast(isTask)];
            const report = asker === undefined || task === undefined ? undefined : withKey(asker, reportKey(task.id));
            const row =
              report === undefined
                ? task
                : ofThread(thread.id).findLast(
                    ({ key, seq }) => key?.startsWith(answeredKey("")) === true && seq > report.seq,
                  );
            if (asker === undefined || row === undefined || withKey(asker, reportKey(row.id)) !== undefined) {
              return [];
            }
            const answered = ofThread(thread.id).findLast((one) => withKey(asker, reportKey(one.id)) !== undefined);
            const first = ofThread(thread.id).find((one) => isTask(one) && one.seq > (answered?.seq ?? 0));
            const at = report === undefined ? (first?.at ?? row.at) : row.at;
            return [{ row: { ...row, at }, askedBy: asker, isTask: true }];
          });
          const questions = asked.flatMap(({ id: threadId }) =>
            ofThread(threadId).flatMap((row) =>
              row.askedBy === null ? [] : [{ row, askedBy: row.askedBy, isTask: false }],
            ),
          );
          const bySeq = (all: typeof tasks) => all.toSorted((one, other) => one.row.seq - other.row.seq);
          return [...bySeq(tasks), ...bySeq(questions)].map(
            ({ row: { id: messageId, threadId, at, isDelivered, script }, askedBy, isTask: isIt }) => ({
              id: messageId,
              threadId,
              askedBy,
              at,
              isTask: isIt,
              isDelivered,
              isForScript: script !== null && scripts.has(scriptName(askedBy, script)),
            }),
          );
        }),
      settle: (messageId) => set(isAmong([messageId]), () => ({ askedBy: null })),
      isAsking: (id) =>
        Effect.sync(
          () =>
            those(({ askedBy }) => askedBy === id).length > 0 ||
            waiting(id).some(({ isHeld, message }) => !isHeld && isReport(message)),
        ),

      throttled: (id) =>
        Effect.sync(() =>
          waiting(id)
            .filter(({ isThrottled, isHeld, message }) => isThrottled && !isHeld && canWake(message))
            .map(({ id: messageId, ceiling, message }) => ({
              id: messageId,
              ceiling,
              isFromOutside: fromOf(message) === "outside",
            })),
        ),
      part: (ids) =>
        set(
          (row) => isAmong(ids)(row) && !row.isDelivered && row.isHeld,
          () => ({ isHeld: false, isThrottled: true }),
        ),
      release: (ids, at) =>
        set(isAmong(ids), ({ id }) => ({
          isThrottled: false,
          withId: id === ids[0] ? null : (ids[0] ?? null),
          wokeAt: id === ids[0] ? at : null,
        })),
      attachNotes: (messageId, notes) => set(isAmong(notes), () => ({ withId: messageId })),
      toldWith: (messageId) =>
        Effect.sync(() =>
          those(({ withId }) => withId === messageId).flatMap(({ id, message, ceiling }) =>
            message === null ? [] : [{ id, message, ceiling }],
          ),
        ),
      wokeAt: (id, after, most) =>
        Effect.sync(() =>
          ofThread(id)
            .flatMap(({ wokeAt }) => (wokeAt !== null && wokeAt > after ? [wokeAt] : []))
            .toSorted((one, other) => other - one)
            .slice(0, most),
        ),

      lastAsked: (id, asker, isTasked) =>
        Effect.sync(() => {
          const last = ofThread(id).findLast((row) => {
            const by = byOf(row.message);
            return (
              (by?.threadId === asker &&
                by.isAwaited &&
                (row.message?._tag === "Restart" || fromOf(row.message) === "agent")) ||
              (isTasked && isTask(row))
            );
          });
          if (last === undefined) {
            return undefined;
          }
          const answer = withKey(asker, reportKey(last.id));
          return {
            id: last.id,
            isOpen: answer === undefined && (last.askedBy !== null || isTask(last)),
            ceiling: answer?.ceiling ?? null,
            report: answer !== undefined && isReport(answer.message) ? answer.message : null,
          };
        }),
      answerTo: (messageId, script) => set(isAmong([messageId]), () => ({ script })),
      scriptFor: (messageId, asker) =>
        Effect.sync(() => {
          const script = inbox.get(messageId)?.script ?? null;
          return script !== null && scripts.has(scriptName(asker, script)) ? CallId.make(script) : undefined;
        }),
      keepFor: (id, report, key, script, ceiling) =>
        Effect.map(
          insert(id, key, { message: stored(report), script, ceiling, isDelivered: true }),
          (added) => added !== undefined,
        ),
      takeKept: (id, key) =>
        Effect.map(
          set(
            (row) => row.threadId === id && row.key === key,
            () => ({ script: null, isDelivered: true }),
          ),
          ([kept]) => kept?.ceiling ?? null,
        ),
      letGoOf: (id, script, isStopped) =>
        set(
          (row) => row.threadId === id && row.script === script && isReport(row.message),
          ({ ceiling }) => ({ script: null, isDelivered: false, isHeld: isStopped, isThrottled: ceiling !== null }),
        ),

      add: Effect.fnUntraced(function* (id, message, key, { ceiling, script = null, isThrottled = false }) {
        const by = byOf(message);
        const askedBy = by?.isAwaited === true ? by.threadId : null;
        const added = yield* insert(id, key, { message: stored(message), askedBy, script, isThrottled, ceiling });
        if (askedBy !== null && added !== undefined) {
          change(
            inbox,
            (row) => row.threadId === id && row.askedBy === askedBy && row.id !== added,
            () => ({ askedBy: null }),
          );
        }
        return added !== undefined;
      }),
      withhold: (id, key) => Effect.map(insert(id, key, { isDelivered: true }), (added) => added !== undefined),

      hold: (id) =>
        set(
          (row) => row.threadId === id && !row.isDelivered,
          () => ({ isHeld: true }),
        ),
      letGo: (ids) => set(isAmong(ids), () => ({ isHeld: false, isThrottled: false })),

      setInstructions: (messageId, instructions) => set(isAmong([messageId]), () => ({ instructions })),
      instructionsWith: (messageId) => Effect.sync(() => inbox.get(messageId)?.instructions ?? undefined),
      setDelivered: (messageId) =>
        set(
          ({ id, withId }) => id === messageId || withId === messageId,
          () => ({ isDelivered: true }),
        ),
    });
  }),
);
