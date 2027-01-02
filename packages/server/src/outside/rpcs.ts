import { Rejected } from "@loft/domain/error";
import { inPieces } from "@loft/domain/LivePiece";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import type { Outsider } from "../auth/Auth.ts";
import { History } from "../history/History.ts";
import { OLDER } from "../history/paging.ts";
import type { Telling } from "../history/told.ts";
import { References } from "../references/References.ts";
import { Search } from "../search/Search.ts";
import { Threads } from "../threads/Threads.ts";
import { Asking, Limited } from "./Limited.ts";
import { OutsideRpcs } from "./openRequests.ts";
import { Outside } from "./Outside.ts";

/** Files are kept by other ways than this one, and leave to use a credential is the person's to give. */
const textOf = Effect.fnUntraced(function* ({ text, attachmentIds, recording, ...rest }: Thread.SendMessage) {
  const hasMore =
    attachmentIds.length > 0 ||
    recording !== undefined ||
    Object.values(rest).some((one) => one === true || one.length > 0);
  return hasMore || text.trim() === ""
    ? yield* new Rejected({
        reason: { _tag: "Invalid" },
        detail: "An access with limits can send text, and nothing beside it.",
      })
    : text;
});

const streamed = <A, E, R>(answer: (who: Outsider) => Stream.Stream<A, E, R>) =>
  Stream.unwrap(Effect.map(Asking, answer));

/** What `OPEN_REQUESTS` names, answered with what the access reaches. */
export const outsideRpcs = OutsideRpcs.middleware(Limited).toLayer(
  Effect.gen(function* () {
    const history = yield* History;
    const outside = yield* Outside;
    const references = yield* References;
    const search = yield* Search;
    const threads = yield* Threads;

    const telling =
      (who: Outsider): Telling =>
      (items) =>
        outside.items(who, items);
    /** For what is about one thread: it fails as for one that never was. */
    const about = <A, E, R>(id: Thread.ThreadId, answer: Effect.Effect<A, E, R>) =>
      Effect.flatMap(Asking, (who) => Effect.andThen(outside.thread(who, id), answer));

    return OutsideRpcs.of({
      "changes.watch": () => streamed(outside.changes),
      "projects.list": () => Effect.flatMap(Asking, outside.projects),
      "projects.some": ({ projectIds }) =>
        Effect.map(Effect.flatMap(Asking, outside.projects), (all) => all.filter(({ id }) => projectIds.includes(id))),
      "providers.models": () => Effect.flatMap(Asking, outside.models),
      "references.find": Effect.fnUntraced(function* (selected) {
        const who = yield* Asking;
        yield* outside.thread(who, selected.threadId);
        const found = yield* references.find(selected, telling(who));
        yield* outside.mustTell(found);
        return found;
      }),
      "references.read": Effect.fnUntraced(function* (fragment) {
        const who = yield* Asking;
        yield* outside.thread(who, fragment.threadId);
        yield* outside.mustTell(fragment);
        const { reference, ...shown } = yield* references.read(fragment, telling(who));
        const { way } = reference;
        return {
          ...shown,
          reference: way === undefined ? reference : { ...reference, way: yield* outside.way(who, way) },
        };
      }),
      "search.find": (wanted) => Effect.flatMap(Asking, (who) => outside.find(who, wanted)),
      "search.inThread": ({ threadId, words }) =>
        Effect.flatMap(Asking, (who) => about(threadId, search.inThread(threadId, words, { tell: telling(who) }))).pipe(
          Effect.orElseSucceed(() => []),
        ),
      "threads.content": (place) => Effect.flatMap(Asking, (who) => outside.content(who, place)),
      "threads.events": ({ threadId, after, from }) =>
        inPieces(streamed((who) => outside.events(who, threadId, after, from))),
      "threads.list": () => Effect.flatMap(Asking, (who) => outside.threads(who)),
      "threads.some": ({ threadIds }) => Effect.flatMap(Asking, (who) => outside.threads(who, threadIds)),
      "threads.turns": Effect.fnUntraced(function* ({ threadId, before, from }) {
        const who = yield* Asking;
        yield* outside.thread(who, threadId);
        const page = yield* history.turns(yield* history.branch(threadId), { before, from, size: OLDER });
        return { after: page.after, turns: yield* outside.turns(who, page.turns) };
      }),
      "threads.versions": ({ threadId }) => about(threadId, threads.versions(threadId)),
      "threads.send": Effect.fnUntraced(function* ({ threadId, message, newId }) {
        const text = yield* textOf(message);
        yield* outside.tell(yield* Asking, threadId, text, { newId });
      }),
      "threads.start": Effect.fnUntraced(function* ({ place, message, ...choice }) {
        const text = yield* textOf(message);
        if (!("projectId" in place)) {
          return yield* new Rejected({
            reason: { _tag: "Invalid" },
            detail: "An access with limits starts threads in projects that there are. Name one of them.",
          });
        }
        if (choice.agentId !== undefined) {
          return yield* new Rejected({
            reason: { _tag: "Invalid" },
            detail: "Only the person chooses an agent for a thread.",
          });
        }
        return yield* outside.start(yield* Asking, { ...choice, projectId: place.projectId, text });
      }),
      "threads.stop": ({ threadId }) => Effect.flatMap(Asking, (who) => outside.stop(who, threadId)),
    });
  }),
);
