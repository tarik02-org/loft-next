import { ask } from "@loft/database/Store";
import { withLineComments } from "@loft/domain/LineComment";
import { Rejected } from "@loft/domain/error";
import type { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";

import { AgentRunner } from "../agent/AgentRunner.ts";
import { once } from "@loft/database/once";
import { Folders } from "../folders/Folders.ts";
import type { Party } from "../history/Mark.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import { ServerSkills } from "../skills/ServerSkills.ts";
import { Threads } from "../threads/Threads.ts";
import { keyOfSent } from "./sendMessage.ts";
import { readBefore } from "./readBefore.ts";

/** Starts a thread with a person's message, and has its agent answer that. */
export const startThread = Effect.fn("startThread")(function* (
  { newId, ...thread }: Thread.StartThread & { readonly newId?: string | undefined },
  through?: Party,
) {
  const folders = yield* Folders;
  const skills = yield* ServerSkills;
  const threads = yield* Threads;
  const threadStore = yield* ThreadStore;
  const runner = yield* AgentRunner;
  const find = (id: string) => Effect.map(ask(threadStore.some([ThreadId.make(id)])), ([made]) => made);
  const before = newId === undefined ? undefined : yield* find(newId);
  if (before !== undefined) {
    // Whoever started it may have been gone before its agent was woken.
    return yield* Effect.as(runner.wake(before.id), before);
  }
  // Asked of others first, as what follows is one transaction.
  const wanted = "projectId" in thread.place ? [] : (thread.place.folders ?? []);
  const seen = yield* Effect.forEach(wanted, folders.look, { concurrency: "unbounded" }).pipe(
    Effect.catchTags({
      FolderProblem: ({ detail }) => new Rejected({ reason: { _tag: "Invalid" }, detail }),
      EnvironmentUnavailable: ({ message }) => new Rejected({ reason: { _tag: "Invalid" }, detail: message }),
    }),
  );
  const called = yield* skills.read(withLineComments(thread.message.text, thread.message.lineComments));
  const message = yield* readBefore(thread.message, { through });
  const prepare = (id: ProjectId) =>
    Effect.andThen(
      folders.beginIn(id, seen, "person"),
      Effect.catchTag(skills.keep(id, called), "NotFound", Effect.die),
    );
  // Whoever asked may be gone once it is stored, and it is answered all the same.
  return yield* Effect.uninterruptible(
    Effect.tap(
      once(
        newId,
        find,
        threads.start("user", {
          ...thread,
          message: { ...message, ...(newId === undefined ? {} : { key: keyOfSent(newId) }) },
          newId,
          prepare,
        }),
      ),
      ({ id }) => runner.wake(id),
    ),
  );
});
