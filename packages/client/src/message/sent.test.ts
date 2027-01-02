import { expect, it } from "@effect/vitest";
import { ThreadId } from "@loft/domain/Thread";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";

import { withWritten } from "#/message/drafts.ts";
import type { MessageDraft } from "#/message/drafts.ts";
import { makeSentStore } from "#/message/sent.ts";
import type { Sent } from "#/message/sent.ts";

const id = ThreadId.make("t");
const sent = (name: string): Sent => ({
  id: name,
  at: 0,
  after: 0,
  text: name,
  recording: undefined,
  files: [],
  captures: [],
  lineComments: [],
  folders: [],
  credentials: [],
  isSteer: false,
});
const written = (...lines: ReadonlyArray<string>): MessageDraft => ({
  document: { type: "doc", content: lines.map((text) => ({ type: "paragraph", content: [{ type: "text", text }] })) },
  files: [],
});

const textsIn = ({ to }: ReturnType<typeof makeSentStore>) => to(id).map(({ text }) => text);

it.effect("shows a message from the moment it is sent, before the server answers", () =>
  Effect.gen(function* () {
    const store = makeSentStore();
    const answer = yield* Deferred.make<string>();
    const sending = yield* Deferred.await(answer).pipe(
      store.whileSending(id, sent("a")),
      Effect.forkChild({ startImmediately: true }),
    );
    expect(textsIn(store)).toEqual(["a"]);
    yield* Deferred.succeed(answer, "taken");
    expect(yield* Fiber.join(sending)).toBe("taken");
    // Until the agent has it.
    expect(textsIn(store)).toEqual(["a"]);
    store.forget(id, new Set(["a"]));
    expect(textsIn(store)).toEqual([]);
  }),
);

it.effect("leaves nothing of a message that the server refuses, and the others where they are", () =>
  Effect.gen(function* () {
    const store = makeSentStore();
    store.put(id, sent("a"));
    const answer = yield* Deferred.make<never, string>();
    const sending = yield* Deferred.await(answer).pipe(
      store.whileSending(id, sent("b")),
      Effect.flip,
      Effect.forkChild({ startImmediately: true }),
    );
    expect(textsIn(store)).toEqual(["a", "b"]);
    yield* Deferred.fail(answer, "No");
    expect(yield* Fiber.join(sending)).toBe("No");
    expect(textsIn(store)).toEqual(["a"]);
  }),
);

it("puts a message that came back before what was written since", () => {
  expect(withWritten(written("First"), undefined)).toEqual(written("First"));
  expect(withWritten(written("First"), written("Then", "more"))).toEqual(written("First", "Then", "more"));
  expect(withWritten({ document: null, files: [] }, written("Then"))).toEqual(written("Then"));
});

const citation = (key: string) => ({ key, id: "t/1/text/0-3", label: "abc", comment: key });

it("brings back what a message cites, before what was cited since", () => {
  const back = withWritten(
    { ...written("First"), citations: [citation("a")] },
    { ...written(), citations: [citation("b")] },
  );
  expect(back.citations?.map(({ key }) => key)).toEqual(["a", "b"]);
});
