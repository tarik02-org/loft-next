import type { BranchId } from "@loft/domain/Thread";
import { partOf } from "@loft/database/statements";
import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import { NotFound } from "@loft/domain/error";
import * as Thread from "@loft/domain/Thread";
import type { EngineSessionId } from "@loft/domain/Engine";
import type { EngineEvent } from "@loft/engine/Engine";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { BranchStore } from "./BranchStore.ts";
import { BranchStoreLive } from "./BranchStoreLive.ts";
import { History } from "./History.ts";
import type { Place, TurnRange } from "./History.ts";
import { ItemStore } from "./ItemStore.ts";
import { ItemStoreLive } from "./ItemStoreLive.ts";
import { ABOVE, beginOf, BELOW, endOf, isWithin as fits, OLDER, withChanges } from "./paging.ts";
import type { PageSize } from "./paging.ts";
import { textOf } from "./parts.ts";
import { makeRecording } from "./recording.ts";
import { SessionStoreLive } from "./SessionStoreLive.ts";
import { TellingStore } from "./TellingStore.ts";
import { TellingStoreLive } from "./TellingStoreLive.ts";
import { ThreadInboxLive } from "./ThreadInboxLive.ts";
import { ThreadStore } from "./ThreadStore.ts";
import { ThreadStoreLive } from "./ThreadStoreLive.ts";
import { TurnStore } from "./TurnStore.ts";
import { TurnStoreLive } from "./TurnStoreLive.ts";
import { versionsOf } from "./versions.ts";

/** What was before the first turn, such as an environment that was attached before anybody wrote. */
const beforeAll = (items: ReadonlyArray<Thread.ItemHead>, first: Thread.ItemHead): Thread.Turn => ({
  ordinal: 0,
  first: 0,
  state: "done",
  startedAt: first.createdAt,
  endedAt: first.createdAt,
  usage: {},
  isShared: false,
  context: null,
  items,
});

