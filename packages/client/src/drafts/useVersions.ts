import { useGivenSecrets } from "#/queries/credentials.ts";
import {
  useChooseVersion,
  useEditMessage,
  useForkThread,
  useGoOnFromWhole,
  useTakeBack,
  useVersions as useThreadVersions,
} from "#/queries/threads.ts";
import * as Thread from "@loft/domain/Thread";
import type { BranchId } from "@loft/domain/Thread";
import type { CredentialGrant } from "@loft/domain/CredentialGrant";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import type { Called } from "@loft/plugin/client/Command";
import { useStart } from "@loft/plugin/client/start";
import { orTell } from "@loft/plugin/client/tell";
import { usePlaceStore, usePreference, useView } from "@loft/plugin/client/view";
import { useWanted } from "@loft/plugin/client/wanted";
import { documentOf } from "@loft/domain/documentOf";
import type { Reason } from "@loft/utils/Reason";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";

import { useCommands } from "#/commands/offers.ts";
import { EDITING, draftIn, withWritten } from "#/message/drafts.ts";
import { changeMessage } from "#/message/messageDraft.ts";
import { sendFirst } from "#/drafts/sendFirst.ts";
import { sentHere } from "#/message/sent.ts";
import type { MessageDraft } from "#/message/drafts.ts";
import { draftAgain, draftOf, lastWritten, summaryAtEnd, versionsByMessage } from "#/drafts/versions.ts";
import { wantedInThread } from "#/thread/wanted.ts";
import { useWholeItem } from "#/thread/longParts.ts";
import { useThreadView } from "#/thread/openThread.ts";
import { gapAt, isReadAfter } from "#/thread/threadView.ts";
import type { OpenThread } from "#/thread/openThread.ts";

/** Where the message is that is being written anew. */
const EditedAt = Schema.NullOr(Schema.Int);

const KEPT = "Files in environments, sent comments and memories stay as they are.";

const NO_PLACES: ReadonlyArray<Thread.Versions> = [];
const itemsOf = (turns: ReadonlyArray<Thread.Turn>) => turns.flatMap(({ items }) => items);

/** A message that was sent and is written anew. */
export interface MessageEditing {
  /** The message as it was, which is there until somebody writes something else. */
  readonly draft: MessageDraft;
  readonly note: string | undefined;
  readonly cancel: () => void;
}

/** What can be done with what was said. Positions are those of messages and answers. */
export interface MessageChanges {
  /** Of each message that has some; under `undefined` where no agent has taken the message yet. */
  readonly versions: ReadonlyMap<number | undefined, Thread.Versions>;
  readonly choose: (branchId: BranchId) => void;
  readonly edit: (position: number) => void;
  /** Puts one that the agent was stopped before, or that is not written down, into the message field again. */
  readonly takeBack: (message: Thread.WaitingMessage) => void;
  /** Leaves the summaries since the last thing that was said, of which the first is there. */
  readonly whole: { readonly position: number; readonly goOn: () => void } | undefined;
  /** From the last thing that is done without a position. */
  readonly fork: (position: number | undefined) => void;
}

interface VersionsOptions {
  readonly thread: Thread.Thread;
  readonly open: OpenThread;
  /** Whether its agent works, or one that it started. */
  readonly working: boolean;
  readonly isInSight: () => boolean;
  readonly onOpenThread: (id: Thread.ThreadId) => void;
  /** Called before another version is shown. */
  readonly onChoose: () => void;
}

interface Asked {
  readonly title: string;
  readonly description: string;
  readonly action: string;
  readonly run: Effect.Effect<unknown, Reason>;
}

interface Editing extends MessageEditing {
  readonly position: number;
  readonly send: (message: Thread.SendMessage) => Effect.Effect<unknown, Reason>;
}

/**
 * The secrets that a thread still has. By itself, as is each function below that the changes hold: a set that is made
 * beside other hooks is another one each time, and all rows of the conversation would be drawn anew with it.
 */
function useGivenHere(given: ReadonlyArray<CredentialGrant> | undefined, threadId: Thread.ThreadId) {
  "use memo";
  return new Set((given ?? []).flatMap((one) => (one.threadId === threadId ? [one.ref] : [])));
}

