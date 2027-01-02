import { makeMoment } from "@loft/database/Moment";
import { ask } from "@loft/database/Store";
import type { Attachment } from "@loft/domain/Attachment";
import { wakeLimitsIn } from "@loft/domain/Settings";
import { withLineComments } from "@loft/domain/LineComment";
import { mentionsIn } from "@loft/domain/Mention";
import { writerOf } from "@loft/domain/Speaker";
import type * as Thread from "@loft/domain/Thread";
import type { Spoken } from "@loft/plugin/server/Told";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { AgentStore } from "../agents/AgentStore.ts";
import type { Access } from "../access/Access.ts";
import type { Catalog } from "../catalog/Catalog.ts";
import { instructionsOf } from "../context/part.ts";
import type { Engines } from "../engines/Engines.ts";
import type { ComputerStore } from "../environments/ComputerStore.ts";
import { makeImages } from "../environments/fileTools.ts";
import { allowedFrom, HOUR } from "../events/wakeLimits.ts";
import { pathsOf } from "../files/attachmentPaths.ts";
import { Attachments } from "../files/Attachments.ts";
import { shownImages } from "../files/shownImages.ts";
import { History } from "../history/History.ts";
import { canJoin, isOfSame, placesIn, outsidersIn, saidTo } from "../history/Mark.ts";
import type { Mark } from "../history/Mark.ts";
import { MarkStore } from "../history/MarkStore.ts";
import type { WaitingMessage } from "../history/ThreadInbox.ts";
import { pending, ThreadInbox, triedKey } from "../history/ThreadInbox.ts";
import { aroundMessage, canWake, isFromOutside, isNewWord } from "../history/throttled.ts";
import { renderSayFirst } from "../history/render/automation.ts";
import { boundaryOf, renderMessage } from "../history/render/message.ts";
import { imageNumbers } from "../history/render/spokenOf.ts";
import type { Machines } from "../machines/Machines.ts";
import type { MachineTemplates } from "../machines/MachineTemplates.ts";
import type { ThreadMeta } from "../history/ThreadStore.ts";
import { Projects } from "../projects/Projects.ts";
import { Providers } from "../providers/Providers.ts";
import { Skills } from "../skills/Skills.ts";
import { agentsIn } from "../threads/chosenAgent.ts";
import { Threads } from "../threads/Threads.ts";
import { workingWith } from "../threads/workingWith.ts";
import { isAfterEnd, STOPPED_AGAIN } from "../history/stoppedAgain.ts";
import type { AgentSession } from "./AgentSessions.ts";
import { describeComputers } from "./computersTold.ts";
import { describeMade } from "./createEnvironmentTool.ts";
import { isEmpty } from "./LeftCalls.ts";
import { instructionParts } from "./prompt.ts";
import { roleOf } from "./role.ts";

const spokenIn = (messages: ReadonlyArray<Thread.MessageItem>): Spoken => {
  const written = messages.flatMap((message) => (message._tag === "User" ? [message] : []));
  return {
    writers: written.flatMap(({ writer, forwarded }) => [writer, forwarded?.writer].filter((one) => one !== undefined)),
    mentions: written
      .filter((message) => !isFromOutside(message))
      .flatMap(({ text, forwarded, lineComments }) =>
        mentionsIn(withLineComments(forwarded === undefined ? text : (forwarded.note ?? ""), lineComments)),
      ),
  };
};

const isCounted = ({ message, isThrottled }: WaitingMessage) => isThrottled && isFromOutside(message);

/**
 * Which messages go with a turn. Nobody outside gets into one that is without them: it would keep the agent from what the
 * person began. And what the person writes in a service waits for the end of one that somebody else has a hand in: there
 * it would be answered with no more than they may, and their answer with all that the person may.
 */
const goingWith =
  ({ id, levelChosenAt }: ThreadMeta, mark: Mark | null, isRunning: boolean, starts: boolean) =>
  ({ isThrottled, ceiling, message }: WaitingMessage): boolean => {
    if (isThrottled) {
      if (starts && !canWake(message)) {
        return ceiling === null || isOfSame(ceiling, mark);
      }
      return canJoin(mark, saidTo(mark, { ceiling, isNewWord: isNewWord(message) }), levelChosenAt);
    }
    const isPersonsFromPlace =
      message._tag === "User" && writerOf(message) === "person" && placesIn(id, ceiling).length > 0;
    return !(isPersonsFromPlace && isRunning && outsidersIn(mark) !== null);
  };

