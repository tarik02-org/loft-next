import { ModelId } from "@loft/domain/Model";
import { expect, it } from "vite-plus/test";

import { readKept, readSaid } from "./said.ts";
import { makeTranslation } from "./translation.ts";

const RESETS = 1_800_000_000;

/** How a run ends in which the program says these. */
const endAfter = (...messages: ReadonlyArray<Readonly<Record<string, unknown>>>) => {
  const translate = makeTranslation({
    messageOf: () => undefined,
    model: () => ({ id: ModelId.make("claude"), price: null }),
  });
  for (const message of messages) {
    const said = readSaid(message);
    if (said._tag === "Known" && said.message.type !== "result") {
      translate.said(said.message);
    }
  }
  return translate.end({ subtype: "success", is_error: true }, false).ended();
};
const refused = (error: string) => ({
  type: "assistant",
  uuid: "1",
  message: { id: "m", content: [{ type: "text", text: "API Error: No more for now" }] },
  error,
});
const told = (status: string) => ({
  type: "rate_limit_event",
  rate_limit_info: { status, resetsAt: RESETS, rateLimitType: "five_hour" },
});
const limit = { resetsAt: RESETS * 1000 };

it("says until when a limit lasts, if the provider did", () => {
  expect(endAfter(told("rejected"), refused("rate_limit"))).toMatchObject({
    state: "failed",
    failureKind: "rate_limit",
    limit,
  });
  expect(
    endAfter({
      type: "system",
      subtype: "api_retry",
      attempt: 1,
      error_status: 429,
      error: "rate_limit",
      usage_limit: { resets_at: RESETS },
    }),
  ).toMatchObject({ state: "failed", failureKind: "rate_limit", limit });
});

it("does not take a warning, or a limit that is not what went wrong, for one that is reached", () => {
  expect(endAfter(told("allowed_warning"), refused("rate_limit"))).not.toHaveProperty("limit");
  expect(endAfter(told("rejected"), told("allowed"), refused("rate_limit"))).not.toHaveProperty("limit");
  expect(endAfter(told("rejected"), refused("server_error"))).not.toHaveProperty("limit");
  expect(endAfter(refused("rate_limit"))).not.toHaveProperty("limit");
});

it("tells an answer that was kept without what it took", () => {
  const translate = makeTranslation({
    messageOf: () => undefined,
    model: () => ({ id: ModelId.make("claude"), price: null }),
  });
  const read = readKept({
    type: "assistant",
    uuid: "1",
    message: { id: "m", content: [{ type: "text", text: "All is well." }], stop_reason: "end_turn" },
  });
  expect(translate.kept(read._tag === "Known" ? [read.message] : [])).toMatchObject({
    told: [{ _tag: "Item", nativeId: "1", content: { _tag: "Assistant", text: "All is well." } }],
    isDone: true,
  });
});

it("takes no answer from a line that only says that there was none", () => {
  const translate = makeTranslation({
    messageOf: () => undefined,
    model: () => ({ id: ModelId.make("claude"), price: null }),
  });
  const line = (model: string) => {
    const read = readKept({
      type: "assistant",
      uuid: model,
      message: {
        id: model,
        model,
        content: [{ type: "text", text: "No response requested." }],
        stop_reason: "stop_sequence",
      },
    });
    return translate.kept(read._tag === "Known" ? [read.message] : []);
  };
  expect(line("<synthetic>")).toEqual({ told: [], isDone: false });
  expect(line("claude")).toMatchObject({ told: [{ _tag: "Item" }], isDone: true });
});

it("says from where on all is as it was beside a summary", () => {
  const translate = makeTranslation({
    messageOf: (uuid) => (uuid === "asked" ? "message" : undefined),
    model: () => ({ id: ModelId.make("claude"), price: null }),
  });
  const say = (message: Readonly<Record<string, unknown>>) => {
    const said = readSaid(message);
    return said._tag === "Known" && said.message.type !== "result" ? translate.said(said.message).events : [];
  };
  const answer = (uuid: string, content: Readonly<Record<string, unknown>>) =>
    say({ type: "assistant", uuid, message: { id: "answer", content: [content] } });
  const boundary = (uuids: ReadonlyArray<string>) =>
    say({ type: "system", subtype: "compact_boundary", compact_metadata: { preserved_messages: { uuids } } });
  const summary = (uuid: string) =>
    say({ type: "user", uuid, message: { content: "Of old.\nSummary:\nPlums." } }).map((event) =>
      event._tag === "Compacted" ? event.keepsFrom : event._tag,
    );
  // The lines of an answer are one thing to Loft, by the name of the last one.
  answer("thought", { type: "thinking", thinking: "Hm." });
  answer("words", { type: "text", text: "Yes." });
  translate.end({ subtype: "success", is_error: false }, false);
  say({ type: "user", uuid: "asked", message: { content: "And now?" } });
  boundary(["thought", "words", "asked"]);
  expect(summary("one")).toEqual(["words"]);
  boundary([]);
  expect(summary("other")).toEqual([undefined]);
});

/** What one request costs that puts a million tokens into the cache, and until when they are kept. */
const costOf = (written: Readonly<Record<string, number>>) => {
  const translate = makeTranslation({
    messageOf: () => undefined,
    now: () => 0,
    model: () => ({
      id: ModelId.make("claude"),
      price: { input: 4, output: 0, cacheRead: 0, cacheWrite: 5, tiers: [] },
    }),
  });
  const events = [
    {
      type: "message_start",
      message: { usage: { input_tokens: 0, cache_creation_input_tokens: 1_000_000, cache_creation: written } },
    },
    { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 0 } },
    { type: "message_stop" },
  ];
  const works = events.flatMap((event) => {
    const said = readSaid({ type: "stream_event", event, parent_tool_use_id: null, uuid: "1", session_id: "s" });
    return said._tag === "Known" && said.message.type !== "result" ? [translate.said(said.message).work] : [];
  });
  const call = works.find((work) => work?._tag === "ModelCall");
  return call?._tag === "ModelCall" ? [call.used?.cost, call.keptUntil] : undefined;
};

it("counts what is kept for an hour at twice the price, and says how long that is", () => {
  const MINUTE = 60_000;
  expect(costOf({ ephemeral_5m_input_tokens: 1_000_000 })).toEqual([5, 5 * MINUTE]);
  expect(costOf({ ephemeral_1h_input_tokens: 1_000_000 })).toEqual([8, 60 * MINUTE]);
  expect(costOf({ ephemeral_5m_input_tokens: 500_000, ephemeral_1h_input_tokens: 500_000 })).toEqual([
    6.5,
    60 * MINUTE,
  ]);
});

it.each([
  ["authentication_failed", "auth"],
  ["billing_error", "quota"],
  ["overloaded", "overloaded"],
  ["server_error", "transient"],
])("tells Loft when another provider may answer: %s", (kind, failureKind) => {
  expect(endAfter(refused(kind))).toMatchObject({ failureKind, isUnable: true });
});
