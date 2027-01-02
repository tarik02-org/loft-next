import { EngineId } from "@loft/domain/Engine";
import { ModelId } from "@loft/domain/Model";
import type { Chosen } from "@loft/domain/Profile";
import type { Settings } from "@loft/domain/Settings";
import { onlyIn } from "@loft/domain/Zones";
import { ZoneId } from "@loft/domain/Zone";
import { ThreadId } from "@loft/domain/Thread";
import type * as Thread from "@loft/domain/Thread";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import { renderRestart } from "../src/history/render/restart.ts";
import { profileOf } from "./support/contracts/profileStore.ts";
import { engineNamed, makeModelsHere, providing, THREAD } from "./support/kits/modelsHere.ts";

const ROWING = EngineId.make("rowing");
const made = "anthropic/claude-opus-5-6";
const [FIRST, SECOND, THIRD, OTHER] = ["one", "two", "three"]
  .map((name) => `${name}/claude-opus-5-6`)
  .concat("four/gpt-6-sol")
  .map((id) => ModelId.make(id)) as [ModelId, ModelId, ModelId, ModelId];
const MINUTE = 60_000;
const NAMED: Settings = { engines: { Claude: { engine: ROWING, providers: ["one", "two"] } } };

/** An answer that did not come, as the provider cannot now, for so long if it says so. */
const unable = (limit?: number): Thread.AssistantItem => ({
  _tag: "Assistant",
  text: "",
  thinking: "",
  toolCalls: [],
  error: "No more for now",
  isUnable: true,
  ...(limit === undefined ? {} : { limit: { resetsAt: limit } }),
});

/** Three providers of the same model, of which the first two are named for it, and one of another model. */
const begun = Effect.gen(function* () {
  const here = yield* makeModelsHere;
  here.offers.providers = [
    providing("one", { "claude-opus-5-6": { made } }),
    providing("two", { "claude-opus-5-6": { made } }),
    providing("three", { "claude-opus-5-6": { made } }),
    providing("four", { "gpt-6-sol": {} }),
  ];
  yield* here.engines.register(engineNamed("rowing", ["anthropic-messages"]));
  here.says.settings = NAMED;
  const give = Effect.fnUntraced(function* (chosen: Chosen) {
    here.thread.choice = yield* here.profiles.choose(chosen, { settings: yield* here.settings, effort: null });
    here.thread.insteadOf = null;
  });
  yield* give(FIRST);
  const { fallBack, goBack } = here.fallingBack;
  return {
    ...here,
    give,
    /** Its last run failed so, and whether something else goes on. */
    failed: (last: Thread.ItemContent, isAtWork = false, retried = false, trace: ReadonlyArray<string> = []) => {
      here.thread.last = last;
      here.thread.pending = null;
      return Effect.gen(function* () {
        const { model } = here.thread.choice;
        const reservation = yield* here.health.reserve(model, THREAD);
        const result = yield* fallBack(THREAD, () => (isAtWork ? "working" : "ready"), {
          model,
          reservation,
          trace,
          waits: 0,
          retried,
        });
        return result === "gone" ? result : typeof result !== "string" && result._tag === "Next";
      });
    },
    goBack: goBack(THREAD),
  };
});

it.effect("skips a private profile both in a pool and among the backups", () =>
  Effect.gen(function* () {
    const { failed, give, profiles, says, threadNow } = yield* begun;
    const privateOne = yield* profiles.create(profileOf({ model: SECOND, zones: onlyIn(ZoneId.make("work")) }));
    const pool = yield* profiles.create(profileOf({ model: FIRST, targets: [{ profile: privateOne.id }] }));
    const backup = yield* profiles.create(profileOf({ model: THIRD }));
    says.settings = { failover: { profiles: [privateOne.id, backup.id] } };
    yield* give({ profile: pool.id });
    expect(yield* failed(unable())).toBe(true);
    expect((yield* threadNow).model).toBe(THIRD);
    yield* give({ profile: pool.id });
    expect((yield* threadNow).model).toBe(FIRST);
  }),
);

