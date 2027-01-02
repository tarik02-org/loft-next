import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import { Projects } from "@loft/plugin/server/Projects";
import { Threads } from "@loft/plugin/server/Threads";
import type { ChatMessage } from "effect/chat/ChatMessage";
import * as Effect from "effect/Effect";

import type { ChatConnection } from "../contract/Connections.ts";
import { makeBringing } from "./bringing.ts";
import { ChatStore } from "./ChatStore.ts";
import type { Decided } from "./deciding.ts";
import type { Tie } from "./store/ties.ts";

interface Wanted {
  /** The tie that the place had as it was looked at, if it may go on with that. */
  readonly tied: Tie | undefined;
  /** Otherwise the thread that the rules name, or none for a new one. */
  readonly threadId: ThreadId | null;
  readonly decided: Pick<Decided, "called" | "settled">;
}

/** Where a place goes on. */
interface Spot extends Pick<Tie, "id" | "name" | "called" | "connectionId" | "place"> {
  readonly projectId: ProjectId;
  /** None where one is to be begun. */
  readonly threadId: ThreadId | null;
  readonly is: "new" | "kept" | "moved";
}

/** Finds the thread that a place goes on in, and ties the place to it. All of it is within a transaction. */
export const makePlacing = Effect.fn("makePlacing")(function* () {
  const store = yield* ChatStore;
  const projects = yield* Projects;
  const threads = yield* Threads;
  const { nameIn } = yield* makeBringing();

  /** The project that Loft has for a workspace, if it is there. */
  const ownProject = Effect.fnUntraced(function* ({ id, zoneId }: Pick<ChatConnection, "id" | "zoneId">) {
    const { projectId } = yield* store.workspaces.lock(id);
    // The person may have chosen another zone for the workspace since then, and a project stays in its own.
    return (yield* projects.list).find((one) => one.id === projectId && one.zoneId === zoneId)?.id;
  });
  /** The same, made again if somebody has deleted it. */
  const projectOf = Effect.fnUntraced(function* (connection: ChatConnection) {
    const { id, name, serviceName, zoneId } = connection;
    const own = yield* ownProject(connection);
    if (own !== undefined) {
      return own;
    }
    const made = yield* projects.make(`${name} (${serviceName})`, zoneId);
    yield* store.workspaces.setProject(id, made.id);
    return made.id;
  });

  return {
    ownProject,
    spotFor: Effect.fnUntraced(function* (
      connection: ChatConnection,
      place: string,
      { tied, threadId: chosen, decided: { called, settled } }: Wanted,
    ) {
      const there = yield* store.ties.at(connection.id, place);
      const isKept = there !== undefined && there.threadId === (tied?.threadId ?? chosen);
      const threadId = isKept ? there.threadId : chosen;
      const id = there?.id ?? (yield* store.ties.newId);
      const projectId =
        threadId === null
          ? (settled.project.value ?? (yield* projectOf(connection)))
          : (yield* threads.get(threadId)).projectId;
      return {
        id,
        connectionId: connection.id,
        place,
        name: isKept ? there.name : yield* nameIn(threadId, called.wanted, id),
        called: there?.called ?? called.name,
        projectId,
        threadId,
        is: there === undefined ? "new" : isKept ? "kept" : "moved",
      } satisfies Spot;
    }),
    /** From now on it is in this thread. A new one begins with the message. */
    tie: Effect.fnUntraced(function* (
      { id, is, connectionId, place, name, called }: Spot,
      { threadId, channel }: Pick<Tie, "threadId" | "channel">,
      message: ChatMessage,
    ) {
      switch (is) {
        case "new":
          return yield* store.ties.add(id, { connectionId, place, channel, threadId, name, called }, message);
        case "moved":
          return yield* store.ties.move(id, { threadId, name });
        case "kept":
          return undefined;
      }
    }),
  };
});