/** Messages that are written anew, their versions, and threads that go on from them. */
export function useVersions({ thread, open, working, isInSight, onOpenThread, onChoose }: VersionsOptions) {
  const shown = useThreadView(open, (view) => view.branchId);
  // Only the server knows whether the agent works then, and it is not to be stopped by chance.
  const isUnsure = useThreadView(open, (view) => view.isKept === true);
  const { data: known } = useThreadVersions(thread.id, shown);
  const edit = useEditMessage(thread.id);
  const choose = useChooseVersion(thread.id);
  const fork = useForkThread();
  const goOnFromWhole = useGoOnFromWhole(thread.id);
  const takeBack = useTakeBack(thread.id);
  const start = useStart();
  const store = usePlaceStore();
  const { data: given, error: givenError } = useGivenSecrets();
  const [editedAt, setEditedAt] = useView(EDITING, EditedAt, null);
  const [isTold, setIsTold] = usePreference("versions/told", Schema.Boolean, false);
  const [asked, setAsked] = useState<Asked>();
  const isConfirmed = useRef(false);

  const turns = useThreadView(open, (view) => view.turns);
  const items = itemsOf(turns);
  const waiting = useThreadView(open, (view) => view.waiting);
  const places = known?.places ?? NO_PLACES;
  const versions = useThreadView(
    open,
    (view) => versionsByMessage(itemsOf(view.turns), places, (after) => isReadAfter(view, after)),
    Equal.equals,
  );
  const summaryAt = useThreadView(open, (view) =>
    view.state === "running" ? undefined : summaryAtEnd(itemsOf(view.turns)),
  );
  // Another page may show another version, which does not have the message.
  const edited = useWholeItem(
    thread.id,
    items.find(({ position }) => position === editedAt),
  );
  // It may be further up than the thread is read, also once that begins anew.
  const gap = useThreadView(open, (view) => (editedAt === null ? undefined : gapAt(view, editedAt)));
  useEffect(() => {
    if (editedAt !== null && gap !== undefined) {
      open.goTo(editedAt);
    }
  }, [open, editedAt, gap]);

  const { mutate: chooseVersion } = choose;
  const { mutate: forkFrom } = fork;
  const { mutate: leaveSummary } = goOnFromWhole;
  const { mutate: takeMessageBack } = takeBack;
  const { id: threadId } = thread;
  const givenHere = useGivenHere(given, threadId);
  // Asked only when something is pressed: no message is drawn anew because a turn begins or ends.
  const isWorking = useRef(working || isUnsure);
  useLayoutEffect(() => {
    isWorking.current = working || isUnsure;
  });
  const showVersion = (branchId: BranchId) => {
    onChoose();
    chooseVersion(branchId, { failed: SHOWN_HERE });
  };
  /** The same, for a dialog, which waits for it. */
  const showing = (branchId: BranchId) =>
    Effect.suspend(() => {
      onChoose();
      return choose.run(branchId);
    });
  const putBack = (message: Thread.WaitingMessage) => {
    takeMessageBack(message, {
      failed: SHOWN_HERE,
      onSuccess: () => {
        const back = draftAgain({ threadId, position: message.id }, message.content, givenHere);
        changeMessage({ store, name: draftIn(threadId) }, (since) => withWritten(back, since));
        sentHere.forget(threadId, new Set([message.content.sentAs ?? ""]));
      },
    });
  };
  const changes: MessageChanges = {
    versions,
    edit: setEditedAt,
    takeBack: putBack,
    whole:
      summaryAt === undefined
        ? undefined
        : {
            position: summaryAt,
            goOn: () => {
              onChoose();
              leaveSummary(undefined, { failed: SHOWN_HERE });
            },
          },
    fork: (position) => {
      forkFrom(
        { threadId, position },
        {
          failed: SHOWN_HERE,
          onSuccess: ({ id }) => {
            onOpenThread(id);
          },
        },
      );
    },
    choose: (branchId) => {
      if (isWorking.current) {
        // What the agent does is lost, so it is asked first; the rest can be taken back.
        setAsked({
          title: "Stop the agent?",
          description: "Only the version on screen continues. What the agent did so far stays in this one.",
          action: "Stop and switch",
          run: showing(branchId),
        });
      } else {
        showVersion(branchId);
      }
    },
  };

  // Somebody was led to words that only another version has.
  const wanted = useWanted(wantedInThread, threadId);
  const isRead = shown !== undefined;
  const missing = isRead && wanted?.branchId !== shown ? wanted?.branchId : undefined;
  const showMissing = useEffectEvent(showVersion);
  useEffect(() => {
    if (missing !== undefined && !working && !isUnsure) {
      showMissing(missing);
    }
  }, [missing, working, isUnsure]);
  const askedForWanted: Asked | undefined =
    missing === undefined || !working
      ? undefined
      : {
          title: "Stop the agent?",
          description: "This is in another version of the thread, and only the version on screen continues.",
          action: "Stop and show",
          run: showing(missing),
        };
  const asking = asked ?? askedForWanted;

  const last = waiting.findLast((message) => Thread.canTakeBack(message) && message.content.from === undefined);
  const gaps = useThreadView(open, (view) => view.gaps);
  const written = lastWritten(items, gaps);
  useCommands(
    {
      "message.edit":
        last === undefined && written === undefined
          ? undefined
          : () => {
              if (last !== undefined) {
                putBack(last);
              } else if (written !== undefined) {
                setEditedAt(written);
              }
            },
      "thread.fork":
        items.length === 0
          ? undefined
          : (called) => {
              forkWith(called);
            },
    },
    { when: isInSight },
  );

  /** With a message for the fork, that is sent there. */
  const forkWith = (called: Called | undefined) => {
    const text = called?.text ?? "";
    forkFrom(
      { threadId },
      {
        failed: SHOWN_HERE,
        onSuccess: (made) => {
          if (text !== "") {
            const first = {
              text,
              written: { document: documentOf(text), files: [] },
              after: items.at(-1)?.position ?? 0,
            };
            start(sendFirst(made, first).pipe(orTell("Couldn't send your message")));
          }
          onOpenThread(made.id);
        },
        onError: () => {
          called?.giveBack();
        },
      },
    );
  };

  // Until it is known which secrets the thread still has, one that was taken back would be given again.
  const isWaiting = given === undefined && edited?._tag === "User" && (edited.credentials ?? []).length > 0;
  const notes = [...(working ? ["Sending this stops the agent."] : []), ...(isTold ? [] : [KEPT])];
  const editing: Editing | undefined =
    editedAt === null || edited?._tag !== "User" || isWaiting
      ? undefined
      : {
          position: editedAt,
          draft: draftOf({ threadId, position: editedAt }, edited, givenHere),
          note: notes.length === 0 ? undefined : notes.join(" "),
          send: (message) =>
            Effect.map(edit.run({ position: editedAt, message }), () => {
              setEditedAt(null);
              setIsTold(true);
            }),
          cancel: () => {
            setEditedAt(null);
          },
        };
  return {
    changes,
    editing,
    /** What is asked before another version is shown, where that ends what the agent does. */
    asking: asking && {
      title: asking.title,
      description: asking.description,
      action: asking.action,
      confirm: () =>
        Effect.map(asking.run, () => {
          isConfirmed.current = true;
        }),
      close: () => {
        if (!isConfirmed.current && asked === undefined && wanted !== undefined) {
          wantedInThread.done(threadId, wanted);
        }
        isConfirmed.current = false;
        setAsked(undefined);
      },
    },
    troubles: [
      { title: "Couldn't edit the message", ...edit },
      { title: "Couldn't take back the message", ...takeBack },
      {
        title: "This message can't be edited",
        error: isWaiting ? givenError : null,
        reset: () => {
          setEditedAt(null);
        },
      },
      { title: "Couldn't show the other version", ...choose },
      { title: "Couldn't fork the thread", ...fork },
      { title: "Couldn't undo the summary", ...goOnFromWhole },
    ],
  };
}
