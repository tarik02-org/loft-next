import { mustBeThere } from "@loft/database/statements";
import { ask } from "@loft/database/Store";
import { levelIn } from "@loft/domain/Settings";
import type { ThreadId } from "@loft/domain/Thread";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { comingAt, countingIn, isOfOthers, joined, levelParties, restored, withoutLevels } from "../history/Mark.ts";
import { MarkStore } from "../history/MarkStore.ts";
import type { MarkedPlace } from "../history/MarkStore.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import { Projects } from "../projects/Projects.ts";

/** What stands behind that which the agent of one thread writes to another: the limits of others, and its own level for what it begins. */
export const makeSentMark = Effect.fn("makeSentMark")(function* () {
  const store = yield* ThreadStore;
  const marks = yield* MarkStore;
  const projects = yield* Projects;

  const threadAt = Effect.fnUntraced(function* (id: ThreadId) {
    const thread = yield* Effect.flatMap(ask(store.meta(id)), mustBeThere());
    const settings = yield* Effect.orDie(projects.settingsOf(thread));
    return { thread, level: levelIn(settings), ofAgents: settings.agentLevels.map(({ value }) => value) };
  });

  return Effect.fnUntraced(function* (sender: MarkedPlace, id: ThreadId, begins = false, assigns = false) {
    const at = yield* Clock.currentTimeMillis;
    const [from, to] = [yield* threadAt(sender.threadId), yield* threadAt(id)];
    const sent = countingIn(yield* ask(marks.of(sender)), from.thread.levelChosenAt);
    const child = to.thread.parent?.threadId === sender.threadId;
    if (!begins && !(assigns && child) && !isOfOthers(sent)) {
      return withoutLevels(sent);
    }
    // Of a turn whose limit was taken off, only what it begins and its subagents are a part.
    const isOfIt = begins || child;
    // A subagent is held by the agents above it anyway, as they are now.
    const own = levelParties([from.level, ...(child ? [] : from.ofAgents)], to.level, {
      threadId: sender.threadId,
      at,
    });
    return joined([comingAt(isOfIt ? sent : restored(sent), at), own]);
  });
});