export const makeHistory = Effect.fn("makeHistory")(function* () {
  const threads = yield* ThreadStore;
  const branches = yield* BranchStore;
  const items = yield* ItemStore;
  const turns = yield* TurnStore;
  const tellings = yield* TellingStore;
  const record = yield* makeRecording();
  const atomically = yield* makeAtomically();

  const current = Effect.fnUntraced(function* (id: Thread.ThreadId) {
    return (yield* branches.current(id)) ?? (yield* Effect.die(new Error("The thread has no branch")));
  });
  /** Also keeps others from writing in the thread until the transaction ends. */
  const takePositions = Effect.fnUntraced(function* (id: Thread.ThreadId, count: number) {
    return (yield* threads.takePositions(id, count)) ?? (yield* Effect.die(new Error("The thread is gone")));
  });

  /** Where a page begins that ends before a position. */
  const beginBefore = Effect.fnUntraced(function* (branchId: BranchId, before: number, size: PageSize) {
    const found = yield* items.behind(branchId, before, size.items + 1);
    return beginOf(withChanges(found, yield* turns.behind(branchId, before, size.turns + 1)), size);
  });

  const aheadOf = Effect.fnUntraced(function* (branchId: BranchId, after: number, size: PageSize) {
    const found = yield* items.ahead(branchId, after, size.items + 1);
    return withChanges(found, yield* turns.ahead(branchId, after, size.turns + 1));
  });
  /** Where a page ends that begins after a position; nothing if it reaches the end. */
  const endAfter = Effect.fnUntraced(function* (branchId: BranchId, after: number, size: PageSize) {
    return endOf(yield* aheadOf(branchId, after, size), size);
  });

  /** The end of what is before a position: a turn goes on behind it unless one begins there. */
  const endBefore = Effect.fnUntraced(function* (branchId: BranchId, before: number) {
    const [last] = yield* items.behind(branchId, before, 1);
    const upTo = last?.position ?? 0;
    const [next] = yield* items.ahead(branchId, upTo, 1);
    const [turn] = yield* turns.ahead(branchId, upTo, 1);
    return next === undefined ? undefined : { upTo, goesOn: turn?.first !== next.position };
  });

  /** What is between two positions, and the turn that the first of them is in. */
  const turnsBetween = Effect.fnUntraced(function* (branchId: BranchId, after: number, before: number) {
    const known = yield* items.heads(branchId, after, before);
    const found = yield* turns.shown(branchId, after, before);
    const [first] = found;
    // What was written between the two reads is in what is said of the turns: one that has just ended would be over
    // without its last words, and the items of one that has just begun would count to the one before it.
    const last = known.at(-1)?.position ?? after;
    const upTo = first?.upTo ?? last;
    const heads = upTo > last ? [...known, ...(yield* items.heads(branchId, last, upTo + 1))] : known;
    const early = heads.filter(({ position }) => first === undefined || position < first.first);
    const [earliest] = early;
    return [
      ...(earliest === undefined ? [] : [beforeAll(early, earliest)]),
      ...found.map(({ askedBy, levels, heldBy, places, patch, upTo: _upTo, ...turn }, index): Thread.Turn => {
        const to = found[index + 1]?.first ?? Infinity;
        return Object.assign(
          {},
          turn,
          patch ?? {},
          askedBy === null ? {} : { askedBy },
          levels === null ? {} : { levels },
          heldBy === null ? {} : { heldBy },
          places === null ? {} : { places },
          {
            items: heads.filter(({ position }) => position >= turn.first && position < to),
          },
        );
      }),
    ];
  });

  const branch: History["Service"]["branch"] = Effect.fn("History.branch")((id) => ask(current(id)));

  const choose: History["Service"]["choose"] = Effect.fn("History.choose")(function* (id, branchId) {
    const isShown = yield* Effect.andThen(threads.takePositions(id, 0), branches.show(id, branchId)).pipe(
      atomically,
      orDieAway,
    );
    return isShown ? undefined : yield* new NotFound({ entity: "Message", id: branchId });
  });

  const beginningOf: History["Service"]["beginningOf"] = Effect.fn("History.beginningOf")((id, position) =>
    Effect.map(ask(branches.beginningOf(id, position)), (at) => at ?? 0),
  );

  const versions: History["Service"]["versions"] = Effect.fn("History.versions")(function* (id) {
    return versionsOf(yield* ask(branches.ofThread(id)), yield* ask(branches.steps(id)));
  });

  const callAt: History["Service"]["callAt"] = Effect.fnUntraced(function* (id, callId) {
    return yield* ask(items.callAt(id, callId));
  });

  const calledAt: History["Service"]["calledAt"] = Effect.fnUntraced(function* (id, callId) {
    return yield* ask(items.calledAt(id, callId));
  });

  const spokenAt: History["Service"]["spokenAt"] = Effect.fnUntraced(function* (id, position) {
    return yield* ask(items.spokenAt(id, position));
  });

  const outline: History["Service"]["outline"] = Effect.fnUntraced(function* (id, before, most) {
    return yield* ask(items.outline(id, before, most));
  });

  const files: History["Service"]["files"] = Effect.fnUntraced(function* (id) {
    return yield* ask(items.files(id));
  });

  const exchanges: History["Service"]["exchanges"] = Effect.fn("History.exchanges")(function* (id, wanted) {
    const found = yield* items.exchanges(id, wanted);
    const at = [...new Set(found.flatMap(({ position, after }) => [position, ...after]))];
    const whole = new Map(
      (at.length === 0 ? [] : yield* items.read({ threadId: id }, { at })).map((item) => [item.position, item]),
    );
    const itemsAt = (positions: ReadonlyArray<number>) => positions.flatMap((position) => whole.get(position) ?? []);
    return found.flatMap(({ position, after, sentAt, key, isAfterOthers }) =>
      itemsAt([position]).map((said) => ({ said, after: itemsAt(after), sentAt, key, isAfterOthers })),
    );
  }, ask);

  const begin: History["Service"]["begin"] = Effect.fn("History.begin")(function* (id, from) {
    yield* branches.add(id, from);
    if (from !== undefined) {
      // What it shows of the other one has these.
      yield* takePositions(id, from.at);
    }
  }, ask);

  const turnOff: History["Service"]["turnOff"] = Effect.fn("History.turnOff")(
    function* (id, position) {
      yield* takePositions(id, 0);
      const left = yield* branches.leave(id);
      if (left === undefined) {
        return yield* Effect.die(new Error("The thread has no branch"));
      }
      return yield* branches.add(id, { branchId: left, at: position });
    },
    atomically,
    orDieAway,
  );

  const emptyAfter: History["Service"]["emptyAfter"] = Effect.fn("History.emptyAfter")(function* (id, at) {
    const empty = (yield* branches.ofThread(id)).filter(({ after, isEmpty }) => isEmpty && after === at);
    return empty.toSorted((one, other) => one.rank - other.rank)[0]?.id;
  }, ask);

  const turnTrees: History["Service"]["turnTrees"] = Effect.fnUntraced(function* (id) {
    return yield* ask(turns.started(id));
  });

  const lastTurn: History["Service"]["lastTurn"] = Effect.fn("History.lastTurn")(function* (id) {
    const last = yield* turns.lastOf(id);
    // It goes on in the branch that this one left.
    return last?.state === "running" && !last.isOwn ? "stopped" : last?.state;
  }, ask);

  const heardInLastTurn: History["Service"]["heardInLastTurn"] = Effect.fn("History.heardInLastTurn")(function* (id) {
    const first = yield* turns.workOf(id);
    const heard =
      first === undefined
        ? []
        : yield* items.read({ threadId: id }, { after: first - 1, kinds: ["User", "Wake"] });
    return heard.filter(({ content }) => !Thread.isStatusAsked(content));
  }, ask);

  const endsForPerson: History["Service"]["endsForPerson"] = Effect.fn("History.endsForPerson")(
    (id) => turns.endForPerson(id),
    ask,
  );

  const isForPerson: History["Service"]["isForPerson"] = Effect.fn("History.isForPerson")(
    (id) => turns.isForPerson(id),
    ask,
  );

  const openTurn: History["Service"]["openTurn"] = Effect.fn("History.openTurn")(function* (id) {
    const branchId = yield* current(id);
    const last = yield* turns.last(branchId);
    if (last === undefined || last.branchId !== branchId || last.state !== "running") {
      return undefined;
    }
    const told = yield* tellings.toldIn(id, last);
    const names = new Map(told.map((one) => [one.position, one]));
    const whole = (yield* items.at(told)).map(({ position, content }) => ({
      content,
      nativeId: names.get(position)?.nativeId ?? null,
      messageId: names.get(position)?.messageId ?? null,
    }));
    return { key: `${branchId}:${last.ordinal}`, items: whole };
  }, ask);

  // Pi has much to store that is nothing to the history. In its transaction this has a savepoint, as it starts again by
  // itself there.
  const recordInHistory = Effect.fn("History.record")((id: EngineSessionId, events: ReadonlyArray<EngineEvent>) =>
    events.length === 0 ? Effect.void : record(id, events).pipe(partOf(atomically), ask),
  );

  const giveUp: History["Service"]["giveUp"] = Effect.fn("History.giveUp")((id) =>
    ask(Effect.flatMap(current(id), turns.giveUp)),
  );

  const noteInHistory: History["Service"]["note"] = Effect.fn("History.note")(
    function* (id, note) {
      const position = yield* takePositions(id, 1);
      yield* items.add([{ branchId: yield* current(id), position, content: note }]);
    },
    atomically,
    orDieAway,
  );

  const itemsAfter: History["Service"]["itemsAfter"] = Effect.fnUntraced(function* (id, position) {
    return yield* ask(items.read({ threadId: id }, { after: position }));
  });

  const itemsOf = Effect.fnUntraced(function* (branchId: BranchId, position: number) {
    return yield* ask(items.read({ branchId }, { after: position }));
  });

  const itemsAt = Effect.fn("History.itemsAt")((branchId: BranchId, positions: ReadonlyArray<number>) =>
    positions.length === 0 ? Effect.succeed([]) : ask(items.read({ branchId }, { at: positions })),
  );

  const headsAfter = Effect.fnUntraced(function* (branchId: BranchId, position: number) {
    return yield* ask(items.heads(branchId, position, Number.MAX_SAFE_INTEGER));
  });

  const headsAt = Effect.fnUntraced(function* (branchId: BranchId, positions: ReadonlyArray<number>) {
    return yield* ask(items.headsAt(branchId, positions));
  });

  const putAfter: History["Service"]["putAfter"] = Effect.fn("History.putAfter")((id, position) =>
    Effect.map(ask(items.read({ threadId: id }, { after: position, kinds: ["Plugin"] })), (found) =>
      found.flatMap(({ content, ...item }) => (content._tag === "Plugin" ? [{ ...item, content }] : [])),
    ),
  );

  const itemsBefore: History["Service"]["itemsBefore"] = Effect.fnUntraced(function* (id, position, { kinds, most }) {
    return yield* ask(items.read({ threadId: id }, { before: position, kinds, most: { count: most, from: "end" } }));
  });

  const itemAt: History["Service"]["itemAt"] = Effect.fn("History.itemAt")(function* (id, position) {
    const found = yield* branches.showing(id, position);
    const [item] = yield* items.at(found === undefined ? [] : [{ branchId: found.saidOn, position }]);
    return found === undefined || item === undefined
      ? undefined
      : {
          item: { position, createdAt: item.createdAt, content: item.content },
          branchId: found.branchId,
          isCurrent: found.isCurrent,
        };
  }, ask);

  const itemsAround: History["Service"]["itemsAround"] = Effect.fn("History.itemsAround")(function* (
    id,
    position,
    reach,
    options,
  ) {
    const shown = options?.anyVersion === true ? yield* branches.showing(id, position) : undefined;
    const branchId = shown?.branchId ?? (yield* current(id));
    return [
      ...(yield* items.read({ branchId }, { before: position, most: { count: reach, from: "end" } })),
      ...(yield* items.read({ branchId }, { after: position - 1, most: { count: reach + 1, from: "start" } })),
    ];
  }, ask);

  const at = Effect.fnUntraced(function* (places: ReadonlyArray<Place>) {
    return yield* ask(items.at(places));
  });

  const turnsInHistory = Effect.fn("History.turns")(function* (
    branchId: BranchId,
    { before = Number.MAX_SAFE_INTEGER, from, size }: TurnRange,
  ) {
    const last = yield* beginBefore(branchId, before, size);
    const after =
      from === undefined || from > last ? last : Math.min(last, yield* beginBefore(branchId, from + 1, ABOVE));
    const found = yield* turnsBetween(branchId, after, before);
    return { after, turns: found.filter((turn) => turn.items.length > 0) };
  }, ask);

  const window: History["Service"]["window"] = Effect.fn("History.window")(function* (branchId, where) {
    const after =
      "after" in where
        ? where.after
        : "before" in where
          ? yield* beginBefore(branchId, where.before, OLDER)
          : yield* beginBefore(branchId, where.around + 1, ABOVE);
    const end =
      "before" in where
        ? yield* endBefore(branchId, where.before)
        : "after" in where
          ? yield* endAfter(branchId, after, OLDER)
          : yield* endAfter(branchId, where.around, BELOW);
    const found = yield* turnsBetween(branchId, after, end === undefined ? Number.MAX_SAFE_INTEGER : end.upTo + 1);
    const calls = found.flatMap((turn) =>
      turn.items.flatMap(({ content }) =>
        content._tag === "Assistant" ? content.toolCalls.map(({ callId }) => callId) : [],
      ),
    );
    return {
      after,
      upTo: end?.upTo ?? null,
      goesOn: end?.goesOn ?? false,
      turns: found.filter((turn) => turn.items.length > 0),
      later: end === undefined ? [] : yield* items.cameOf(branchId, calls, end.upTo),
    };
  }, ask);

  const isWithin: History["Service"]["isWithin"] = Effect.fn("History.isWithin")(function* (branchId, after, size) {
    return fits(yield* aheadOf(branchId, after, size), size);
  }, ask);

  const turnsSince = Effect.fn("History.turnsSince")(function* (branchId: BranchId, after: number) {
    return { after, turns: yield* turnsBetween(branchId, after, Number.MAX_SAFE_INTEGER) };
  }, ask);

  const parting: History["Service"]["parting"] = Effect.fn("History.parting")(function* (id, one, other) {
    const steps = yield* ask(branches.steps(id));
    const uppers = (branchId: BranchId) =>
      steps
        .filter(({ from }) => from === branchId)
        .map(({ through, upper }) => [through, upper ?? Number.MAX_SAFE_INTEGER] as const);
    const known = new Map(uppers(one));
    return Math.max(0, ...uppers(other).map(([through, upper]) => Math.min(upper, known.get(through) ?? 0)));
  });

  const content: History["Service"]["content"] = Effect.fn("History.content")(function* (id, { position, path }) {
    const part = yield* ask(items.part(id, position, path));
    return part === undefined
      ? yield* new NotFound({ entity: "Content", id: `${position}${path}` })
      : { mediaType: part.mediaType, text: textOf(part.bytes) };
  });

  const collect = orDieAway(atomically(branches.collect));

  return History.of({
    branch,
    choose,
    beginningOf,
    versions,
    callAt,
    calledAt,
    spokenAt,
    outline,
    files,
    exchanges,
    begin,
    turnOff,
    emptyAfter,
    turnTrees,
    lastTurn,
    heardInLastTurn,
    endsForPerson,
    isForPerson,
    openTurn,
    record: recordInHistory,
    giveUp,
    note: noteInHistory,
    itemsAfter,
    itemsOf,
    itemsAt,
    headsAfter,
    headsAt,
    putAfter,
    itemsBefore,
    itemAt,
    itemsAround,
    at,
    turns: turnsInHistory,
    window,
    turnsSince,
    isWithin,
    parting,
    content,
    collect,
  });
});

export const HistoryLive = Layer.effect(History, makeHistory()).pipe(
  Layer.provide(
    Layer.mergeAll(
      ThreadStoreLive,
      ThreadInboxLive,
      BranchStoreLive,
      ItemStoreLive,
      TurnStoreLive,
      SessionStoreLive,
      TellingStoreLive,
    ),
  ),
);