it.effect("goes on with the next provider that is named, and back once the limit is over", () =>
  Effect.gen(function* () {
    const { failed, goBack, thread, threadNow } = yield* begun;
    const until = 180 * MINUTE;
    expect(yield* failed(unable(until))).toBe(true);
    // Clocks differ, so it is not asked at once.
    expect(yield* threadNow).toMatchObject({
      model: SECOND,
      engine: ROWING,
      insteadOf: { model: FIRST, why: "No more for now", until: until + MINUTE },
    });
    expect(thread.sent).toEqual([{ _tag: "Restart", calls: [], said: [], insteadOf: FIRST }]);
    yield* TestClock.setTime(until);
    yield* goBack;
    expect((yield* threadNow).model).toBe(SECOND);
    yield* TestClock.setTime(until + MINUTE);
    thread.lastTurn = "running";
    yield* goBack;
    expect((yield* threadNow).model).toBe(SECOND);
    thread.lastTurn = "done";
    yield* goBack;
    expect(yield* threadNow).toMatchObject({ model: FIRST });
    expect((yield* threadNow).insteadOf).toBeUndefined();
  }),
);

it.effect("tries again after a while where nobody says for how long it cannot", () =>
  Effect.gen(function* () {
    const { failed, threadNow } = yield* begun;
    yield* failed({ _tag: "Failure", text: "It is away", isUnable: true });
    expect((yield* threadNow).insteadOf).toMatchObject({ why: "It is away", until: 5 * MINUTE });
  }),
);

it.effect("goes through all that are named once, and knows which one it was given", () =>
  Effect.gen(function* () {
    const { failed, says, threadNow } = yield* begun;
    says.settings = { engines: { Claude: { engine: ROWING, providers: ["one", "two", "three"] } } };
    expect(yield* failed(unable(60 * MINUTE))).toBe(true);
    expect(yield* failed(unable(999 * MINUTE))).toBe(true);
    // The first one counts, and not what was only in its place.
    expect(yield* threadNow).toMatchObject({ model: THIRD, insteadOf: { model: FIRST, until: 61 * MINUTE } });
    expect(yield* failed(unable())).toBe(false);
    expect((yield* threadNow).model).toBe(THIRD);
  }),
);

it.effect("stays where it is if the request was wrong, if it works again, or if there is no other", () =>
  Effect.gen(function* () {
    const { failed, give, thread, threadNow } = yield* begun;
    const { isUnable: _, ...wrong } = unable();
    expect(yield* failed(wrong)).toBe(false);
    expect(yield* failed({ _tag: "User", text: "hello" })).toBe(false);
    expect(yield* failed(unable(), true)).toBe("gone");
    yield* give(OTHER);
    expect(yield* failed(unable())).toBe(false);
    expect(yield* threadNow).toMatchObject({ model: OTHER });
    expect(thread.sent).toEqual([]);
  }),
);

it.effect("goes back to what it had of a profile that was deleted meanwhile, and not to what may not be used", () =>
  Effect.gen(function* () {
    const { give, goBack, profiles, says, thread, threadNow } = yield* begun;
    const { id } = yield* profiles.create(profileOf({ name: "Mine", model: FIRST }));
    yield* give({ profile: id });
    const insteadOf = { choice: thread.choice, why: "No more for now", until: 15 * MINUTE };
    yield* give(OTHER);
    thread.insteadOf = insteadOf;
    yield* profiles.remove(id);
    yield* TestClock.adjust("15 minutes");
    says.settings = { providers: { one: false } };
    yield* goBack;
    expect((yield* threadNow).model).toBe(OTHER);
    says.settings = {};
    yield* goBack;
    expect(yield* threadNow).toMatchObject({ model: FIRST, profile: { id: null, name: "Mine" } });
  }),
);

it.effect("skips a cooling backup and a forbidden profile without spending switches on them", () =>
  Effect.gen(function* () {
    const { failed, profiles, health, says, threadNow } = yield* begun;
    const cooling = yield* profiles.create(profileOf({ model: SECOND }));
    const forbidden = yield* profiles.create(profileOf({ model: THIRD }));
    const backup = yield* profiles.create(profileOf({ model: OTHER }));
    says.settings = {
      providers: { three: false },
      failover: { profiles: [cooling.id, forbidden.id, backup.id], maxFailoversPerTurn: 1 },
    };
    const reservation = yield* health.reserve(SECOND, THREAD);
    if (reservation._tag === "Reserved") {
      yield* reservation.failed("quota");
    }
    expect(yield* failed(unable())).toBe(true);
    expect(yield* threadNow).toMatchObject({ model: OTHER, profile: { id: backup.id } });
  }),
);

