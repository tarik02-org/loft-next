import { ask } from "@loft/database/Store";
import type { Attachment } from "@loft/domain/Attachment";
import type { Citation } from "@loft/domain/Citation";
import { withLineComments } from "@loft/domain/LineComment";
import { mentionsIn } from "@loft/domain/Mention";
import type { ProjectId } from "@loft/domain/Project";
import { parseFragmentId } from "@loft/domain/Reference";
import * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";

import { GivenCredentials } from "../credentials/GivenCredentials.ts";
import { Attachments } from "../files/Attachments.ts";
import { answeredIn, isOfOthers, joined, outsidersIn, placeParty, REPORTED, restored } from "../history/Mark.ts";
import type { Mark } from "../history/Mark.ts";
import { MarkStore } from "../history/MarkStore.ts";
import { SpokenStore } from "../history/SpokenStore.ts";
import type { SpokenItem } from "../history/SpokenStore.ts";
import { ThreadInbox } from "../history/ThreadInbox.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import type { Stirring } from "../history/ThreadStore.ts";
import { canWake, isThrottled } from "../history/throttled.ts";
import { Projects } from "../projects/Projects.ts";
import { Mentioned } from "./Mentioned.ts";
import { makeMissed } from "./missed.ts";
import { filesOf, handedIn, messageOf, reportItemOf } from "./newMessage.ts";
import { makeSentMark } from "./sentMark.ts";
import type { HandedOn } from "./Forwards.ts";
import type { NewMessage, Reported } from "./Threads.ts";

/** What a message quotes that is not to be read again: it was handed on, or an earlier version has it. */
const quotedIn = (
  handed: HandedOn | undefined,
  text: string,
  threadId: Thread.ThreadId,
): { readonly citations?: ReadonlyArray<Citation> } => {
  const ids = new Set(mentionsIn(text).map(({ id }) => id));
  const citations = (handed?.citations ?? []).flatMap((citation) =>
    !ids.has(citation.id)
      ? []
      : [parseFragmentId(citation.id)?.threadId === threadId ? { ...citation, thread: null } : citation],
  );
  return citations.length === 0 ? {} : { citations };
};

const STIRS: Readonly<Record<NewMessage["source"], Stirring>> = {
  user: "person",
  outside: "message",
  report: "message",
  agent: "message",
  automation: "message",
  answer: "message",
  subagent: "result",
  call: "result",
  event: "woke",
  restart: "goingOn",
  loft: "goingOn",
};

