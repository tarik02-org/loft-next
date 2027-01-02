import { ask } from "@loft/database/Store";
import { inserted } from "@loft/database/statements";
import type { ThreadId } from "@loft/domain/Thread";
import { Equipment } from "@loft/plugin/server/Equipment";
import { Threads } from "@loft/plugin/server/Threads";
import * as JsonText from "@loft/utils/JsonText";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as RcMap from "effect/RcMap";
import * as Semaphore from "effect/Semaphore";

import { NOTICE } from "../Notice.ts";
import { ForgeProblem, isOver, itemKey, nameOf } from "../contract/Forge.ts";
import type { AccountId, ItemRef } from "../contract/Forge.ts";
import { Accounts } from "../contract/Accounts.ts";
import { Forges } from "./Forges.ts";
import { LinkStore } from "./LinkStore.ts";
import type { LinkId } from "../Link.ts";
import type { LinkedBy, StoredLink } from "./LinkStore.ts";
import { makePullWaits } from "./pullWaits.ts";
import { glanceOf, look } from "./news.ts";
import type { Looked } from "./news.ts";

/** How many are asked for at the same time. */
const AT_ONCE = 4;

const NOT_FOR_THREAD = "The account isn't available in this thread's zone";

const IS_AWAY = "Its account is Off here or was removed. Updates continue once it's back";

