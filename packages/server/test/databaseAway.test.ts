// @module-tag database
import { DATABASE_AWAY } from "@loft/domain/databaseAway";
import { waitUntil } from "@loft/domain/testing/waiting";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import { expect, it } from "@effect/vitest";

import { keyOfSent } from "../src/actions/sendMessage.ts";
import { makeMachine, setUpAsking } from "./support/loft/apiServer.ts";
import { forFile } from "./support/forFile.ts";
import { loseNext } from "./support/loft/losable.ts";
import { withoutStatus } from "./support/threads.ts";

// What the app does with this answer is in `sendingAgain.test.ts` of the client.

const machine = await forFile(makeMachine);
const server = await forFile(machine.start());
const { exitOf, ask } = await forFile(setUpAsking(server));

const AWAY = { _tag: "Failure", cause: [{ _tag: "Die", defect: DATABASE_AWAY }] };
const message = (text: string) => ({ text, attachmentIds: [] });

const begun = Effect.gen(function* () {
  const { id } = yield* ask("threads.start", {
    place: { parentId: null, environmentIds: [] },
    model: "demo/echo",
    effort: null,
    message: message("= hello"),
  });
  return String(id);
});
/** All that the person has said, once its agent rests. */
const saidIn = Effect.fnUntraced(function* (threadId: string) {
  yield* ask("threads.some", { threadIds: [threadId] }).pipe(
    waitUntil("the thread at rest", ([thread]) => thread.state === "idle"),
  );
  const { turns } = yield* ask("threads.turns", { threadId, before: Number.MAX_SAFE_INTEGER });
  return withoutStatus(turns.flatMap(({ items }: { readonly items: ReadonlyArray<Thread.Item> }) => items)).map(
    ({ content }) => ("text" in content ? content.text : ""),
  );
});

it.live.each(["before", "after"] as const)(
  "has a message once that is sent again, where the database was lost %s the commit",
  (when) =>
    Effect.gen(function* () {
      const threadId = yield* begun;
      yield* saidIn(threadId);
      const sent = { newId: crypto.randomUUID(), threadId, message: message("= once") };
      loseNext(when, "threads.send");
      expect(yield* exitOf("threads.send", sent)).toEqual(AWAY);
      const [stored] = yield* machine.sql(
        (sql) => sql<{ count: number }>`
        SELECT count(*)::int AS count FROM thread_inbox WHERE thread_id = ${threadId} AND key = ${keyOfSent(sent.newId)}
      `,
      );
      expect(stored?.count).toBe(when === "before" ? 0 : 1);
      expect(yield* exitOf("threads.send", sent)).toMatchObject({ _tag: "Success" });
      expect(yield* saidIn(threadId)).toEqual(["= hello", "hello", "= once", "once"]);
    }),
);
