import { ask } from "@loft/database/Store";
import * as Tool from "@loft/engine/Tool";
import { parseMentionHref, renderMention } from "@loft/domain/Mention";
import { ProjectId } from "@loft/domain/Project";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { ThreadStore } from "../history/ThreadStore.ts";
import { Projects } from "../projects/Projects.ts";
import { scriptOf } from "../scripts/scriptCalls.ts";
import { alongOf } from "../threads/Forwards.ts";
import type { HandedOn } from "../threads/Forwards.ts";
import { Threads } from "../threads/Threads.ts";
import { WORK_AS } from "../starting/whoIsMeant.ts";
import { makeReadable } from "../threads/readable.ts";
import { makeSendingWork } from "./sendingWork.ts";
import { Files, Forward, makeHandingOn, shownWith } from "./handingOn.ts";
import { makeBegin, StartedInTurn, startedInTurn, turnText } from "./starts.ts";
import type { WhatToStart } from "./whatToStart.ts";

export const startedText = ({ id, title }: Pick<Thread.Thread, "id" | "title">): string =>
  `Started ${renderMention({ kind: "thread", id, label: title })}`;

/** Lets an agent begin a thread beside those of a project there is. */
export const makeStartThread = Effect.fn("makeStartThread")(function* (
  { id: threadId, projectId }: Pick<Thread.Thread, "id" | "projectId">,
  { forThread }: Pick<WhatToStart, "forThread">,
) {
  const sending = yield* makeSendingWork();
  const projects = yield* Projects;
  const readable = yield* makeReadable(projectId);
  const handing = yield* makeHandingOn({ id: threadId, projectId });
  const threads = yield* Threads;
  const threadStore = yield* ThreadStore;
  const begin = yield* makeBegin();

  const startedAs = (thread: Thread.Thread, handed?: HandedOn) =>
    Effect.as(
      // It may have been cut off before it was woken.
      begin(thread),
      { value: startedInTurn(thread), text: `${startedText(thread)}${turnText(thread)}`, ...alongOf(handed) },
    );

  return Tool.own({
    name: "start_thread",
    rareFor: "other threads and projects",
    description:
      "Start a thread of its own in a project that is there. It is one of the person's threads, beside the others in their list, with the files, environments and instructions of that project.",
    input: Schema.Struct({
      title: Schema.NonEmptyString.check(Schema.isMaxLength(80)).annotate({
        description: "In the person's list, in 2 to 6 words",
      }),
      task: Schema.NonEmptyString,
      forward: Forward,
      files: Files,
      project: Schema.optionalKey(Schema.String.annotate({ description: "Its link; this one without it" })),
      ...WORK_AS,
      wait: Schema.optionalKey(
        Schema.Boolean.annotate({ description: "With `false` you are not told what comes of it" }),
      ),
    }),
    output: StartedInTurn,
    // The thread is found by the call, so a call that runs again starts no second one.
    resumable: true,
    run: Effect.fnUntraced(function* (
      { title, task, forward, files, project: link, wait: isAwaited = true, ...asked },
      call,
    ) {
      const { callId } = call;
      const asker = { threadId, callId };
      const begun = Effect.map(ask(threadStore.startedBy(threadId)), (all) =>
        all.find((one) => one.startedBy?.callId === callId),
      );
      const before = yield* begun;
      if (before !== undefined) {
        return yield* startedAs(before);
      }
      const named = link === undefined ? undefined : parseMentionHref(link.trim());
      if (link !== undefined && (named === undefined || named.plugin !== undefined || named.kind !== "project")) {
        return yield* Tool.failed(`${link} is no link to a project`);
      }
      const wanted = named === undefined ? projectId : ProjectId.make(named.id);
      const reached = Effect.gen(function* () {
        const project = yield* readable.project(wanted, asker, "act");
        return project ?? (yield* Tool.failed("There is no such project, or it is in a zone you cannot reach."));
      });
      const project = yield* reached;
      const { work, inWords } = yield* forThread(asked, yield* Effect.orDie(projects.equipped(project.id)), callId);
      const looked = yield* handing.look({ forward, files }, asker);
      const detail = [title, ...(inWords === undefined ? [] : [`With: ${inWords}`]), shownWith(task, looked)].join(
        "\n\n",
      );
      const guard = yield* sending.allow(
        asker,
        projectId,
        Effect.gen(function* () {
          const now = yield* reached;
          const { actions, placement } = yield* sending.across(projectId, now, { detail });
          actions.unshift({ kind: "thread.start", target: now.name, detail });
          const { lowering, fingerprint } = yield* sending.escalation(asker, { projectId: now.id, level: work.level });
          if (lowering !== undefined) {
            actions.push({
              kind: "thread.escalate",
              target: now.id,
              called: now.name,
              detail,
              doubt: "This project lets the new agent do more than the one asking.",
            });
          }
          return actions.map((action) =>
            Object.assign({}, action, {
              forwards: looked.citations,
              approvalScope: placement,
              authority: fingerprint,
            }),
          );
        }),
      );
      const handed = yield* handing.take({ forward, files }, asker);
      return yield* guard
        .deliver(
          threads.start("beside", {
            by: { threadId, callId, isAwaited },
            projectId: project.id,
            title,
            task,
            handed,
            work,
            script: scriptOf(call),
          }),
        )
        .pipe(
          Effect.catchTag(["NotFound", "Rejected"], Tool.toFailure),
          Effect.flatMap((thread) => startedAs(thread, handed)),
        );
    }),
  });
});
