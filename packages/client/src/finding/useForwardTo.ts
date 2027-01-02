import { labelOf } from "@loft/domain/Citation";
import type { Mention } from "@loft/domain/Mention";
import type { ProjectId } from "@loft/domain/Project";
import type { Thread, ThreadId } from "@loft/domain/Thread";
import { useDraftStore } from "@loft/plugin/client/drafts";
import { notDone } from "@loft/plugin/client/NotDone";
import type { Reason } from "@loft/utils/Reason";
import * as Effect from "effect/Effect";

import type { CitedPart } from "#/conversation/citing.ts";
import { addToMessage, beginQuoting } from "#/drafts/beginAbout.ts";
import { wantedComment } from "#/message/composers.ts";
import { citationsOf } from "#/message/drafts.ts";
import type { Where } from "#/projects/projectChoices.ts";
import { useProjects, useThreads } from "#/queries/lists.ts";
import { mentionOf } from "#/thread/references.ts";
import { findReference } from "#/thread/showReference.ts";
import { placesForNew } from "#/timeline/forwarding.ts";

/** Where the words wait for the person, who sends them. */
type Put =
  | { readonly _tag: "Thread"; readonly id: ThreadId }
  | { readonly _tag: "NewThread"; readonly projectId: ProjectId; readonly draft: string };

const quoteOf =
  (threadId: ThreadId) =>
  ({ source, selected, text }: CitedPart): Effect.Effect<Mention, Reason> =>
    source === undefined
      ? notDone("It is still being said")
      : Effect.flatMap(findReference({ threadId, ...source, ...selected }), (reference) => {
          const mention = mentionOf(reference);
          // Without words it is called by what came there.
          return reference.words === ""
            ? Effect.map(text, (names) => ({ ...mention, label: labelOf(names) }))
            : Effect.succeed(mention);
        });

/** Hands on what was said in a thread, as quotes in the message field of another one, or of a new one in a project. */
export function useForwardTo(thread: Thread) {
  const [threads, projects] = [useThreads(), useProjects()];
  const drafts = useDraftStore();
  // Nobody but its own agent speaks to a subagent.
  const others = threads.filter(({ parent }) => parent === null);
  return {
    threads: others.filter(({ id }) => id !== thread.id),
    projects: placesForNew(projects, others),
    /** To say what one is inside of. */
    all: projects,
    /** `tabOf` names the tab that a thread is in. */
    put: (parts: ReadonlyArray<CitedPart>, where: Where, tabOf: (id: ThreadId) => string): Effect.Effect<Put, Reason> =>
      Effect.flatMap(
        Effect.forEach(parts, quoteOf(thread.id), { concurrency: "unbounded" }),
        (mentions): Effect.Effect<Put, Reason> => {
          const citations = citationsOf(mentions);
          const last = citations.at(-1)?.key;
          if (last !== undefined) {
            wantedComment.want(last, {});
          }
          if (where.kind === "project") {
            return Effect.succeed({
              _tag: "NewThread",
              projectId: where.id,
              draft: beginQuoting(drafts, where.id, citations),
            });
          }
          const target = others.find(({ id }) => id === where.id);
          if (target === undefined) {
            return notDone("The thread was deleted");
          }
          addToMessage(target, tabOf(target.id), { document: null, files: [], citations });
          return Effect.succeed({ _tag: "Thread", id: target.id });
        },
      ),
  };
}