/** Asks hosts how things are that threads are about, keeps what was seen, and tells threads what is new. */
export const makeRefreshing = Effect.fn("makeRefreshing")(function* () {
  const accounts = yield* Accounts;
  const forges = yield* Forges;
  const threads = yield* Threads;
  const store = yield* LinkStore;
  const equipment = yield* Equipment;

  const pullOf = (ref: ItemRef, threadId?: ThreadId) =>
    accounts.askCode(ref.accountId, (code, host) => code.pull({ ...host, ...ref }, { isLook: true }), threadId);
  const issueOf = (ref: ItemRef, threadId?: ThreadId) =>
    accounts.askIssues(ref.accountId, (issues, host) => issues.read({ ...host, ...ref }), threadId);
  const howIs = (ref: ItemRef, threadId?: ThreadId): Effect.Effect<Looked, ForgeProblem> =>
    ref.kind === "pull"
      ? Effect.map(pullOf(ref, threadId), (item) => ({ kind: "pull", item }))
      : Effect.map(issueOf(ref, threadId), (item) => ({ kind: "issue", item }));

  /** Whether a thread may have what an account sees: the zones of a credential may change while a link is there. */
  const isForThread = Effect.fnUntraced(function* (threadId: ThreadId, { accountId }: ItemRef) {
    const { projectId } = yield* threads.get(threadId);
    return (yield* accounts.usableIn(projectId)).some(({ id }) => id === accountId);
  });

  const allowedFor = ({ threadId, ref }: Pick<StoredLink, "threadId" | "ref">) =>
    Effect.catchTag(isForThread(threadId, ref), "NotFound", () => Effect.succeed(false));

  /** Whether what happens there may wake the thread: not while the account is Off for it, or was sent away. */
  const isReachable = Effect.fnUntraced(
    function* ({ threadId, ref: { accountId } }: StoredLink) {
      const { projectId } = yield* threads.get(threadId);
      return (yield* equipment.reachable(projectId, threadId)).some(({ row }) => row === accountId);
    },
    Effect.catchTag("NotFound", () => Effect.succeed(false)),
  );

  const waits = yield* makePullWaits((row) =>
    Effect.gen(function* () {
      return (yield* allowedFor(row)) && (yield* isReachable(row));
    }),
  );

  const accountOf = (id: AccountId) => Effect.map(accounts.list, (all) => all.find((account) => account.id === id));

  /**
   * One at a time looks at something or changes it on its host. Else what Loft has just done there might be seen before
   * it is noted, and be told as news.
   */
  const turns = yield* RcMap.make({ lookup: (_what: string) => Semaphore.make(1) });
  const inTurnOf =
    (ref: ItemRef, keyOf: (address: string | undefined) => string) =>
    <A, E>(effect: Effect.Effect<A, E>): Effect.Effect<A, E> =>
      accountOf(ref.accountId).pipe(
        Effect.flatMap((account) => RcMap.get(turns, keyOf(account?.address))),
        Effect.flatMap((turn) => turn.withPermit(effect)),
        Effect.scoped,
      );
  const inTurn = (ref: ItemRef) => inTurnOf(ref, (address) => itemKey(address, ref));

  /**
   * What hosts say of many pull requests at once, by these very refs. Those that are not in it have to be read: their
   * host cannot say it, or did not.
   */
  const marksOf = Effect.fn("Links.marksOf")(function* (refs: ReadonlyArray<ItemRef>) {
    const adapters = yield* forges.adapters;
    const able = (yield* accounts.list).filter(({ kind }) => adapters.get(kind)?.code?.marks !== undefined);
    const marks = yield* Effect.forEach(
      able,
      Effect.fnUntraced(function* ({ id }) {
        const pulls = refs.filter(({ kind, accountId }) => kind === "pull" && accountId === id);
        if (pulls.length === 0) {
          return [];
        }
        const said = yield* (
          accounts
            .askCode(id, ({ marks: marksAt }, host) => marksAt?.(host, pulls) ?? Effect.succeed([]))
            // Reading them says what is wrong.
            .pipe(Effect.catchTag("ForgeProblem", () => Effect.succeed([])))
        );
        return pulls.flatMap((ref, index) => {
          const mark = said[index] ?? null;
          return mark === null ? [] : [[ref, mark] as const];
        });
      }),
      { concurrency: AT_ONCE },
    );
    return new Map(marks.flat());
  });

  /** Those that rested and were not seen since: what became of them did so before their thread was back. */
  const rested = new Set<LinkId>();

  /** Keeps what was seen, and tells the thread what is new if it watches. */
  const keep = Effect.fnUntraced(function* (row: StoredLink, looked: Looked, mark: string | null = null) {
    const at = yield* Clock.currentTimeMillis;
    const { seen, glance, news } = look(row.seen ?? undefined, looked, at, row.isWatched ? row.on : null);
    const hasEnded = isOver(glance.state);
    const endedAt = rested.has(row.id) ? (row.lookedAt ?? at) : at;
    const write = Effect.andThen(
      ask(store.see(row.id, { glance, seen, mark, isOver: hasEnded, at, endedAt })),
      Effect.sync(() => rested.delete(row.id)),
    );
    // The end of what a thread is about is told in any case, but wakes only one that waits for it.
    const isWanted = row.isWatched || (row.seen !== null && isOver(row.seen.state) !== hasEnded);
    if (news === undefined || !isWanted) {
      yield* write;
    } else if (row.isWatched && !(yield* isReachable(row))) {
      // Not as seen, so that it is still news then.
      yield* ask(store.pass(row.id, IS_AWAY, at));
    } else {
      const account = yield* accountOf(row.ref.accountId);
      const adapter = account === undefined ? undefined : (yield* forges.adapters).get(account.kind);
      const item = NOTICE.make({
        ref: row.ref,
        name: nameOf(row.ref, adapter?.forge),
        url: glance.url,
        ...(glance.status === undefined ? {} : { status: glance.status }),
        note: row.isWatched ? row.note : null,
        news,
      });
      yield* threads.add(row.threadId, [{ key: `${row.id}:${at}`, item }], {
        wakes: row.isWatched,
        remember: write,
      });
    }
  });

  /** Keeps it for a thread that is told only once it is back. */
  const glimpse = Effect.fnUntraced(function* ({ id }: StoredLink, looked: Looked) {
    const glance = glanceOf(looked);
    yield* ask(store.glimpse(id, { glance, isOver: isOver(glance.state), at: yield* Clock.currentTimeMillis }));
  });

  /**
   * Looks how something is, wherever it is linked with this account. The database tells the app what is new. It is not
   * read if `mark` is what its host said when it was read last. That is asked for before, never after: what happens in
   * between is then read twice, and not missed.
   */
  const refresh = Effect.fn("Links.look")(function* (ref: ItemRef, mark: string | null = null) {
    const linked = yield* ask(store.withAccount(ref));
    const away = yield* threads.putAway(linked.flatMap((row) => (row.isWatched ? [row.threadId] : [])));
    const isResting = (row: StoredLink) => row.isWatched && away.has(row.threadId);
    const allowed = new Set((yield* Effect.filter(linked, allowedFor)).map(({ id }) => id));
    for (const { id } of linked.filter((row) => !allowed.has(row.id))) {
      yield* ask(store.pass(id, NOT_FOR_THREAD, yield* Clock.currentTimeMillis));
    }

    if (allowed.size === 0) {
      return;
    }
    // A first green after a push needs another look, even if the host reports no change.
    const isAsSeen = (row: StoredLink) =>
      allowed.has(row.id) &&
      row.problem === null &&
      row.mark === mark &&
      !(row.seen?.isPassing === true && row.seen.checked !== "passing");
    const waited = linked.filter((row) => !isResting(row));
    if (mark !== null && (waited.length === 0 ? linked : waited).every(isAsSeen)) {
      yield* ask(store.still(ref, yield* Clock.currentTimeMillis));
      return;
    }
    const result = yield* Effect.result(howIs(ref));
    if (result._tag === "Failure") {
      const { message } = result.failure;
      yield* ask(store.fail(ref, message, yield* Clock.currentTimeMillis));
    } else {
      // As they are by now: somebody may have ended a watch, or taken a link away, while the host was asked.
      const now = (yield* ask(store.withAccount(ref))).filter(({ id }) => allowed.has(id));
      yield* Effect.forEach(
        now,
        (row) => (isResting(row) ? glimpse(row, result.success) : keep(row, result.success, mark)),
        { discard: true },
      );
    }
  });

  const lookAt = (ref: ItemRef, mark?: string) => Effect.tap(refresh(ref, mark), () => waits.changed(ref));

  return {
    waits,
    /** Nobody looks at these for a thread, as it is put away. */
    leave: (ids: Iterable<LinkId>) => {
      for (const id of ids) {
        rested.add(id);
      }
    },
    pullOf,
    allowedFor,
    marksOf,
    inTurn,
    /**
     * One at a time merges in a repository. Whoever does so needs the turns of all that go along, and is the only one who
     * has several: two of them could wait for each other.
     */
    inTurnToMerge: (ref: ItemRef) =>
      inTurnOf(ref, (address) => JsonText.of(["merge", address ?? null, ref.repository.toLowerCase()])),
    look: (ref: ItemRef, mark?: string) => inTurn(ref)(lookAt(ref, mark)),
    /** With each of the accounts that it is linked with. */
    lookEverywhere: Effect.fn("Links.lookEverywhere")(function* (ref: ItemRef) {
      const byAccount = new Map((yield* ask(store.list({ ref }))).map((row) => [row.ref.accountId, row.ref]));
      yield* Effect.forEach(byAccount.values(), (its) => inTurn(its)(lookAt(its)), {
        concurrency: AT_ONCE,
        discard: true,
      });
    }),
    /** Links something with a thread, as it is now. */
    link: Effect.fnUntraced(function* (threadId: ThreadId, ref: ItemRef, by: Exclude<LinkedBy, "branch">) {
      if (!(yield* isForThread(threadId, ref))) {
        return yield* new ForgeProblem({ reason: { _tag: "Refused" }, detail: NOT_FOR_THREAD });
      }
      const it = { threadId, ref };
      const one = inserted(ask(store.list(it)));
      yield* inTurn(ref)(
        Effect.gen(function* () {
          const looked = yield* howIs(ref, threadId);
          yield* ask(store.add(threadId, ref, by));
          if ((yield* ask(store.list(it))).length === 0) {
            yield* ask(store.forgetSeen(it));
          }
          yield* keep(yield* one, looked);
        }),
      );
      return yield* one;
    }),
  };
});