const NO_PATHS: ReturnType<typeof pathsOf> = new Map();
/** What the model is shown of a message: what was sent with it or with an answer, or what a call came to that it went on without. */
const picturesOf = (message: Thread.MessageItem): ReadonlyArray<Attachment> =>
  message._tag === "User" || message._tag === "Report"
    ? (message.attachments ?? [])
    : message._tag === "Outcome"
      ? (message.images ?? [])
      : [];
/** Whether a person wrote it in Loft, who sees there what the agent says. In a chat they hear only its replies. */
const isPersonsHere = (message: Thread.MessageItem): boolean =>
  message._tag === "User" && writerOf(message) === "person" && message.via === undefined;
const hasFiles = (message: Thread.MessageItem) => "attachments" in message && (message.attachments ?? []).length > 0;

/** What a session has to do to be prepared, and what else to be handed messages. */
type Preparable = Pick<AgentSession, "lease" | "setHasEnvironments" | "choose" | "configure" | "equip" | "recovery"> & {
  readonly context: Pick<AgentSession["context"], "instructed">;
};
export interface Addressed
  extends
    Omit<Preparable, "context">,
    Pick<AgentSession, "called" | "givenBack" | "missed" | "settled" | "submit" | "sumUpFirst" | "untold"> {
  readonly engine: { readonly can: Pick<AgentSession["engine"]["can"], "steer"> };
  readonly calls: Pick<AgentSession["calls"], "heard">;
  readonly context: Pick<AgentSession["context"], "instructed" | "news">;
}

