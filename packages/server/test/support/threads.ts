import { ask } from "@loft/database/Store";
import { mentionHref } from "@loft/domain/Mention";
import { STATUS_TOOL } from "@loft/domain/OwnTool";
import { isStatusAlone } from "@loft/domain/quietEnd";
import type { Project } from "@loft/domain/Project";
import * as Thread from "@loft/domain/Thread";
import type { ZoneId } from "@loft/domain/Zone";
import * as Effect from "effect/Effect";

import { History } from "../../src/history/History.ts";
import { ThreadStore } from "../../src/history/ThreadStore.ts";
import { Projects } from "../../src/projects/Projects.ts";

// What tests of the server look at and make again and again, whatever they are about.

/** All that is kept of a thread, or what came after a position. */
export const keptOf = (id: Thread.ThreadId, after = 0) =>
  Effect.flatMap(History, ({ itemsAfter }) => itemsAfter(id, after));

/** What was said, without how agents end their turns, by `status` or once they are asked for it: few tests are about that. */
export const withoutStatus = (items: ReadonlyArray<Thread.Item>): ReadonlyArray<Thread.Item> =>
  items.flatMap((item) => {
    const { content } = item;
    if (Thread.isStatusAsked(content) || (content._tag === "ToolResult" && content.name === STATUS_TOOL)) {
      return [];
    }
    if (content._tag !== "Assistant" || isStatusAlone(content)) {
      return content._tag === "Assistant" ? [] : [item];
    }
    return [
      { ...item, content: { ...content, toolCalls: content.toolCalls.filter(({ name }) => name !== STATUS_TOOL) } },
    ];
  });

/** All that was said in a thread, or what came after a position. */
export const itemsOf = (id: Thread.ThreadId, after = 0) => Effect.map(keptOf(id, after), withoutStatus);

export const lastPosition = (id: Thread.ThreadId) => Effect.map(keptOf(id), (items) => items.at(-1)?.position ?? 0);

export const startedBy = (id: Thread.ThreadId) => Effect.flatMap(ThreadStore, (store) => ask(store.startedBy(id)));

export const childrenOf = (id: Thread.ThreadId) => Effect.flatMap(ThreadStore, (store) => ask(store.children(id)));

/** As agents name a thread to tools. */
export const linkTo = (id: Thread.ThreadId): string => mentionHref({ kind: "thread", id });

/** A project at the top, unless it is said where, and in the usual zone with `null`. */
export const projectIn = Effect.fnUntraced(function* (
  zoneId: ZoneId | null,
  { name = "project", parentId = null, settings = {} }: Partial<Pick<Project, "name" | "parentId" | "settings">> = {},
) {
  return yield* (yield* Projects).make({ parentId, ...(zoneId === null ? {} : { zoneId }), name, settings });
});