it.effect("has the agent go on where its server ended, unless a person has stopped it", () =>
  Effect.gen(function* () {
    const { failed, thread } = yield* begun;
    const ended = { _tag: "Failure", text: "The server stopped while the model answered." } as const;
    expect(yield* failed(ended)).toBe(false);
    expect(yield* failed({ ...ended, goesOn: true })).toBe(true);
    expect(thread.sent).toEqual([{ _tag: "Restart", calls: [], said: [] }]);
    expect(thread.notes).toEqual([]);
  }),
);

it.effect("asks once more where the model went round in its thoughts, and blames no provider for it", () =>
  Effect.gen(function* () {
    const { failed, health, thread, threadNow } = yield* begun;
    const { isUnable: _, ...item } = unable();
    const wentRound = { ...item, thinking: "Wait.", wentRound: true, retriesHandled: true } as const;
    yield* failed(wentRound);
    const asked = { _tag: "Restart", calls: [], said: [], after: "transient", wentRound: true } as const;
    expect(thread.sent).toEqual([asked]);
    expect(renderRestart(asked)).toContain("end your turn with a short sentence");

    expect(yield* failed(wentRound, false, true)).toBe(false);
    // A server that has taken over from the one that asked knows it from the thread alone.
    thread.before = asked;
    expect(yield* failed(wentRound)).toBe(false);
    expect(thread.sent).toHaveLength(1);
    expect(yield* health.blocked(FIRST)).toBeUndefined();
    expect((yield* threadNow).model).toBe(FIRST);

    // Its own error says more than that all were tried.
    expect(yield* failed(wentRound, false, true, ["another: quota"])).toBe(false);
    expect(thread.notes).toEqual([]);
  }),
);

it.effect("does not retry a transient failure before the provider allows it", () =>
  Effect.gen(function* () {
    const { failed, health, threadNow } = yield* begun;
    expect(yield* failed({ ...unable(), failureKind: "transient", retryAfter: MINUTE })).toBe(true);
    expect(yield* health.blocked(FIRST)).toMatchObject({ until: MINUTE });
    expect((yield* threadNow).model).toBe(SECOND);
  }),
);

it.effect("requires handoff permission even when another signed-in program uses the same engine", () =>
  Effect.gen(function* () {
    const { failed, profiles, offers, says } = yield* begun;
    offers.signedIn = [{ ...providing("signed", { opus: {} }), engine: ROWING }];
    const backup = yield* profiles.create(profileOf({ model: ModelId.make("signed/opus") }));
    says.settings = { failover: { profiles: [backup.id] } };
    expect(yield* failed(unable())).toBe(false);
  }),
);

it.effect.each(["Heavy", "Cheap"])("keeps %s on its own three models before the place list", (name) =>
  Effect.gen(function* () {
    const { failed, give, profiles, says, threadNow } = yield* begun;
    const last = yield* profiles.create(profileOf({ model: OTHER }));
    const [first, second, third] =
      name === "Heavy" ? ([FIRST, SECOND, THIRD] as const) : ([THIRD, FIRST, SECOND] as const);
    const middle = yield* profiles.create(profileOf({ model: second, maxSteps: 5 }));
    const pool = yield* profiles.create(profileOf({ name, model: first, targets: [{ profile: middle.id }, third] }));
    says.settings = { failover: { profiles: [last.id] } };
    yield* give({ profile: pool.id });

    for (const model of [second, third]) {
      expect(yield* failed(unable())).toBe(true);
      expect(yield* threadNow).toMatchObject({ model, profile: { id: pool.id } });
    }
    expect(yield* failed(unable())).toBe(true);
    expect(yield* threadNow).toMatchObject({ model: OTHER, profile: { id: last.id } });
  }),
);