/** How what waits for an agent comes to its session. */
export const makeDelivery = Effect.fn("makeDelivery")(function* () {
  const threads = yield* Threads;
  const inbox = yield* ThreadInbox;
  const marks = yield* MarkStore;
  const providers = yield* Providers;
  const projects = yield* Projects;
  const attachments = yield* Attachments;
  const imageProcessor = yield* makeImages();
  const history = yield* History;
  const skills = yield* Skills;
  const services = yield* Effect.context<
    Access | AgentStore | Catalog | ComputerStore | Engines | Machines | MachineTemplates | Projects | Threads
  >();

  /** What this process has asked itself, which may try again with another session. */
  const askedHere = new Set<string>();

  const prepareNow = Effect.fnUntraced(function* (id: Thread.ThreadId, session: Preparable) {
    const thread = yield* threads.meta(id);
    const { model, effort, projectId } = thread;
    const { news, ...told } = yield* session.equip;
    const equipped = yield* projects.equipped(projectId, id);
    session.setHasEnvironments(equipped.environments.length > 0);
    const role = roleOf(thread);
    const parts = instructionParts(equipped, {
      ...role,
      ...told,
      agents: role.isSubagent ? [] : yield* agentsIn(equipped).pipe(Effect.provideContext(services)),
      skills: yield* skills.offered(projectId, id),
      made: yield* describeMade(projectId, equipped).pipe(Effect.provideContext(services)),
      computers: yield* describeComputers(equipped.environments).pipe(Effect.provideContext(services)),
    });
    const { settings, setup } = yield* Effect.provideContext(workingWith(thread), services);
    const applied = yield* session.configure({
      ...settings,
      managesRetries: true,
      instructions: instructionsOf(parts),
    });
    // One that works goes on as it is, and so does what steers it.
    if (applied === "later" && (yield* history.lastTurn(id)) !== "running") {
      return { isStale: true, news, thread };
    }
    if (applied === "now") {
      yield* session.context.instructed(parts);
    }
    yield* session.choose({ model, effort, setup, ...(settings.speed === undefined ? {} : { speed: settings.speed }) });
    return { isStale: false, news, thread };
  });
  /** Has the session work as the thread is set now, and answers whether it has to be opened again first for that. */
  const prepare = Effect.fnUntraced(function* (id: Thread.ThreadId, session: Preparable) {
    // It may take as long as the calls that an earlier process left, and settings change meanwhile.
    yield* session.recovery;
    return yield* makeMoment().within(prepareNow(id, session));
  });

  /** For a turn that goes on: without those from outside that are more than the settings allow, which wait for its end. */
  const inTime = Effect.fnUntraced(function* (thread: ThreadMeta, all: ReadonlyArray<WaitingMessage>) {
    if (!all.some(isCounted)) {
      return all;
    }
    const limits = wakeLimitsIn(yield* projects.settingsOf(thread));
    const now = yield* Clock.currentTimeMillis;
    const before = [...(yield* ask(inbox.wokeAt(thread.id, now - HOUR, Math.max(limits.perMinute, limits.perHour))))];
    return all.filter((one) => {
      if (!isCounted(one)) {
        return true;
      }
      const isAllowed = allowedFrom(before, limits) <= now;
      if (isAllowed) {
        before.unshift(now);
      }
      return isAllowed;
    });
  });

  /** Sums the conversation up, if that was not done since anybody said anything. Answers whether a message still waits. */
  const sumUpBefore = Effect.fnUntraced(function* (
    id: Thread.ThreadId,
    session: Pick<Addressed, "lease" | "sumUpFirst">,
    { id: messageId }: WaitingMessage,
    isStopped: () => boolean,
  ) {
    const last = (yield* history.spokenAt(id, Number.MAX_SAFE_INTEGER))?.position;
    const isDone =
      last === undefined || (yield* history.itemsAfter(id, last)).some(({ content }) => content._tag === "Compaction");
    if (isDone) {
      return true;
    }
    if (isStopped()) {
      return false;
    }
    yield* session.lease.check;
    yield* session.sumUpFirst.pipe(
      // Its agent gets the message with the whole conversation then.
      Effect.catchTag("EngineFailed", (error) =>
        Effect.logWarning("A conversation was not summed up before a message", { error }),
      ),
    );
    return (yield* pending(inbox, id)).some((one) => one.id === messageId && !one.isHeld);
  });

  /** Hands over what waits. Answers whether the session has to be opened again first, for what was changed. */
  const deliver = Effect.fn("AgentRunner.deliver")(function* (
    id: Thread.ThreadId,
    session: Addressed,
    /** Whether a person has stopped the agent since this began. */
    isStopped: () => boolean,
  ) {
    const { guarded: write } = session.lease;
    const moment = makeMoment();
    // What an earlier process left may ask for something too, which nobody wakes the thread for.
    yield* session.recovery;
    const waited = new Set((yield* pending(inbox, id)).map((message) => message.id));
    const { isStale, news: ofEquipment, thread } = yield* moment.within(prepareNow(id, session));
    if (isStale) {
      return true;
    }
    if (isStopped()) {
      return false;
    }
    const { projectId, model } = thread;
    /** Asked for only if a message has files, and once then. */
    const filePaths = yield* Effect.cached(Effect.map(attachments.list(projectId), pathsOf));
    // The session is prepared for those that waited before. One that came meanwhile may be from after a change of settings
    // that this knows nothing of: it has a run of its own, which prepares for it.
    const all = (yield* pending(inbox, id)).filter((one) => waited.has(one.id));
    // What may not begin a turn goes with one that is there, or with a message that begins one.
    const isBegun = all.some(({ isThrottled }) => !isThrottled);
    const going = yield* ask(marks.going(id));
    const { isRunning } = going;
    const isTurn = isBegun || isRunning;
    const mark = isTurn ? going.mark : null;
    const starter = all.find((one) => !one.isThrottled && !isEmpty(one.message));
    const isMine = goingWith(thread, mark, isRunning, !isRunning && starter?.message._tag === "User");
    const mine = all.filter(isMine);
    if (isTurn) {
      // The others that were to go with a message wait for a turn of their own now. What begins one does anyway.
      const apart = all.filter((one) => one.isThrottled && !isMine(one)).map((one) => one.id);
      if (apart.length > 0) {
        yield* write(inbox.part(apart));
      }
    }
    const due = isBegun ? mine : isTurn ? yield* inTime(thread, mine) : [];
    const written = due.findLast(({ message }) => message._tag === "User" && writerOf(message) === "person");
    if (!isRunning && written?.message._tag === "User" && written.message.sumUpFirst === true) {
      const isWaiting = yield* sumUpBefore(id, session, written, isStopped);
      moment.pass();
      if (!isWaiting) {
        return false;
      }
    }
    // A harness may answer each submission separately, even when both were waiting at the start.
    const first = due.find((one) => !one.isThrottled && !isEmpty(one.message));
    const notes = first === undefined ? [] : due.filter(({ message }) => !canWake(message));
    for (const waiting of due) {
      const { id: messageId, message, hasOthers } = waiting;
      if (!canWake(message) && (first !== undefined || !isRunning || !session.engine.can.steer)) {
        continue;
      }
      const attaches = waiting === first && notes.length > 0;
      if (attaches) {
        yield* write(
          inbox.attachNotes(
            messageId,
            notes.map((one) => one.id),
          ),
        );
      }
      const { before, after } = aroundMessage(hasOthers || attaches ? yield* ask(inbox.toldWith(messageId)) : []);
      const together = [...before, { id: messageId, message }, ...after];
      // The message may have waited for longer than files are kept.
      const { images, undecodable } = yield* shownImages(
        attachments,
        imageProcessor,
        together.flatMap((one) => picturesOf(one.message)),
      );
      const paths = together.some((one) => hasFiles(one.message)) || undecodable.size > 0 ? yield* filePaths : NO_PATHS;
      const own = together
        .filter((one) => !isEmpty(one.message))
        .map((one) =>
          renderMessage(one.message, {
            boundary: boundaryOf(one.id),
            inbox: one.id,
            paths,
            images: imageNumbers(images),
            undecodable,
          }),
        );
      if (!session.engine.can.steer) {
        yield* session.settled;
        moment.pass();
      }
      const { news, missed, called, changed, context } = yield* moment.within(
        Effect.gen(function* () {
          const untold = yield* session.untold;
          const isSaid = own.length > 0 || untold !== undefined;
          return {
            news: untold,
            missed: isSaid ? yield* session.missed : undefined,
            called: yield* session.called(message),
            // Nothing if it was told with the message before this one.
            changed: own.length === 0 ? undefined : yield* ofEquipment,
            context: isSaid ? yield* session.context.news(spokenIn(together.map((one) => one.message))) : undefined,
          };
        }),
      );
      const text = [
        // It came before the message.
        ...(missed === undefined ? [] : [missed.text]),
        ...own,
        ...(isRunning && session.engine.can.steer && isPersonsHere(message) ? [renderSayFirst()] : []),
        ...(called === undefined ? [] : [called.text]),
        ...(changed === undefined ? [] : [changed]),
        ...(context?.text === undefined ? [] : [context.text]),
        ...(news === undefined ? [] : [news.text]),
      ].join("\n\n");
      // It may have been told with the message before this one what it was to be woken for.
      if (isCounted(waiting)) {
        // Now, and not once the engine has taken it: that may be long after, and more would come meanwhile.
        yield* write(inbox.setWoke(messageId, yield* Clock.currentTimeMillis));
      }
      if (isStopped()) {
        return false;
      }
      if (text !== "") {
        session.givenBack.delete(messageId);
        // Taken may arrive during submit, or after the server has restarted.
        if (context?.instructions !== undefined || waiting.hasInstructions) {
          yield* write(inbox.setInstructions(messageId, context?.instructions ?? null));
        }
        yield* session.lease.check;
        if (isStopped()) {
          return false;
        }
        if (isAfterEnd(message) && !askedHere.has(messageId)) {
          // Some engines say only after the model was asked that they have a message. Without this nobody would know of a
          // request that has ended the server by then, and it would be made again and again.
          if (!(yield* write(inbox.withhold(id, triedKey(messageId))))) {
            yield* write(
              Effect.andThen(
                inbox.discard(messageId),
                Effect.andThen(history.giveUp(id), history.note(id, { _tag: "Failure", text: STOPPED_AGAIN })),
              ),
            );
            return false;
          }
          askedHere.add(messageId);
        }
        yield* session.submit({
          id: messageId,
          text,
          images: images.map(({ mimeType, bytes }) => ({ mimeType, bytes })),
        });
        if (session.engine.can.steer) {
          // Only now, so that the step that ends for it is followed by the message.
          yield* session.calls.heard(waiting);
        }
        yield* providers.used(model, id);
        moment.pass();
      }
      yield* write(
        Effect.gen(function* () {
          yield* missed?.told ?? Effect.void;
          yield* news?.told ?? Effect.void;
          yield* called?.told ?? Effect.void;
          yield* context?.told ?? Effect.void;
          yield* inbox.setDelivered(messageId);
        }),
      );
      if (session.givenBack.has(messageId)) {
        // Its agent was stopped since the engine got it.
        yield* write(inbox.giveBack(id, messageId));
      }
    }
    return false;
  });

  return { prepare, deliver };
});
export type Delivery = Effect.Success<ReturnType<typeof makeDelivery>>;
