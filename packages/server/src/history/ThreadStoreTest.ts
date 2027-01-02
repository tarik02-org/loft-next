import { partsOf } from "@loft/domain/Model";
import { ThreadId } from "@loft/domain/Thread";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { metaOf, shownOf } from "./shownThread.ts";
import { change, idOf, ThreadRows } from "./ThreadRowsTest.ts";
import type { StoredThread } from "./ThreadRowsTest.ts";
import { ThreadStore } from "./ThreadStore.ts";
import type { KeptInstead, ThreadChoice } from "./ThreadStore.ts";

const NEW = {
  state: "idle",
  unread: false,
  result: null,
  isQuiet: false,
  parent: null,
  forkedFrom: null,
  startedBy: null,
  closedAt: null,
  reopenedAt: null,
  isKeptOpen: false,
  resumesAt: null,
  wakesAt: null,
  wakesCount: 0,
  queuedAt: null,
  queuedFor: null,
  settings: null,
  settingsUntil: null,
  level: null,
  levelChosenAt: null,
  agent: null,
  insteadOf: null,
  pendingFailover: null,
  slot: null,
  lastPosition: 0,
  isWoken: false,
} satisfies Partial<StoredThread>;

const choiceIn = ({
  model,
  engine,
  effort,
  speed = "normal",
  context,
  cache,
  profileId,
  setup,
}: ThreadChoice): ThreadChoice => ({
  model,
  engine,
  effort,
  speed,
  context,
  cache,
  profileId,
  setup,
});

const meta = ({
  profileId,
  setup,
  forkedFrom: _forkedFrom,
  lastPosition: _position,
  isWoken: _isWoken,
  queuedFor: _for,
  slot: _slot,
  ...row
}: StoredThread) =>
  metaOf({
    ...row,
    profile: setup === null ? null : { id: profileId, name: setup.profile },
  });

/**
 * `ThreadStore` in memory, with what tests without a database ask. Of a transaction that fails, what it was given stays,
 * and nobody waits for the turn of another one.
 */