it.effect("rotates only on starts, skips blocked targets and wraps within a balanced profile", () =>
  Effect.gen(function* () {
    const { profiles, settings, health, failed, thread } = yield* begun;
    const { id } = yield* profiles.create(profileOf({ model: FIRST, targets: [SECOND, THIRD], strategy: "balance" }));
    const plain = { settings: yield* settings, effort: null };
    const start = profiles.choose({ profile: id }, { ...plain, starting: true });
    const reservation = yield* health.reserve(SECOND, THREAD);
    if (reservation._tag === "Reserved") {
      yield* reservation.failed("quota");
    }
    expect((yield* start).model).toBe(FIRST);
    yield* profiles.choose({ profile: id }, plain);
    thread.choice = yield* start;
    expect(thread.choice.model).toBe(THIRD);
    expect(yield* failed(unable())).toBe(true);
    expect(thread.choice).toMatchObject({ model: FIRST, profileId: id });
  }),
);

it.effect("uses the first eligible provider even with model defaults and respects a zero switch cap", () =>
  Effect.gen(function* () {
    const { profiles, settings, health, failed, thread, says } = yield* begun;
    const { id } = yield* profiles.create(profileOf({ model: FIRST, targets: [THIRD, SECOND] }));
    const reservation = yield* health.reserve(FIRST, THREAD);
    if (reservation._tag === "Reserved") {
      yield* reservation.failed("rate_limit");
    }
    const plain = { settings: yield* settings, effort: null };
    expect((yield* profiles.choose({ profile: id }, plain)).model).toBe(THIRD);
    thread.choice = yield* profiles.choose({ profile: id }, { ...plain, starting: true });
    expect(thread.choice.model).toBe(THIRD);

    says.settings = { failover: { maxFailoversPerTurn: 0 } };
    expect(yield* failed(unable())).toBe(false);
  }),
);

it.effect("needs permission to move within a pool to a signed-in program", () =>
  Effect.gen(function* () {
    const { failed, profiles, offers, says, give, thread } = yield* begun;
    offers.signedIn = [{ ...providing("signed", { opus: {} }), engine: ROWING }];
    const target = ModelId.make("signed/opus");
    const { id } = yield* profiles.create(profileOf({ model: FIRST, targets: [target] }));
    yield* give({ profile: id });
    expect(yield* failed(unable())).toBe(false);

    says.settings = { failover: { allowHarnessSwitch: true } };
    expect(yield* failed(unable())).toBe(true);
    expect(thread.choice).toMatchObject({ model: target, profileId: id });
    expect(thread.handed).toBe(true);
  }),
);

it.effect("starts across harnesses without handing an existing thread to another account", () =>
  Effect.gen(function* () {
    const { failed, profiles, settings, offers, thread } = yield* begun;
    offers.signedIn = [{ ...providing("signed", { opus: {} }), engine: ROWING }];
    const target = ModelId.make("signed/opus");
    const pool = profileOf({ model: FIRST, targets: [target] });
    const balanced = yield* profiles.create({ ...pool, strategy: "balance" });
    const fallback = yield* profiles.create({ ...pool, name: "Fallback" });
    const plain = { settings: yield* settings, effort: null, starting: true };
    const start = profiles.choose({ profile: balanced.id }, plain);

    thread.choice = yield* start;
    expect(thread.choice.model).toBe(FIRST);
    expect((yield* start).model).toBe(target);
    expect(yield* failed(unable())).toBe(false);
    expect((yield* profiles.choose({ profile: fallback.id }, plain)).model).toBe(target);
    expect(thread.handed).toBe(false);
  }),
);

it.effect("retries the original if a blocked attempt reached failover after its reset", () =>
  Effect.gen(function* () {
    const { health, fallingBack } = yield* begun;
    const first = yield* health.reserve(FIRST, THREAD);
    if (first._tag === "Reserved") {
      yield* first.failed("auth");
    }
    const reservation = yield* health.reserve(FIRST, THREAD);
    expect(reservation._tag).toBe("Blocked");
    yield* health.reset({ provider: "one", model: null });
    const next = yield* fallingBack.fallBack(THREAD, () => "ready", {
      model: FIRST,
      reservation,
      trace: [],
      waits: 0,
      retried: false,
    });
    expect(next).toEqual({ _tag: "Next", model: FIRST, trace: [], waits: 0 });
  }),
);

