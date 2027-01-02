import { ask } from "@loft/database/Store";
import * as Tool from "@loft/engine/Tool";
import { Rejected } from "@loft/domain/error";
import { mentionHref } from "@loft/domain/Mention";
import type * as Thread from "@loft/domain/Thread";
import { ATTACHMENTS, HOME, WORKSPACE } from "@loft/domain/WorkspaceFile";
import * as PosixPath from "@loft/utils/PosixPath";
import * as ByteSource from "@loft/utils/ByteSource";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { Folders } from "../folders/Folders.ts";
import { describeKept } from "../folders/folderTool.ts";
import { WorkspaceFiles } from "../files/WorkspaceFiles.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import { Projects } from "../projects/Projects.ts";
import { scriptOf } from "../scripts/scriptCalls.ts";
import { makeHandingOver, NEW_PROJECT } from "../starting/newProject.ts";
import { WORK_AS } from "../starting/whoIsMeant.ts";
import { alongOf } from "../threads/Forwards.ts";
import type { HandedOn } from "../threads/Forwards.ts";
import { makeReadable } from "../threads/readable.ts";
import { Threads } from "../threads/Threads.ts";
import { makeSendingWork } from "./sendingWork.ts";
import { Forward, makeHandingOn, shownWith } from "./handingOn.ts";
import type { Place } from "./Places.ts";
import { makeBegin, StartedInTurn, startedInTurn, turnText } from "./starts.ts";
import type { WhatToStart } from "./whatToStart.ts";
import { workspacePath } from "../files/workspacePath.ts";

/** All of it is in memory until the project begins. */
const MOST_HANDED = 50 * 1024 * 1024;

interface Handed {
  readonly path: string;
  readonly bytes: Uint8Array;
  readonly isExecutable: boolean;
}

const StartedProject = Schema.Struct({
  ...StartedInTurn.fields,
  project: Schema.String.annotate({ description: "Its link" }),
  notes: Schema.optionalKey(Schema.Array(Schema.String)),
});

const BeginsIn = Schema.Struct({
  at: Schema.NonEmptyString.annotate({ description: "The environment, by its name" }),
  path: Schema.NonEmptyString.annotate({ description: "A folder that is there: a full path, or one from `~/`" }),
});

/** Attachments belong to the conversation they came with, and nobody can write where they are. */
const placeThere = (path: string) =>
  PosixPath.isWithin(path, ATTACHMENTS) ? `${HOME}${path.slice(ATTACHMENTS.length)}` : path;

