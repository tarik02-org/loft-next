import { Limits, TokenId } from "@loft/domain/Auth";
import { LevelId } from "@loft/domain/LevelId";
import { SettingsPlace } from "@loft/domain/SettingsPlace";
import { MessagePlace, ThreadId } from "@loft/domain/Thread";
import { Known } from "@loft/domain/Who";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

/** An access from outside, or somebody in a service, that has a hand in something. */
export const Party = Schema.Struct({
  id: TokenId,
  name: Schema.String,
  /**
   * Set for somebody who wrote in a service, and has no access here: `id` is made of who they are. Their limits are what
   * is said here, as there is nothing else to look them up in. Those of an access are looked up when they are asked for,
   * so that they count for what waits too once a person has changed them.
   */
  person: Schema.optionalKey(
    Schema.Struct({
      who: Known,
      limits: Limits,
      /** Where the person has said those. Older marks have none. */
      limitsAt: Schema.optionalKey(SettingsPlace),
      /** Tools, by their sets, that the person is asked about for them, though their level may never allow those. */
      asks: Schema.optionalKey(Schema.Array(Schema.String)),
    }),
  ),
  /**
   * Set for a place in a service that a thread goes on in, which nobody is limited by. It is here as it goes where a mark
   * goes: with a message into its turn, and with all that comes of that, so that an agent may answer there later too.
   */
  place: Schema.optionalKey(Schema.Struct({ threadId: ThreadId, ...MessagePlace.fields })),
  /** Set for no party at all, but for the level of a thread whose agent began this: nothing of it goes further. */
  level: Schema.optionalKey(LevelId),
  /** Beside a level: which thread has it. Older marks do not say it. */
  threadId: Schema.optionalKey(ThreadId),
  /** Beside a level: when that came to where it is, in milliseconds since the epoch. */
  at: Schema.optionalKey(Schema.Finite),
  /** Set for no party either: others have reported what this comes of. It limits nothing by itself: `countingIn`. */
  isReport: Schema.optionalKey(Schema.Literal(true)),
  /**
   * Set where the person has taken the limit of somebody off a turn. It goes along with what goes on from there by itself.
   * A new message of theirs is without it.
   */
  isLifted: Schema.optionalKey(Schema.Literal(true)),
});
export type Party = typeof Party.Type;

/**
 * Whose word from outside stands behind a turn, a message or what comes of one: `docs/internals/access.md`. It goes
 * along with all that is begun under it, and only a message of the person ends it, so it is kept and never worked out
 * from what is there now. None is `null`.
 */
export const Mark = Schema.Array(Party);
export type Mark = typeof Mark.Type;

/** As it is in a column. One that cannot be read is a defect: it must never turn into none. */
export const MarkColumn = Schema.NullOr(Mark);

const encodeMark = Schema.encodeEffect(Schema.fromJsonString(Mark));
export const jsonOfMark = (mark: Mark | null): Effect.Effect<string | null> =>
  mark === null ? Effect.succeed(null) : Effect.orDie(encodeMark(mark));

const orNone = (mark: Mark): Mark | null => (mark.length === 0 ? null : mark);

/** A place of a thread, as it is in a mark. */
export const placeParty = (threadId: ThreadId, { plugin, key, name }: MessagePlace): Party => ({
  id: TokenId.make(`place:${threadId}:${plugin}:${key}`),
  name,
  place: { threadId, plugin, key, name },
});
/** The levels that go along with what the agent of a thread begins, where it is not the same there. */
export const levelParties = (
  from: ReadonlyArray<LevelId>,
  there: LevelId,
  { threadId, at }: { readonly threadId: ThreadId; readonly at: number },
): Mark | null =>
  orNone(
    Arr.dedupe(from)
      .filter((level) => level !== there && level !== "full")
      .map((level) => ({ id: TokenId.make(`level:${level}:${threadId}`), name: level, level, threadId, at })),
  );
/** What others have reported has this. */
export const REPORTED: Mark = [{ id: TokenId.make("report"), name: "Report", isReport: true }];
/** Whether it is of somebody else than the person and their agents. */
const isOther = ({ place, level }: Party): boolean => place === undefined && level === undefined;
/** Whether the word of others stands behind it, though their limit was taken off, or a report of theirs. */
export const isOfOthers = (mark: Mark | null): boolean => mark?.some(isOther) === true;
/** All that limits it. */
export const withoutPlaces = (mark: Mark | null): Mark | null =>
  mark === null || mark.every(({ place }) => place === undefined)
    ? mark
    : orNone(mark.filter(({ place }) => place === undefined));
/** Those outside who have a hand in it, whose word it is that counts; `null` if it is of the person alone. */
export const outsidersIn = (mark: Mark | null): Mark | null =>
  orNone((mark ?? []).filter((party) => isOther(party) && party.isReport !== true));
/** The places of a thread among them, which it is from. */
export const placesIn = (threadId: ThreadId, mark: Mark | null): ReadonlyArray<Party> =>
  (mark ?? []).filter(({ place }) => place?.threadId === threadId);

