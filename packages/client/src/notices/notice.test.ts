import { expect, it } from "vite-plus/test";

import { shownOf } from "./notice.ts";

const TOLD = {
  environments: ["computer away"],
  hosts: ["host not trusted"],
  gone: "harness gone",
  off: "provider off",
  failed: "failed",
  troubles: ["not sent"],
  turn: "waits for its turn",
  heldBack: "paused",
  held: "not got",
  untaken: "version not seen",
  offer: "keep it on",
  asked: "asked",
};

it("has what waits for the person next to where they write", () => {
  expect(shownOf({ ...TOLD, gone: undefined }, { state: "failed", isOurs: false })).toEqual([
    "computer away",
    "host not trusted",
    "provider off",
    "failed",
    "not sent",
    "waits for its turn",
    "paused",
    "not got",
    "version not seen",
    "keep it on",
    "asked",
  ]);
});

it("says nothing of what comes after a turn while that goes on", () => {
  expect(shownOf(TOLD, { state: "running", isOurs: false })).toEqual([
    "computer away",
    "host not trusted",
    "harness gone",
    "not sent",
    "waits for its turn",
    "paused",
    "keep it on",
    "asked",
  ]);
});

it("says once why the agent does not go on, and what a model answered besides", () => {
  const isFailedSaid = (isOurs: boolean) => shownOf(TOLD, { state: "failed", isOurs }).includes("failed");
  expect(isFailedSaid(true)).toBe(false);
  expect(isFailedSaid(false)).toBe(true);
  expect(shownOf({ ...TOLD, gone: undefined }, { state: "failed", isOurs: true })).toContain("failed");
});