/** Lets an agent begin a project inside the one that it works in. */
export const makeStartProject = Effect.fn("makeStartProject")(function* (options: {
  readonly thread: Pick<Thread.Thread, "id" | "projectId">;
  /** The files that its project keeps on the server. */
  readonly files: Effect.Effect<Place, Tool.ToolFailure>;
  readonly forThread: WhatToStart["forThread"];
}) {
  const { id: threadId, projectId } = options.thread;
  const sending = yield* makeSendingWork();
  const folders = yield* Folders;
  const handingOver = yield* makeHandingOver();
  const handing = yield* makeHandingOn(options.thread);
  const kept = yield* WorkspaceFiles;
  const projects = yield* Projects;
  const readable = yield* makeReadable(projectId);
  const threads = yield* Threads;
  const threadStore = yield* ThreadStore;
  const begin = yield* makeBegin();

  const startedAs = Effect.fnUntraced(function* (
    thread: Thread.Thread,
    { notes = [], along }: { readonly notes?: ReadonlyArray<string>; readonly along?: HandedOn | undefined } = {},
  ) {
    yield* begin(thread);
    const project = mentionHref({ kind: "project", id: thread.projectId });
    return {
      value: { ...startedInTurn(thread), project, ...(notes.length === 0 ? {} : { notes }) },
      text: [`Started, see ${project}${turnText(thread)}`, ...notes].join("\n"),
      ...alongOf(along),
    };
  });

  const read = Effect.fnUntraced(function* (paths: ReadonlyArray<string>) {
    const place = yield* options.files;
    const handed: Array<Handed> = [];
    let size = 0;
    for (const asked of paths) {
      const { isFolder, files } = yield* place.filesAt(asked);
      if (files.length === 0) {
        return yield* Tool.failed(`There are no files in ${asked}`);
      }
      const top = workspacePath(asked);
      for (const file of files) {
        size += file.size;
        if (size > MOST_HANDED) {
          return yield* Tool.failed(`These are more than ${MOST_HANDED / 1024 / 1024} MB together`);
        }
        const path = isFolder ? PosixPath.join(top, file.path) : top;
        const opened = yield* place.openFile(path, MOST_HANDED);
        const bytes = yield* Stream.mkUint8Array(ByteSource.content(opened));
        handed.push({ path: placeThere(path), bytes, isExecutable: file.isExecutable });
      }
    }
    return handed;
  }, Effect.scoped);

  const machinesOf = (names: ReadonlyArray<string>) =>
    handingOver
      .named(projectId, names, { threadId, seesSetup: true })
      .pipe(Effect.catchTags({ NotFound: Effect.die, Rejected: Tool.toFailure }));

  /** Where its commands begin, looked at as for a project that is there. */
  const foldersIn = Effect.fnUntraced(function* (wanted: ReadonlyArray<typeof BeginsIn.Type>) {
    return yield* Effect.forEach(
      wanted,
      Effect.fnUntraced(
        function* ({ at, path }) {
          const [environmentId] = yield* machinesOf([at]);
          if (environmentId === undefined) {
            return yield* Tool.failed(`"${at}" cannot be handed over.`);
          }
          const { path: top, isThere } = yield* folders.wanted(projectId, { environmentId, path });
          return isThere
            ? yield* folders.look({ environmentId, path: top })
            : yield* Tool.failed(`There is no folder ${top} at ${at}.`);
        },
        Effect.catchTag(["NotFound", "FolderProblem", "EnvironmentUnavailable", "ToolFailure"], Tool.toFailure),
      ),
    );
  });

  return Tool.own({
    name: "start_project",
    rareFor: "other threads and projects",
    description:
      "Start a project inside this one, for work of its own: with an agent, files and, if it makes one, an environment of its own, and the instructions and equipment that are usual here. The person may have to agree, which can take long.",
    input: Schema.Struct({
      ...NEW_PROJECT,
      forward: Forward,
      files: Schema.optionalKey(
        Schema.Array(Schema.NonEmptyString).annotate({
          description: `Files and folders of \`${WORKSPACE}\` to copy into its own, in the same places; attachments go to ${HOME}`,
        }),
      ),
      environments: Schema.optionalKey(
        Schema.Array(Schema.String).annotate({
          description: "Of those attached here, by name. It has no others of yours, only those that are usual",
        }),
      ),
      folders: Schema.optionalKey(
        Schema.Array(BeginsIn).annotate({
          description: "Where its commands begin, one for each environment at most. It gets those environments too",
        }),
      ),
      ...WORK_AS,
      wait: Schema.optionalKey(
        Schema.Boolean.annotate({ description: "With `false` you are not told what comes of it" }),
      ),
    }),
    output: StartedProject,
    // The project is found by the call, so a call that runs again starts no second one.
    resumable: true,
    run: Effect.fnUntraced(function* (
      {
        name,
        task,
        forward,
        files: paths = [],
        environments = [],
        folders: begins = [],
        wait: isAwaited = true,
        ...asked
      },
      call,
    ) {
      const { callId } = call;
      const names = [...new Set([...environments, ...begins.map(({ at }) => at)])];
      const begun = (yield* ask(threadStore.startedBy(threadId))).find((one) => one.startedBy?.callId === callId);
      if (begun !== undefined) {
        // It may have been cut off before it was woken.
        return yield* startedAs(begun);
      }
      const { work, inWords } = yield* options.forThread(
        asked,
        yield* Effect.orDie(projects.equipped(projectId)),
        callId,
      );
      if ((yield* readable.project(projectId, { threadId, callId }, "act")) === undefined) {
        return yield* Tool.failed("Whoever wrote here from outside does not reach this project any more.");
      }
      // Before the person is asked, so that they are not asked about what cannot be.
      yield* read(paths);
      yield* machinesOf(names);
      yield* foldersIn(begins);
      const asker = { threadId, callId };
      const looked = yield* handing.look({ forward }, asker);
      const guard = yield* sending.allow(
        asker,
        projectId,
        Effect.gen(function* () {
          const now = yield* readable.project(projectId, asker, "act");
          if (now === undefined) {
            return yield* Tool.failed("Whoever wrote here from outside does not reach this project any more.");
          }
          return [
            {
              kind: "project.start",
              target: now.name,
              approvalScope: [now.zoneId, now.id, now.parentId].join(":"),
              forwards: looked.citations,
              detail: [
                name,
                ...(inWords === undefined ? [] : [`With: ${inWords}`]),
                ...(names.length === 0 ? [] : [`Works in: ${names.join(", ")}`]),
                ...(begins.length === 0
                  ? []
                  : [`Starts in: ${begins.map(({ at, path }) => `${path} at ${at}`).join(", ")}`]),
                ...(paths.length === 0 ? [] : [`Gets: ${paths.join(", ")}`]),
                shownWith(task, looked),
              ].join("\n\n"),
            } as const,
          ];
        }),
      );
      // Days may have passed since they were looked at.
      const handed = yield* read(paths);
      const seen = yield* foldersIn(begins);
      const along = yield* handing.take({ forward }, asker);
      const started = yield* guard
        .deliver(
          threads.start("project", {
            by: { threadId, callId, isAwaited },
            title: name,
            task,
            handed: along,
            work,
            environmentIds: yield* Effect.orDie(handingOver.withUsual(projectId, yield* machinesOf(names))),
            script: scriptOf(call),
            prepare: (id) =>
              Effect.forEach(
                handed,
                ({ path, bytes, isExecutable }) =>
                  Effect.andThen(
                    kept.makeFolder(id, PosixPath.parent(path), { parents: true }),
                    kept.write(id, path, bytes, isExecutable ? { mode: 0o755 } : {}),
                  ),
                { discard: true },
              ).pipe(
                Effect.andThen(folders.beginIn(id, seen, "agent")),
                Effect.catchTag(
                  "FileProblem",
                  ({ message }) => new Rejected({ reason: { _tag: "Invalid" }, detail: message }),
                ),
              ),
          }),
        )
        .pipe(Effect.catchTag(["NotFound", "Rejected"], Tool.toFailure));
      const notes = begins.flatMap(({ at, path }, index) => {
        const instead = seen[index]?.keptInstead;
        return instead === undefined ? [] : [describeKept(`\`${path}\``, instead, at)];
      });
      return yield* startedAs(started, { notes, along });
    }),
  });
});
