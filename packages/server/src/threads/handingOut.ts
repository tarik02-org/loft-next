import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import { factsOf } from "@loft/domain/ToolFacts";
import * as Iso from "@loft/utils/Iso";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { flow } from "effect/Function";

import { MarkStore } from "../history/MarkStore.ts";
import { outcomeKey, ThreadInbox } from "../history/ThreadInbox.ts";
import { EMITTED, HappeningStore } from "./HappeningStore.ts";
import { makeOneThread } from "./oneThread.ts";
import type { Threads } from "./Threads.ts";

/** What an agent hears of calls that it does not wait for any more: what scripts hand out, and what stopped ones came to. */
export const makeHandingOut = Effect.fn("makeHandingOut")(function* () {
  const marks = yield* MarkStore;
  const inbox = yield* ThreadInbox;
  const happenings = yield* HappeningStore;
  const transaction = flow(yield* makeAtomically(), orDieAway);
  const { turn } = yield* makeOneThread();

  return {
    handOut: Effect.fn("Threads.handOut")(function* (id, { callId, call }, emitted) {
      yield* turn(id);
      const at = Iso.of(yield* Clock.currentTimeMillis);
      const ceiling = yield* ask(marks.of({ threadId: id, callId }));
      const byItself = { threadId: id, subscriptionId: null, isTold: false, ceiling };
      for (const { n, text } of emitted) {
        const key = `${EMITTED}${callId}:${n}`;
        const happening = { _tag: "Emitted" as const, call, at, text };
        yield* ask(happenings.add({ ...byItself, key, same: key, happening }));
      }
    }, transaction),
    untoldOf: Effect.fn("Threads.untoldOf")(function* (id, callId) {
      yield* turn(id);
      const untold = yield* ask(happenings.takeUntold(id, `${EMITTED}${callId}:`));
      return untold.flatMap((happening) => (happening._tag === "Emitted" ? [happening.text] : []));
    }, transaction),
    tellLater: Effect.fn("Threads.tellLater")(function* (id, { callId }, texts) {
      const at = Iso.of(yield* Clock.currentTimeMillis);
      const all = texts.map((text) => ({ _tag: "Emitted" as const, call: "a script that was stopped", at, text }));
      const ceiling = yield* ask(marks.of({ threadId: id, callId }));
      yield* ask(inbox.addHeld(id, { _tag: "Wake", happenings: all }, `${EMITTED}${callId}`, ceiling));
    }),
    outcomeLater: Effect.fn("Threads.outcomeLater")(function* (id, { callId, name }, { text, ...facts }) {
      const call = "a call that was stopped";
      const outcome = { _tag: "Outcome" as const, callId, call, name, state: "done" as const, text, ...factsOf(facts) };
      const ceiling = yield* ask(marks.of({ threadId: id, callId }));
      yield* ask(inbox.addHeld(id, outcome, outcomeKey(callId), ceiling));
    }),
    cutOffLater: Effect.fn("Threads.cutOffLater")(function* (id, { callId, name }, text) {
      const call = "a call that was cut off";
      const outcome = { _tag: "Outcome" as const, callId, call, name, state: "stopped" as const, text };
      const ceiling = yield* ask(marks.of({ threadId: id, callId }));
      yield* ask(inbox.addHeld(id, outcome, outcomeKey(callId), ceiling));
    }),
  } satisfies Pick<Threads["Service"], "handOut" | "untoldOf" | "tellLater" | "outcomeLater" | "cutOffLater">;
});