/** What it does by itself from a failure on, as a run goes through it. */
const waitingOne = Effect.gen(function* () {
  const here = yield* begun;
  const { fallBack, finishFailover } = here.fallingBack;
  return {
    ...here,
    /** Its model refuses, after it has waited so often. */
    refused: Effect.fnUntraced(function* (waits: number, last: Thread.ItemContent = unable()) {
      here.thread.last = last;
      const { model } = here.thread.choice;
      const reservation = yield* here.health.reserve(model, THREAD);
      return yield* fallBack(THREAD, () => "ready", { model, reservation, trace: [], waits, retried: false });
    }, Effect.scoped),
    finish: Effect.suspend(() => finishFailover(THREAD, here.thread.pending?.id ?? "none")),
  };
});

it.effect("waits for a limit without a backup until a minute after the reset, and then asks the same model", () =>
  Effect.gen(function* () {
    const { refused, finish, give, thread, threadNow } = yield* waitingOne;
    yield* give(OTHER);
    const days = 60 * 60 * MINUTE;
    expect(yield* refused(0, unable(days))).toMatchObject({
      _tag: "Waiting",
      pending: { phase: "waiting", until: days + MINUTE, waits: 1, model: OTHER, target: OTHER },
    });
    yield* TestClock.setTime(days);
    expect(yield* finish).toBe("pending");
    expect(thread.sent).toEqual([]);
    yield* TestClock.adjust("1 minute");
    expect(yield* finish).toMatchObject({ _tag: "Next", model: OTHER, waits: 1 });
    expect((yield* threadNow).pendingFailover).toBeUndefined();
  }),
);

it.effect("waits through a short pause with a backup at hand, and switches if that was in vain", () =>
  Effect.gen(function* () {
    const { refused, finish, says, threadNow } = yield* waitingOne;
    says.settings = { ...NAMED, failover: { waitMinutes: 10 } };
    // Nobody said for how long, so it's the first pause of five minutes.
    expect(yield* refused(0)).toMatchObject({ pending: { phase: "waiting", until: 5 * MINUTE, target: SECOND } });
    yield* TestClock.adjust("5 minutes");
    expect(yield* finish).toMatchObject({ _tag: "Next", model: FIRST, waits: 1 });
    expect(yield* refused(1)).toMatchObject({ _tag: "Next", model: SECOND, waits: 0 });
    expect((yield* threadNow).model).toBe(SECOND);
  }),
);

it.effect("has all that wait leave the first try to one of them", () =>
  Effect.gen(function* () {
    const { refused, finish, give, health } = yield* waitingOne;
    yield* give(OTHER);
    yield* refused(0);
    yield* TestClock.adjust("5 minutes");
    const probe = yield* health.reserve(OTHER, ThreadId.make("another"));
    expect(probe._tag).toBe("Reserved");
    expect(yield* finish).toBe("pending");
    yield* health.answered(ThreadId.make("another"));
    expect(yield* finish).toMatchObject({ _tag: "Next", model: OTHER });
  }),
);

it.effect("ends after ten waits in a row, and counts anew once its model has answered", () =>
  Effect.gen(function* () {
    const { refused, give, thread } = yield* waitingOne;
    yield* give(OTHER);
    thread.before = { ...unable(), error: null, text: "The tide turns at noon." };
    expect(yield* refused(10)).toMatchObject({ pending: { waits: 1 } });
    thread.pending = null;
    thread.before = undefined;
    yield* TestClock.adjust("5 minutes");
    expect(yield* refused(10)).toBe("end");
  }),
);

it.effect("does not go on with a model that was forbidden there while it waited for it", () =>
  Effect.gen(function* () {
    const { refused, finish, give, says, thread, threadNow } = yield* waitingOne;
    yield* give(OTHER);
    yield* refused(0);
    yield* TestClock.adjust("5 minutes");
    says.settings = { providers: { four: false } };
    expect(yield* finish).toBe("failed");
    expect(thread.sent).toEqual([]);
    expect(thread.notes).toMatchObject([
      { _tag: "Failure", text: expect.stringContaining("Models of four are turned off") },
    ]);
    expect((yield* threadNow).pendingFailover).toBeUndefined();
  }),
);
