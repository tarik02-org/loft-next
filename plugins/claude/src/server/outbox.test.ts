import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";

import { contentOf, lineOf, makeOutbox, textPart } from "./outbox.ts";
import type { KeptMessage, SessionRows } from "./SessionRows.ts";

const message = (id: string): KeptMessage => ({ id, uuid: `uuid-${id}`, content: [textPart(id)] });

/** What an earlier process has kept, which of it is in the record of the program, and what Loft is not sure of. */
const begun = Effect.fnUntraced(function* ({
  kept = [],
  inRecord = [],
  messages = [],
  items = [],
  tried = [],
}: {
  readonly kept?: ReadonlyArray<string>;
  readonly inRecord?: ReadonlyArray<string>;
  readonly messages?: ReadonlyArray<string>;
  readonly items?: ReadonlyArray<string>;
  readonly tried?: ReadonlyArray<string>;
} = {}) {
  const dropped: Array<string> = [];
  const forgotten: Array<string> = [];
  const rows: Partial<SessionRows> = {
    messages: Effect.succeed(kept.map(message)),
    known: (uuids) => Effect.succeed(new Set(uuids.filter((uuid) => inRecord.includes(uuid)))),
    giveBackMessages: (uuids) => Effect.sync(() => void forgotten.push(...uuids)),
    dropMessages: (uuids) => Effect.sync(() => void dropped.push(...uuids)),
  };
  return { dropped, forgotten, outbox: yield* makeOutbox(rows as SessionRows, { messages, items, tried }) };
});
const names = (messages: ReadonlyArray<KeptMessage>) => messages.map(({ id }) => id);

it.effect("gives the program again what it was given and has not taken, and nothing that it has", () =>
  Effect.gen(function* () {
    const { dropped, outbox } = yield* begun({
      kept: ["taken", "open", "lost"],
      inRecord: ["uuid-taken", "line"],
      messages: ["taken", "open", "never"],
      // Loft knows that it was taken, and the record of that is gone.
      items: ["uuid-lost", "line/2", "nowhere"],
    });
    expect(names(outbox.give())).toEqual(["open"]);
    expect([...outbox.held].toSorted()).toEqual(["line/2", "open", "taken"]);
    expect(dropped.toSorted()).toEqual(["uuid-lost", "uuid-taken"]);
    expect(outbox.messageOf("uuid-taken")).toBe("taken");
  }),
);

it.effect("does not go on by itself with what was tried once, unless the program has that", () =>
  Effect.gen(function* () {
    const { forgotten, outbox } = yield* begun({
      kept: ["taken", "tried"],
      inRecord: ["uuid-taken"],
      messages: ["taken", "tried"],
      tried: ["taken", "tried"],
    });
    expect(outbox.hasWaiting()).toBe(false);
    expect([...outbox.held]).toEqual(["taken"]);
    expect(forgotten).toEqual(["uuid-tried"]);
  }),
);

it.effect("tells who sent a message once the program has it, and forgets it once it is taken", () =>
  Effect.gen(function* () {
    const { outbox } = yield* begun();
    const reached = outbox.add(message("one"));
    outbox.add(message("two"));
    expect([outbox.hasWaiting(), outbox.hasGiven()]).toEqual([true, false]);
    expect(names(outbox.give())).toEqual(["one", "two"]);
    expect([outbox.hasWaiting(), outbox.givenNames()]).toEqual([false, ["uuid-one", "uuid-two"]]);
    expect(yield* Deferred.isDone(reached)).toBe(false);
    outbox.hears("uuid-one");
    outbox.hears("uuid-of-nobody");
    expect(yield* Deferred.isDone(reached)).toBe(true);
    outbox.settle(["uuid-one"]);
    expect(outbox.givenNames()).toEqual(["uuid-two"]);
    outbox.settleAll();
    expect(outbox.hasGiven()).toBe(false);
  }),
);

it.effect("keeps the order of what the next program gets", () =>
  Effect.gen(function* () {
    const { outbox } = yield* begun();
    outbox.add(message("one"));
    outbox.give();
    outbox.add(message("two"));
    outbox.takeBack();
    expect(names(outbox.leaveUnheard())).toEqual(["one", "two"]);
    // Nobody could be asked about them, so they go with the next one.
    expect(outbox.hasWaiting()).toBe(false);
    outbox.add(message("three"));
    expect(outbox.giveUpWaiting()).toEqual(["uuid-one", "uuid-two", "uuid-three"]);
    outbox.add(message("four"));
    expect(names(outbox.give())).toEqual(["four"]);
  }),
);

it("has a message as the model gets it, and the line that an item is from", () => {
  const images = [{ mimeType: "image/png" as const, bytes: new Uint8Array([1, 2, 3]) }];
  expect(contentOf({ text: "Look", images })).toEqual([
    { type: "text", text: "Look" },
    { type: "image", source: { type: "base64", media_type: "image/png", data: "AQID" } },
  ]);
  expect([lineOf("abc/2"), lineOf("abc")]).toEqual(["abc", "abc"]);
});