/** Puts a message before the agent of a thread, with all that comes with it. Within a transaction. */
export const makePosting = Effect.fn("makePosting")(function* () {
  const store = yield* ThreadStore;
  const marks = yield* MarkStore;
  const inbox = yield* ThreadInbox;
  const spoken = yield* SpokenStore;
  const mentioned = yield* Mentioned;
  const projects = yield* Projects;
  const attachments = yield* Attachments;
  const given = yield* GivenCredentials;
  const { bringReports, bringOutcomes, outcomesFor } = yield* makeMissed();

  const sentMark = yield* makeSentMark();
  /** That of what a thread hears of others whom its agent had asked. */
  const answered = Effect.fnUntraced(function* (from: Thread.ThreadId) {
    return answeredIn(restored(yield* ask(marks.of({ threadId: from }))));
  });
  /** Whose word from outside comes with a message, and what level. */
  const markOf = Effect.fnUntraced(function* (id: Thread.ThreadId, message: NewMessage) {
    const at = (place: Thread.MessagePlace | undefined) => (place === undefined ? null : [placeParty(id, place)]);
    switch (message.source) {
      case "user":
        return joined([message.through === undefined ? null : [message.through], at(message.place)]);
      case "outside":
        return [message.access];
      // The one place where the ceiling of others ends without a word of the person in the thread: they have said in the
      // rules of a place that its reports go to this project. Whoever wrote them has a hand in nothing here.
      case "report":
        return REPORTED;
      case "agent":
        return yield* sentMark(message.sender, id, message.begins, message.by === undefined);
      case "subagent":
        return yield* answered(message.report.threadId);
      case "call":
        return yield* ask(marks.of({ threadId: id, callId: message.outcome.callId }));
      case "automation":
        return joined([message.ceiling, at(message.place)]);
      case "event":
      case "answer":
        return message.ceiling;
      // It goes on with what was, and so with whose word that was.
      case "restart":
      case "loft":
        return null;
    }
  });

  const put = Effect.fnUntraced(function* (
    thread: Pick<Thread.Thread, "id" | "projectId">,
    message: Thread.MessageItem,
    {
      source,
      key,
      script,
      begins,
      isQuiet = false,
      ceiling,
    }: Pick<NewMessage, "source" | "key" | "script" | "begins" | "isQuiet"> & { readonly ceiling: Mark | null },
  ) {
    const isLater =
      begins !== true &&
      (isThrottled(message) ||
        (source === "agent" && ceiling !== null) ||
        (source === "subagent" && isOfOthers(ceiling)));
    const outcomes = source === "user" || (source === "agent" && canWake(message)) ? yield* outcomesFor(thread.id) : [];
    const isNew = yield* ask(inbox.add(thread.id, message, key ?? null, { script, isThrottled: isLater, ceiling }));
    if (isNew && isLater) {
      // One at rest is as it was until its agent has something to tell.
      yield* ask(store.stirIfWorking(thread.id));
    } else if (isNew) {
      const isResult = (source === "call" || source === "subagent") && !Thread.isSilence(message);
      // One that a person settled while its agent works stays so.
      if (isResult && (yield* ask(store.standing([thread.id])))[0]?.is !== "working") {
        yield* projects.comeBack(thread.id);
      }
      const isAsked = source === "agent" && message._tag === "User" && message.by !== undefined;
      yield* ask(
        store.stir(thread.id, isQuiet || Thread.isSilence(message) ? "woke" : isAsked ? "asked" : STIRS[source]),
      );
    }
    yield* bringOutcomes(thread.id, outcomes);
    if (source === "user") {
      yield* bringReports(thread.id);
      yield* projects.touch(thread.projectId);
    }
    if ((source === "automation" || source === "report") && !isQuiet) {
      yield* projects.reopen(thread.projectId);
    }
    return isNew;
  });

  /** Its agent hears of it once the words are there: `speaking.ts`. */
  const keepSpoken = Effect.fnUntraced(function* (
    thread: Pick<Thread.Thread, "id" | "projectId">,
    message: SpokenItem,
    key: string | undefined,
    ceiling: Mark | null,
  ) {
    // What is chosen for the next one is not for this one, which may still wait then.
    const chosen = (yield* ask(store.meta(thread.id)))?.speechModel;
    yield* ask(spoken.add(thread.id, message, key ?? null, ceiling, chosen));
    yield* ask(store.touch(thread.id));
    yield* projects.touch(thread.projectId);
    return true;
  });

  /** Files are the project's from the moment they are sent; one of another project is refused. */
  const claim = (message: NewMessage, projectId: ProjectId) => attachments.claim(filesOf(message), projectId);
  const postWith = Effect.fnUntraced(function* (
    thread: Pick<Thread.Thread, "id" | "projectId">,
    message: NewMessage,
    files: ReadonlyArray<Attachment>,
  ) {
    const sent = messageOf(message, files);
    const text = sent._tag === "User" ? sent.text : "";
    // What the person only passes on is not their word, but what they say of it is.
    const own = sent._tag === "User" && sent.forwarded !== undefined ? (sent.forwarded.note ?? "") : text;
    const { citations: quoted = [] } = quotedIn(handedIn(message), own, thread.id);
    const written = withLineComments(own, message.source === "user" ? message.lineComments : []);
    const citations = [
      ...quoted,
      ...(message.source === "user" ? yield* mentioned.citations(thread.id, written, quoted) : []),
    ];
    const folders = message.source === "user" ? (message.folders ?? []) : [];
    const lineComments =
      message.source === "user" ? yield* mentioned.lineComments(thread.projectId, message.lineComments ?? []) : [];
    let tickets: ReadonlyArray<Thread.MessageTicket> = [];
    if (message.source === "user") {
      // Before its credentials, as it may bring the project into a zone, which has to have them too. And only of what the
      // person wrote: links in a capture are others' words.
      yield* mentioned.bring(thread, written, quoted);
      tickets = yield* mentioned.places(thread, { folders, files });
    }
    const credentials = yield* given.give(thread, (message.source === "user" ? message.credentials : undefined) ?? []);
    const ceiling = yield* markOf(thread.id, message);
    if (sent._tag !== "User") {
      const item = sent._tag === "Report" ? { ...sent, ...quotedIn(handedIn(message), sent.text, thread.id) } : sent;
      return yield* put(thread, item, { ...message, ceiling });
    }
    const item = {
      ...sent,
      ...(citations.length === 0 ? {} : { citations }),
      ...(lineComments.length === 0 ? {} : { lineComments }),
      ...(folders.length === 0 ? {} : { folders: folders.map(({ seen: _seen, ...folder }) => folder) }),
      ...(tickets.length === 0 ? {} : { tickets }),
      ...(credentials.length === 0 ? {} : { credentials }),
    };
    const { recording } = sent;
    return yield* recording === undefined
      ? put(thread, item, { ...message, ceiling })
      : keepSpoken(thread, { ...item, recording }, message.key, ceiling);
  });

  /** Whether it is a program outside that is told what is wrong with a message, or an agent with one behind it. */
  const isForOutside = Effect.fnUntraced(function* (message: NewMessage) {
    return (
      message.source === "outside" ||
      message.source === "report" ||
      (message.source === "agent" && outsidersIn(yield* ask(marks.of(message.sender))) !== null)
    );
  });

  return {
    put,
    /** Whether a person's message with this key has come before. */
    hasCome: (id: Thread.ThreadId, key: string) =>
      Effect.flatMap(ask(inbox.has(id, key)), (has) => (has ? Effect.succeed(true) : ask(spoken.has(id, key)))),
    claim,
    /** An answer that no agent is woken for, with its files. */
    reportFor: Effect.fnUntraced(function* (thread: Pick<Thread.Thread, "id" | "projectId">, report: Reported) {
      const files = yield* claim({ source: "subagent", report }, thread.projectId);
      const item = reportItemOf(report, files);
      return { ...item, ...quotedIn(report.handed, item.text, thread.id) };
    }),
    /** With the files that were claimed for it. */
    postWith,
    answered,
    post: (thread: Pick<Thread.Thread, "id" | "projectId">, message: NewMessage) =>
      Effect.flatMap(claim(message, thread.projectId), (files) => postWith(thread, message, files)),
    isForOutside,
  };
});