export const ThreadStoreTest = Layer.unwrap(
  Effect.map(ThreadRows, ({ threads, inbox, answered, next }) => {
    const set = (id: ThreadId, to: (row: StoredThread, now: number) => Partial<StoredThread>) =>
      Effect.map(Clock.currentTimeMillis, (now) => {
        change(
          threads,
          (row) => row.id === id,
          (row) => to(row, now),
        );
      });
    const waiting = (id: ThreadId) =>
      [...inbox.values()].filter(({ threadId, isDelivered }) => threadId === id && !isDelivered);
    const isUnfinished = ({ id, state, queuedAt }: StoredThread) =>
      queuedAt === null &&
      (state === "running" || waiting(id).some(({ isHeld, isThrottled }) => !isHeld && !isThrottled));
    const isAtWork = ({ id, state }: StoredThread): boolean =>
      state === "running" || [...threads.values()].some((one) => one.parent?.threadId === id && isAtWork(one));
    const shown = ({
      profileId,
      setup,
      lastPosition: _position,
      isWoken: _isWoken,
      queuedFor: _for,
      ...row
    }: StoredThread) =>
      shownOf({
        ...row,
        profile: setup === null ? null : { id: profileId, name: setup.profile },
        held: waiting(row.id).filter(({ isHeld }) => isHeld).length,
        leftCalls: null,
        endedCalls: null,
        equipment: null,
      });
    const those = (is: (row: StoredThread) => boolean) =>
      Effect.sync(() => [...threads.values()].filter(is).map(shown));
    const insert = (row: Omit<StoredThread, "id" | "createdAt" | "updatedAt">, newId?: string) =>
      Effect.map(Clock.currentTimeMillis, (now) => {
        const id = ThreadId.make(newId ?? idOf(next()));
        threads.set(id, { ...row, id, createdAt: now, updatedAt: now });
        return id;
      });
    const choose = (id: ThreadId, choice: ThreadChoice, insteadOf: KeptInstead | null) =>
      set(id, ({ model, resumesAt }) => ({
        ...choiceIn(choice),
        insteadOf,
        resumesAt: model === choice.model ? resumesAt : null,
      }));

    return Layer.mock(ThreadStore, {
      some: (ids) => those(({ id }) => ids.includes(id)),
      // Here nothing is pinned, and nothing gets old.
      atHand: () => those(() => true),
      older: () => Effect.succeed([]),
      ofProject: (id) =>
        Effect.map(
          those(({ projectId, parent }) => projectId === id && parent === null),
          (all) => all.map((one) => one.id),
        ),
      around: (id) =>
        Effect.map(
          those(({ parent, startedBy }) => parent?.threadId === id || startedBy?.threadId === id),
          (all) => all.map((one) => one.id),
        ),
      get: (id) =>
        Effect.map(
          those((row) => row.id === id),
          ([thread]) => thread,
        ),
      meta: (id) =>
        Effect.sync(() => {
          const found = threads.get(id);
          return found === undefined ? undefined : meta(found);
        }),
      children: (id) => those(({ parent }) => parent?.threadId === id),
      childOf: (id, callId) =>
        Effect.map(
          those(({ parent }) => parent?.threadId === id && parent.callId === callId),
          ([thread]) => thread,
        ),
      startedBy: (id) => those(({ startedBy }) => startedBy?.threadId === id),
      countStarted: (id, except) =>
        Effect.sync(() => {
          const started = [...threads.values()].filter((one) => one.startedBy?.threadId === id && one.id !== except);
          return {
            atWork: started.filter(isAtWork).length,
            queued: started.filter(({ queuedAt }) => queuedAt !== null).length,
          };
        }),
      queued: Effect.sync(() =>
        [...threads.values()]
          .flatMap(({ id, projectId, startedBy, queuedAt, queuedFor }) =>
            queuedAt === null || queuedFor === null || startedBy === null
              ? []
              : [{ queuedAt, id, projectId, askedBy: startedBy.threadId, callId: startedBy.callId, by: queuedFor }],
          )
          .toSorted((one, other) => one.queuedAt - other.queuedAt)
          .map(({ queuedAt: _at, ...one }) => one),
      ),
      queue: (id, by) => set(id, (_, now) => ({ result: null, state: "idle", queuedAt: now, queuedFor: by })),
      leaveQueue: (id, state) =>
        Effect.map(Clock.currentTimeMillis, (now) => {
          const left = change(
            threads,
            (row) => row.id === id && row.queuedAt !== null,
            () => ({ state, queuedAt: null, queuedFor: null, updatedAt: now }),
          );
          return left.length > 0;
        }),
      workOf: (id) =>
        Effect.sync(() => {
          const row = threads.get(id);
          return row === undefined
            ? { isUnfinished: false, isShown: false, standsIn: false, hasAnswered: true, mayWait: false }
            : {
                isUnfinished: isUnfinished(row),
                isShown: row.state === "running" && row.resumesAt === null && row.wakesAt === null,
                standsIn: row.insteadOf !== null,
                ...(row.pendingFailover === null ? {} : { pendingFailover: row.pendingFailover }),
                model: row.model,
                hasAnswered: answered.has(id),
                mayWait: row.parent !== null,
              };
        }),
      standing: (ids) =>
        Effect.sync(() =>
          [...threads.values()]
            .filter(({ id }) => ids.includes(id))
            .map(({ id, state }) => ({
              id,
              is:
                state === "running"
                  ? "working"
                  : state === "failed" || waiting(id).every(({ isThrottled }) => isThrottled)
                    ? "resting"
                    : "stopped",
            })),
        ),
      setWakesAt: (id, wakesAt, wakesCount) => set(id, () => ({ wakesAt, wakesCount })),
      forgetWakesAt: (but) =>
        Effect.sync(() => {
          change(
            threads,
            ({ id }) => !but.includes(id),
            () => ({ wakesAt: null }),
          );
        }),
      setQuiet: (id, isQuiet) => set(id, () => ({ isQuiet })),
      setSettings: (id, own) => set(id, () => ({ settings: own?.settings ?? null, settingsUntil: own?.until ?? null })),
      stirIfWorking: (id) =>
        set(id, ({ state, isWoken }, now) =>
          state === "running" && !isWoken ? { updatedAt: now, closedAt: null } : {},
        ),

      hasLeftStop: () => Effect.succeed(false),
      takePositions: (id, count) =>
        Effect.sync(() => {
          const [row] = change(
            threads,
            (one) => one.id === id,
            ({ lastPosition }) => ({ lastPosition: lastPosition + count }),
          );
          return row === undefined ? undefined : row.lastPosition - count + 1;
        }),

      // Here nobody has an agent.
      heldBy: () => Effect.succeed([]),
      add: ({ projectId, title, startedBy, agent: _agent, newId, ...choice }) =>
        insert({ ...NEW, ...choiceIn(choice), projectId, title, startedBy }, newId),
      addChild: ({ parentId, callId, title, choice }) =>
        Effect.suspend(() => {
          const row = threads.get(parentId);
          const has = [...threads.values()].some(
            ({ parent }) => parent?.threadId === parentId && parent.callId === callId,
          );
          return row === undefined || has
            ? Effect.undefined
            : insert({
                ...NEW,
                ...(choice === undefined ? { ...choiceIn(row), cache: null } : choiceIn(choice)),
                projectId: row.projectId,
                title,
                insteadOf: choice === undefined ? row.insteadOf : null,
                state: "running",
                parent: { threadId: parentId, callId },
                level: row.level,
              });
        }),

      setTitle: (id, title) => set(id, () => ({ title })),
      setUnread: (id, unread) => set(id, () => ({ unread })),
      lockFailovers: () => Effect.void,
      setPendingFailover: (id, pendingFailover) => set(id, () => ({ pendingFailover })),
      resetFailovers: ({ provider, model }, until) =>
        Effect.sync(() => {
          for (const [id, row] of threads) {
            const pending = row.pendingFailover;
            if (
              pending !== null &&
              partsOf(pending.model).provider === provider &&
              (model === null ? pending.reason === "auth" : pending.reason !== "auth" && pending.model === model)
            ) {
              threads.set(id, { ...row, pendingFailover: { ...pending, until } });
            }
          }
        }),
      choose: (id, choice) => choose(id, choice, null),
      touch: (id) => set(id, (_, now) => ({ updatedAt: now })),
      settle: (id, isSettled) =>
        set(id, ({ closedAt }, now) =>
          isSettled
            ? { closedAt: closedAt ?? now, isKeptOpen: false, resumesAt: null }
            : { closedAt: null, isKeptOpen: true, reopenedAt: now },
        ),
      setState: (id, state, result) =>
        set(id, ({ isWoken, updatedAt, closedAt, parent, unread, state: before }, now) => ({
          state,
          result: result ?? null,
          resumesAt: null,
          wakesAt: null,
          isWoken: isWoken && state === "running",
          updatedAt: isWoken && state === "running" ? updatedAt : now,
          closedAt: !isWoken || state === "running" ? closedAt : null,
          unread: parent === null && (unread || (before === "running" && state !== "running")),
        })),
      endQuietly: (id) => set(id, () => ({ state: "idle", isWoken: false })),
      hold: (id) =>
        Effect.sync(() => {
          const row = threads.get(id);
          return { isAtRest: row?.state === "idle", woken: row?.isWoken === true ? row.projectId : undefined };
        }),
      stir: (id, by) =>
        set(id, ({ state, isWoken: before, updatedAt, closedAt, queuedAt, queuedFor }, now) => {
          const isPersons = by === "person";
          const isWoken =
            !isPersons && by !== "message" && (before || ((by === "woke" || by === "asked") && state !== "running"));
          const isUnseen = isWoken && by !== "asked";
          return {
            result: null,
            state: queuedAt === null || isPersons ? "running" : state,
            ...(isPersons ? { queuedAt: null, queuedFor: null } : { queuedAt, queuedFor }),
            resumesAt: null,
            wakesAt: null,
            isWoken,
            updatedAt: isUnseen ? updatedAt : now,
            closedAt: isUnseen || by === "goingOn" ? closedAt : null,
            ...(isPersons ? { isKeptOpen: false, reopenedAt: now } : {}),
          };
        }),

      setResume: (id, at) => set(id, () => ({ resumesAt: at })),
      cancelResume: (id) => set(id, () => ({ resumesAt: null })),
      failResume: (id) => set(id, () => ({ resumesAt: null, unread: true })),
      due: (now) =>
        Effect.sync(() =>
          [...threads.values()]
            .flatMap(({ id, resumesAt }) => (resumesAt === null || resumesAt > now ? [] : [{ id, resumesAt }]))
            .toSorted((one, other) => one.resumesAt - other.resumesAt)
            .map(({ id }) => id),
        ),
      dueSince: (id, now) =>
        Effect.sync(() => {
          const at = threads.get(id)?.resumesAt ?? undefined;
          return at === undefined || at > now ? undefined : at;
        }),
      nextResume: (time) =>
        Effect.sync(
          () =>
            [...threads.values()]
              .flatMap(({ resumesAt }) => (resumesAt === null || resumesAt <= time ? [] : [resumesAt]))
              .toSorted((one, other) => one - other)[0],
        ),
    });
  }),
);
