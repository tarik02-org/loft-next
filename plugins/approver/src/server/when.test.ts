import * as DateTime from "effect/DateTime";
import { expect, it } from "vite-plus/test";

import { timeNow, whenOf } from "./when.ts";

it("says when something was, by the day that it is where the person is", () => {
  const at = (time: string) => DateTime.toEpochMillis(DateTime.makeUnsafe(time));
  const now = DateTime.makeZonedUnsafe("2027-01-02T22:10:00Z", { timeZone: "Europe/Kyiv" });
  // It is Sunday there already.
  expect(timeNow(now)).toBe("Sunday 2027-01-03 00:10, Europe/Kyiv");
  expect(
    [
      "2027-01-02T22:09:50Z",
      "2027-01-02T22:05:00Z",
      "2027-01-02T21:55:00Z",
      "2027-01-01T20:00:00Z",
      "2026-12-19T10:00:00Z",
    ].map((time) => whenOf(at(time), now)),
  ).toEqual([
    "today, Sunday 2027-01-03 00:09, just now",
    "today, Sunday 2027-01-03 00:05, 5 minutes ago",
    "yesterday, Saturday 2027-01-02 23:55, 15 minutes ago",
    "Friday 2027-01-01 22:00, 26 hours ago",
    "Saturday 2026-12-19 12:00, 14 days ago",
  ]);
});