/** Those of them who limit it. */
export const limitingIn = (mark: Mark | null): Mark | null =>
  outsidersIn((mark ?? []).filter(({ isLifted }) => isLifted !== true));
/** With the limits of all of them again. */
export const restored = (mark: Mark | null): Mark | null =>
  mark?.map(({ isLifted: _isLifted, ...party }) => party) ?? null;
/** With the limit of one of them taken off, or put back. */
export const withLimitOf = (mark: Mark | null, id: TokenId, isLifted: boolean): Mark | null =>
  mark?.map((party) =>
    party.id !== id ? party : isLifted ? { ...party, isLifted } : (restored([party])?.[0] ?? party),
  ) ?? null;

/** The levels of other threads in it, but for those that were taken off. */
export const levelsIn = (mark: Mark | null): ReadonlyArray<Party & { readonly level: LevelId }> =>
  (mark ?? []).flatMap(({ level, ...party }) =>
    level === undefined || party.isLifted === true ? [] : [{ ...party, level }],
  );
export const withoutLevels = (mark: Mark | null): Mark | null =>
  mark === null ? null : orNone(mark.filter(({ level }) => level === undefined));
/**
 * That of it which counts in a thread whose level the person has chosen by hand, and when: their later word stands in the
 * place of the levels of other threads. Not where others have a hand in it, who would get further by an agent.
 */
export const countingIn = (mark: Mark | null, chosenAt: number | undefined): Mark | null =>
  mark === null || chosenAt === undefined || isOfOthers(mark)
    ? mark
    : orNone(mark.filter(({ level, at = 0 }) => level === undefined || at >= chosenAt));
/** The same of what comes back to its agent, such as an answer: nobody could be asked first whether it may lower that. */
export const answeredIn = (mark: Mark | null): Mark | null => (isOfOthers(mark) ? mark : withoutLevels(mark));
/** As it comes to another thread now. */
export const comingAt = (mark: Mark | null, at: number): Mark | null =>
  mark?.map((party) => (party.level === undefined ? party : { ...party, at })) ?? null;

const accessesOf = (mark: Mark | null) => new Set((outsidersIn(mark) ?? []).map(({ id }) => id));
/** Whether it is the same accesses that stand behind both, wherever they wrote; of none it is so too. */
export const isOfSame = (one: Mark | null, other: Mark | null): boolean =>
  Equal.equals(accessesOf(one), accessesOf(other));

/** That of what several have a hand in: of each. */
export const joined = (marks: Iterable<Mark | null>): Mark | null => {
  const every = Arr.dedupe([...marks].flatMap((mark) => mark ?? []));
  const isOlder = (party: Party) =>
    party.level !== undefined &&
    every.some(({ id, at = 0, isLifted }) => id === party.id && isLifted === party.isLifted && at > (party.at ?? 0));
  // One that writes again and again is in it once.
  const all = every.filter((party) => !isOlder(party));
  // Who has written anew limits it, though their limit was taken off before.
  const limiting = new Set(all.filter(({ isLifted }) => isLifted !== true).map(({ id }) => id));
  return orNone(all.filter(({ id, isLifted }) => isLifted !== true || !limiting.has(id)));
};

/**
 * What comes to a turn, or begins one after it: whoever's limit was taken off there stays without it as long as nobody
 * writes anew. It may have been on its way since before.
 */
export const goingOnFrom = (turn: Mark | null, coming: Mark | null): Mark | null => {
  const lifted = new Set((turn ?? []).filter(({ isLifted }) => isLifted === true).map(({ id }) => id));
  return coming?.map((party) => (lifted.has(party.id) ? { ...party, isLifted: true as const } : party)) ?? null;
};

/** Something that comes to an agent, with whose word stands behind it. */
export interface Said {
  readonly ceiling: Mark | null;
  readonly isNewWord: boolean;
}
/** That of it as it comes to a turn with this mark. */
export const saidTo = (turn: Mark | null, { ceiling, isNewWord }: Said): Mark | null =>
  isNewWord ? ceiling : goingOnFrom(turn, ceiling);

/**
 * That of a turn into which something comes as it goes on. All limit it who have a hand in that. But where it is from
 * counts only if it is of the same people: else what comes of the person's own work, such as the end of a command, would
 * let a turn of somebody else write to where the person was.
 */
export const withComing = (turn: Mark | null, coming: Mark | null): Mark | null =>
  joined([turn, isOfSame(turn, coming) ? coming : withoutPlaces(coming)]);

/** A waiting message may steer only if it brings no new limit, including one the person had lifted. */
export const canJoin = (turn: Mark | null, coming: Mark | null, chosenAt: number | undefined): boolean => {
  if (coming === null || !isOfSame(turn, coming)) {
    return coming === null;
  }

  const held = countingIn(turn, chosenAt) ?? [];
  const together = countingIn(joined([turn, coming]), chosenAt) ?? [];
  return together.every(
    ({ place, id, level, isLifted, person }) =>
      place !== undefined ||
      held.some((p) => p.id === id && p.level === level && p.isLifted === isLifted && Equal.equals(p.person, person)),
  );
};
