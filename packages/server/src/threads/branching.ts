import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import { NotFound, Rejected } from "@loft/domain/error";
import { writerOf } from "@loft/domain/Speaker";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import { flow } from "effect/Function";

import { TicketStore } from "../environments/TicketStore.ts";
import { engineOf } from "../engines/engineOf.ts";
import { Engines } from "../engines/Engines.ts";
import { History } from "../history/History.ts";
import { ThreadInbox } from "../history/ThreadInbox.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import { Projects } from "../projects/Projects.ts";
import { makeHoldingLevels } from "./holdingLevels.ts";
import { makeMissed } from "./missed.ts";
import { makeModelChoice } from "./modelChoice.ts";
import { makeOneThread } from "./oneThread.ts";
import { makePosting } from "./posting.ts";
import type { Threads } from "./Threads.ts";
import { forkedTitle } from "./threadTitles.ts";

/** Other versions of a conversation: in the same thread, or in one beside it. */
export const makeBranching = Effect.fn("makeBranching")(function* () {
  const store = yield* ThreadStore;
  const tickets = yield* TicketStore;
  const inbox = yield* ThreadInbox;
  const history = yield* History;
  const projects = yield* Projects;
  const engines = yield* Engines;
  const transaction = flow(yield* makeAtomically(), orDieAway);
  const { get, meta, turn } = yield* makeOneThread();
  const holdLevels = yield* makeHoldingLevels();
  const { checkThread } = yield* makeModelChoice();
  const { post, hasCome } = yield* makePosting();
  const { giveUpStrays } = yield* makeMissed();

  const itemAt = Effect.fnUntraced(function* (id: Thread.ThreadId, position: number) {
    const found = (yield* history.itemsAround(id, position, 0)).find((item) => item.position === position);
    return found ?? (yield* new NotFound({ entity: "Message", id: String(position) }));
  });

  /** A fork ends with what was chosen, and with the results of the calls that are open there. */
  const forkPlace = Effect.fnUntraced(function* (
    thread: Pick<Thread.Thread, "id" | "state">,
    position: number | undefined,
  ) {
    const spoken = yield* history.spokenAt(thread.id, position ?? Number.MAX_SAFE_INTEGER);
    if (position !== undefined) {
      yield* itemAt(thread.id, position);
    }
    const last = position ?? (yield* history.itemsAround(thread.id, Number.MAX_SAFE_INTEGER, 1)).at(-1)?.position;
    if (last === undefined) {
      return yield* new Rejected({ reason: { _tag: "Invalid" }, detail: "Nothing was said here yet." });
    }
    const isOpen = spoken !== undefined && spoken.results < spoken.calls && thread.state === "running";
    if (!isOpen) {
      return Math.max(last, spoken?.lastResult ?? 0);
    }
    if (position === undefined && spoken.before > 0) {
      return spoken.before;
    }
    return yield* new Rejected({
      reason: { _tag: "InUse" },
      detail: "The agent still works on what it began there. Wait for it, or fork from something before.",
    });
  });

  const mustRest = Effect.fnUntraced(function* (id: Thread.ThreadId) {
    if ((yield* Effect.orDie(meta(id))).state === "running") {
      return yield* new Rejected({ reason: { _tag: "InUse" }, detail: "The agent is still at work. Stop it first." });
    }
    return undefined;
  });

  /** Tells who looks at the thread that it shows another branch, with how that ended. */
  const tell = Effect.fnUntraced(function* (id: Thread.ThreadId) {
    yield* ask(store.showState(id, (yield* history.lastTurn(id)) === "failed" ? "failed" : "idle"));
  });

  return {
    fork: Effect.fn("Threads.fork")(function* (id, position, newId) {
      // Another version may be chosen meanwhile, which goes on from somewhere else.
      yield* turn(id);
      const from = yield* meta(id);
      const at = yield* forkPlace(from, position);
      const title = forkedTitle(from.title, new Set(yield* ask(store.titles(from.projectId))));
      const created = yield* ask(store.addBeside(id, title, newId));
      if (created === undefined) {
        return yield* new NotFound({ entity: "Thread", id });
      }
      yield* holdLevels({ _tag: "Thread", id: created });
      yield* history.begin(created, { branchId: yield* history.branch(id), at });
      yield* projects.copyEquipment(id, created);
      yield* ask(tickets.copy(id, created));
      yield* projects.touch(from.projectId);
      return yield* Effect.orDie(get(created));
    }, transaction),
    edit: Effect.fn("Threads.edit")(function* (id, { position, message }, key) {
      yield* meta(id);
      return yield* transaction(
        Effect.gen(function* () {
          yield* turn(id);
          if (key !== undefined && (yield* hasCome(id, key))) {
            return [];
          }
          const { content } = yield* itemAt(id, position);
          if (content._tag !== "User" || writerOf(content) !== "person") {
            return yield* new NotFound({ entity: "Message", id: String(position) });
          }
          const thread = yield* meta(id);
          yield* checkThread(thread);
          const engine = yield* engineOf(thread).pipe(
            Effect.provideService(Engines, engines),
            Effect.provideService(Projects, projects),
          );
          if (engine === undefined || (yield* engines.find(engine)) === undefined) {
            // The new version would be empty until somebody found out why.
            return yield* new Rejected({
              reason: { _tag: "TurnedOff" },
              detail: `Nothing that runs agents offers ${thread.model} now. Choose another model.`,
            });
          }
          yield* mustRest(id);
          const earlier = yield* ask(inbox.idsWaiting(id));
          yield* history.turnOff(id, yield* history.beginningOf(id, position));
          const strays = yield* giveUpStrays(id);
          const { lines = [], citations = [], attachments = [], captures = [] } = message.handed ?? {};
          // What it quoted is as it was, also where the place is gone since, with those files that the person has left in it.
          const before = (content.citations ?? []).map(({ files = [], ...citation }) => {
            const left = files.filter(({ id: file }) => message.attachmentIds.includes(file));
            return left.length === 0 ? citation : Object.assign({}, citation, { files: left });
          });
          const handed = { lines, citations: [...citations, ...before], attachments, captures };
          const once = key === undefined ? {} : { key };
          yield* post(thread, { source: "user", ...message, handed, begins: true, ...once });
          // What waited goes on waiting, behind the message that they came after.
          yield* ask(inbox.putLast(earlier));
          return strays;
        }),
      );
    }),
    choose: Effect.fn("Threads.choose")(function* (id, branchId) {
      yield* meta(id);
      return yield* transaction(
        Effect.gen(function* () {
          yield* turn(id);
          if ((yield* history.branch(id)) === branchId) {
            return [];
          }
          yield* mustRest(id);
          yield* history.choose(id, branchId);
          yield* tell(id);
          return yield* giveUpStrays(id);
        }),
      );
    }),
    goOnFromWhole: Effect.fn("Threads.goOnFromWhole")(function* (id) {
      yield* meta(id);
      yield* turn(id);
      const { position = 0, lastResult } = (yield* history.spokenAt(id, Number.MAX_SAFE_INTEGER)) ?? {};
      const since = yield* history.itemsAfter(id, Math.max(position, lastResult ?? 0));
      const summary = since.find(({ content }) => content._tag === "Compaction");
      if (summary === undefined) {
        return;
      }
      yield* mustRest(id);
      const at = yield* history.beginningOf(id, summary.position);
      const begun = yield* history.emptyAfter(id, at);
      yield* begun === undefined ? history.turnOff(id, at) : history.choose(id, begun);
      yield* tell(id);
    }, transaction),
    versions: Effect.fn("Threads.versions")(function* (id) {
      yield* meta(id);
      return yield* history.versions(id);
    }),
  } satisfies Pick<Threads["Service"], "fork" | "edit" | "choose" | "goOnFromWhole" | "versions">;
});
