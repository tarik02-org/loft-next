import { expect, it } from "@effect/vitest";

import { CallId } from "./CallId.ts";
import { endsQuietly, hasNothingForPerson, isNothingToTell, NOTHING, withoutNothing } from "./quietEnd.ts";
import type { AssistantItem, ItemContent, OutcomeItem } from "./Thread.ts";

const says = (text: string): AssistantItem => ({ _tag: "Assistant", text, thinking: "", toolCalls: [], error: null });
const kept = (text: string) => withoutNothing(says(text));

it.each([NOTHING, "<nothing/>", "`<nothing />`", "**<nothing />**.\n", "<Nothing>", "<nothing></nothing>"])(
  "takes %j for a quiet end, and leaves nothing of it",
  (text) => {
    expect(kept(text).text).toBe("");
    expect(isNothingToTell(kept(text))).toBe(true);
  },
);

it.each(["", "Nothing to tell", "I answer `<nothing />` where nobody has to know.", "```xml\n<nothing />\n```"])(
  "leaves %j as it is",
  (text) => {
    expect(kept(text)).toEqual(says(text));
    expect(isNothingToTell(kept(text))).toBe(false);
  },
);

it("tells the person what stands before it, without it", () => {
  const answer = kept("The checks failed.\n\n<nothing />");
  expect([answer.text, isNothingToTell(answer)]).toEqual(["The checks failed.", false]);
});

/** What there is to see of it after each of its letters. */
const seen = (whole: string) =>
  Array.from({ length: whole.length }, (_, end) => withoutNothing(says(whole.slice(0, end + 1)), false).text);
it("shows nothing of it while it is written, in whatever pieces it comes", () => {
  expect(new Set(seen("`<nothing />`"))).toEqual(new Set([""]));
  const before = "The checks failed.";
  expect(
    seen(`${before}\n<nothing />`)
      .slice(before.length)
      .every((text) => text.trim() === before),
  ).toBe(true);
  // What it is not is seen as soon as that is sure.
  expect(seen("<note>").slice(-3)).toEqual(["", "<note", "<note>"]);
});

const calling = (name: string) => ({
  ...kept(NOTHING),
  toolCalls: [{ callId: CallId.make("a"), name, arguments: {} }],
});
it("takes it also from an agent that finishes with it, and not beside another call", () => {
  expect([isNothingToTell(calling("status")), isNothingToTell(calling("bash"))]).toEqual([true, false]);
});

const outcome = (state: OutcomeItem["state"]): ItemContent => ({
  _tag: "Outcome",
  callId: CallId.make("a"),
  call: "call-1",
  name: "bash",
  state,
  text: "",
});
const isQuietAfter = (...before: ReadonlyArray<ItemContent>) => endsQuietly([...before, kept(NOTHING)]);
it("takes a turn for quiet that only a silent command began, and none that began with the end of a call", () => {
  expect([
    isQuietAfter(outcome("silent")),
    isQuietAfter(outcome("done")),
    isQuietAfter(outcome("silent"), { _tag: "User", text: "and?" }),
    endsQuietly([outcome("silent"), says("It waits for a password")]),
  ]).toEqual([true, false, false, false]);
});

const toAgent = '<reply to="agent:3f2a9c1e">At six.</reply>';
it("has nothing for a person where all of it is for another agent", () => {
  expect(
    [toAgent, `Tell me if you mind.\n\n${toAgent}`, '<reply to="harbour">At six.</reply>'].map((text) =>
      hasNothingForPerson([says(text)]),
    ),
  ).toEqual([true, false, false]);
  expect(hasNothingForPerson([{ ...says(toAgent), error: "The model is away" }])).toBe(false);
  expect(hasNothingForPerson([{ ...says(toAgent), stopped: true }])).toBe(false);
  // Another agent asked once that was said.
  expect(hasNothingForPerson([says("Please look at the lamp."), says(toAgent)])).toBe(false);
  expect(hasNothingForPerson([{ ...says("I look."), toolCalls: calling("bash").toolCalls }, says(toAgent)])).toBe(true);
});
