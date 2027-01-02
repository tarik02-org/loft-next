import { TokenId } from "@loft/domain/Auth";
import { PluginId } from "@loft/domain/Plugin";
import { ThreadId } from "@loft/domain/Thread";
import { expect, it } from "vite-plus/test";

import {
  answeredIn,
  canJoin,
  countingIn,
  goingOnFrom,
  isOfSame,
  joined,
  levelParties,
  limitingIn,
  placeParty,
  placesIn,
  REPORTED,
  restored,
  withComing,
  withLimitOf,
  withoutPlaces,
} from "./Mark.ts";
import type { Party } from "./Mark.ts";

const thread = ThreadId.make("00000000-0000-4000-8000-000000000001");
const at = (key: string) => placeParty(thread, { plugin: PluginId.make("chat"), key, name: `#${key}` });
const anna: Party = { id: TokenId.make("person:anna"), name: "Anna" };
const [harbour, pier] = [at("harbour"), at("pier")];
const placesOf = (mark: ReadonlyArray<Party> | null) => placesIn(thread, mark).map(({ place }) => place?.key);

it("lets nobody have a hand in something for a place alone", () => {
  expect(withoutPlaces([harbour])).toBeNull();
  expect(withoutPlaces([anna, harbour])).toEqual([anna]);
  expect(isOfSame([harbour], null)).toBe(true);
  expect(isOfSame([anna, harbour], [anna, pier])).toBe(true);
  expect(isOfSame([anna], [harbour])).toBe(false);
});

it("has a turn be from the places of its own people alone", () => {
  expect(placesOf(withComing([harbour], [pier]))).toEqual(["harbour", "pier"]);
  expect(placesOf(withComing([anna, harbour], [anna, pier]))).toEqual(["harbour", "pier"]);
  // What the person's command came to, in a turn of Anna; and the other way round, which Anna limits then.
  expect(withComing([anna, harbour], [pier])).toEqual([anna, harbour]);
  expect(withComing([pier], [anna, harbour])).toEqual([pier, anna]);
});

it("has nobody limit it whose limit was taken off, until something new of theirs comes", () => {
  const ben: Party = { id: TokenId.make("person:ben"), name: "Ben" };
  const lifted = withLimitOf([anna, ben, harbour], anna.id, true);
  expect(limitingIn(lifted)).toEqual([ben]);
  expect(limitingIn(withLimitOf(lifted, ben.id, true))).toBeNull();
  expect(withLimitOf(lifted, anna.id, false)).toEqual([anna, ben, harbour]);
  expect(restored(lifted)).toEqual([anna, ben, harbour]);
  // What was on its way since before goes on with it.
  expect(limitingIn(joined([lifted, goingOnFrom(lifted, [anna])]))).toEqual([ben]);
  expect(limitingIn(joined([lifted, [anna]]))).toEqual([ben, anna]);
  expect(isOfSame(lifted, [anna, ben])).toBe(true);
});

const sentAt = (time: number) => levelParties(["work"], "full", { threadId: thread, at: time }) ?? [];

it("keeps new limits out of a turn, including those brought back by a new word", () => {
  const lifted = withLimitOf([anna], anna.id, true);
  expect(canJoin(null, [anna], undefined)).toBe(false);
  expect(canJoin(lifted, [anna], undefined)).toBe(false);
  expect(canJoin([anna], [anna, ...sentAt(5)], 6)).toBe(false);
  expect(canJoin(sentAt(5), REPORTED, 6)).toBe(false);
  expect(canJoin(sentAt(5), sentAt(7), 6)).toBe(false);
  expect(canJoin(sentAt(5), sentAt(7), undefined)).toBe(true);
  expect(canJoin(null, sentAt(5), 6)).toBe(true);
  expect(canJoin(null, answeredIn(sentAt(7)), 6)).toBe(true);
});

it("counts the levels of other threads until the person chooses one by hand, and those that come later", () => {
  expect(countingIn([...sentAt(5), harbour], undefined)).toEqual([...sentAt(5), harbour]);
  expect(countingIn([...sentAt(5), harbour], 6)).toEqual([harbour]);
  expect(countingIn(sentAt(6), 6)).toEqual(sentAt(6));
  expect(countingIn(sentAt(7), 6)).toEqual(sentAt(7));
  // Written down before anybody knew when.
  const [{ at: _at, ...old } = anna] = sentAt(5);
  expect(countingIn([old], 6)).toBeNull();
  expect(answeredIn(sentAt(7))).toBeNull();
});

it("counts them all the same where others have a hand in it, or have reported it", () => {
  for (const others of [[anna], [{ ...anna, isLifted: true as const }], REPORTED]) {
    expect(countingIn([...sentAt(5), ...others], 6)).toEqual([...sentAt(5), ...others]);
    expect(answeredIn([...sentAt(5), ...others])).toEqual([...sentAt(5), ...others]);
  }
  expect(limitingIn(REPORTED)).toBeNull();
  expect(isOfSame(REPORTED, null)).toBe(true);
});

it("has a thread that writes again and again in it once, as of the last time", () => {
  expect(joined([sentAt(5), sentAt(7), sentAt(6)])).toEqual(sentAt(7));
});
