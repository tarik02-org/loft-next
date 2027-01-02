import type { CallId } from "@loft/domain/CallId";
import { showHidden } from "@loft/domain/hiddenText";
import { inWords } from "@loft/domain/providerWords";
import { FINISH_TOOL, ownCall } from "@loft/domain/OwnTool";
import { isSentOut } from "@loft/domain/replies";
import { looseFiles } from "@loft/domain/Citation";
import { byUrgency, isByApprover, isLeave } from "@loft/domain/Request";
import type { Request } from "@loft/domain/Request";
import type { ThreadLook } from "@loft/domain/ThreadView";
import type * as Thread from "@loft/domain/Thread";
import * as Elapsed from "@loft/utils/Elapsed";
import { endedOf } from "@loft/utils/unfinishedMarkdown";

import type { Entry, Message, Shown, Woken } from "#/timeline/entry.ts";
import { changedFiles } from "#/timeline/changedFiles.ts";
import { endsTurn } from "#/timeline/folds.ts";
import { deedOf, opensByItself, sightOf } from "#/timeline/inSight.ts";
import type { Sight } from "#/timeline/inSight.ts";
import type { PendingRow } from "#/timeline/pendingPlace.ts";
import { isByItself } from "#/timeline/pluginCalls.ts";
import { goesOnNow } from "#/timeline/row.ts";
import type { QuietTurn } from "#/timeline/quiet.ts";
import type { Expanded, Row, RowOf, TimelineInput, Work, WorkUnder } from "#/timeline/row.ts";
import type { Mail } from "#/timeline/mail.ts";
import { tookOf } from "#/timeline/rowWords.ts";
import { groupSummary, sameKind } from "#/timeline/toolLabels.ts";
import * as RowId from "#/timeline/rowId.ts";

// What of a turn is folded, and what stands together.

type UserItem = Extract<Thread.ItemContent, { readonly _tag: "User" }>;

/**
 * Without rows that say what stands elsewhere: why a run failed, if that is said below the conversation, and errors that
 * came again and again as the same was tried, whatever numbers a service puts beside its words. Those that somebody was
 * led to are there.
 */
export function eachReasonOnce(
  rows: ReadonlyArray<Row>,
  saidBelow: string | undefined,
  expanded: Expanded,
): ReadonlyArray<Row> {
  const isLeftOut = (row: Row, index: number): boolean => {
    const next = rows[index + 1];
    return (
      row.kind === "error" &&
      !expanded.has(row.id) &&
      (row.id === saidBelow || (next?.kind === "error" && inWords(next.text) === inWords(row.text)))
    );
  };
  return rows.some(isLeftOut) ? rows.filter((row, index) => !isLeftOut(row, index)) : rows;
}

const endedOutcomeOf = (
  row: Row,
): { readonly callId: CallId; readonly state: "done" | "failed" | "stopped" } | undefined => {
  if (row.kind !== "note" || row.item?.content._tag !== "Outcome") {
    return undefined;
  }
  const { callId, state, byPerson, byAccess } = row.item.content;
  if (byPerson !== undefined || byAccess !== undefined) {
    return undefined;
  }
  return state === "done" || state === "failed" || state === "stopped" ? { callId, state } : undefined;
};

const trailingCallOf = (row: Row): Work | undefined => {
  const work = row.kind === "work" ? row.work : row.kind === "work-group" ? row.works.at(-1) : undefined;
  if (work?.content._tag !== "Call") {
    return undefined;
  }
  return work.answered?.some(({ answer }) => isByApprover(answer)) === true ? undefined : work;
};

/**
 * Without outcome notes that stand right after the row of their own call with nothing shown in between: that row
 * already displays the title and final status.
 */
export function withoutAdjacentOutcomes(rows: ReadonlyArray<Row>): ReadonlyArray<Row> {
  const dropped = new Set<number>();
  let lastCall: Work | undefined;
  let hasBelow = false;

  for (const [index, row] of rows.entries()) {
    if (row.kind === "turn-fold" || row.kind === "working") {
      if (hasBelow) {
        hasBelow = false;
        lastCall = undefined;
      }
      if (row.place === "below") {
        hasBelow = true;
      } else if (row.place === "above") {
        lastCall = undefined;
      }
      continue;
    }

    if (hasBelow && endsTurn(row)) {
      hasBelow = false;
      lastCall = undefined;
    }

    const ended = endedOutcomeOf(row);
    if (
      ended !== undefined &&
      lastCall !== undefined &&
      lastCall.content._tag === "Call" &&
      lastCall.content.call.callId === ended.callId &&
      lastCall.status === ended.state
    ) {
      dropped.add(index);
      lastCall = undefined;
      continue;
    }

    lastCall = trailingCallOf(row);
  }

  return dropped.size === 0 ? rows : rows.filter((_, index) => !dropped.has(index));
}

const THINKING = { kind: "thinking", label: "Thinking", icon: "brain" } as const;
const SUMMING_UP = { kind: "thinking", label: "Compacting the thread", icon: "bot" } as const;
const STARTING = { kind: "thinking", label: "Starting the agent", icon: "bot" } as const;

const WRITING: Row = {
  kind: "thinking",
  id: RowId.ACTIVITY,
  label: "Writing",
  icon: "pencil",
  expanded: false,
  holds: [],
};

/**
 * While the thread waits until its conversation is summed up, which may take a model some time, or until its agent can
 * begin: the line for what goes on now says that. Without one it has its own, at the end.
 */
function withSumming(rows: ReadonlyArray<Row>, { live, running }: Pending) {
  const now = rows.findLast(goesOnNow);
  const isStarting = live.summingUpSince === undefined;
  const since = live.summingUpSince ?? live.startingSince;
  if (since === undefined || (isStarting && !running)) {
    return rows;
  }
  if (now === undefined && isStarting) {
    return [...rows, { ...STARTING, id: RowId.ACTIVITY, since, expanded: false, holds: [] }];
  }
  if (now === undefined) {
    const own: Row = { ...SUMMING_UP, id: RowId.SUMMING_UP, since, isToStop: !running, expanded: false, holds: [] };
    return [...rows, own];
  }
  const { id, groupId, expanded, holds } = now;
  const summing: Row = {
    ...(isStarting ? STARTING : SUMMING_UP),
    id,
    since,
    ...(groupId === undefined ? {} : { groupId }),
    expanded,
    holds,
  };
  return rows.map((row) => (row === now ? summing : row));
}

/** With messages that no agent has taken yet, at the end right above the composer. */
export const withSent = (rows: ReadonlyArray<Row>, sent: ReadonlyArray<Row>): ReadonlyArray<Row> => [...rows, ...sent];

/**
 * With all that is not in the conversation yet. What goes with a message is above that, where its note comes: a handover,
 * and updated instructions. It is at the very end before there is such a message.
 */
export function withPending(rows: ReadonlyArray<Row>, pending: Pending): ReadonlyArray<Row> {
  const { sent, coming, live } = pending;
  const ids = new Set(sent.map(({ id }) => id));
  const rowsAbove = (id: string | undefined) => coming.flatMap(({ row, above }) => (above === id ? [row] : []));
  const comes = [
    ...sent.flatMap((message) => rowsAbove(message.id).concat(message)),
    ...coming.flatMap(({ row, above }) => (above !== undefined && ids.has(above) ? [] : [row])),
  ];

  if (pending.running && live.retry !== undefined) {
    const now = rows.findLast(goesOnNow);
    const retry: Row =
      now === undefined
        ? { ...THINKING, id: RowId.ACTIVITY, retry: live.retry, expanded: false, holds: [] }
        : { ...now, retry: live.retry };
    const waiting = now === undefined ? [...rows, retry] : rows.map((row) => (row === now ? retry : row));
    return [...waiting, ...comes];
  }

  return comes.length === 0 && live.summingUpSince === undefined && live.startingSince === undefined
    ? rows
    : withSumming(withSent(rows, comes), pending);
}

/** With the line of a silent model from the press on, also before the server tells of its turn. */
export const withWait = (
  rows: ReadonlyArray<Row>,
  sent: Pick<RowOf<"user">, "id" | "at"> | undefined,
): ReadonlyArray<Row> =>
  sent === undefined || rows.some(goesOnNow)
    ? rows
    : [
        ...rows,
        {
          ...THINKING,
          id: RowId.ACTIVITY,
          since: sent.at,
          asked: sent.id,
          isJustAsked: true,
          expanded: false,
          holds: [],
        },
      ];

/** What waits for the person, as rows: last what an agent does not go on without. */
export const askedRows = (
  requests: ReadonlyArray<Request>,
  children: ReadonlyArray<Pick<Thread.Thread, "id" | "title">>,
): ReadonlyArray<RowOf<"request">> => {
  const waiting = requests.filter(({ answer }) => answer === null);
  return byUrgency(waiting.toReversed())
    .toReversed()
    .map((request) => ({
      kind: "request",
      id: request.id,
      request,
      by: children.find(({ id }) => id === request.threadId)?.title,
    }));
};

/** With what waits for the person at the very end, where they come to it, and not at the calls. */
export const withAsked = (rows: ReadonlyArray<Row>, asked: ReadonlyArray<RowOf<"request">>): ReadonlyArray<Row> =>
  asked.length === 0 ? rows : [...rows.filter(({ kind }) => kind !== "request"), ...asked];

interface Pending {
  /** Messages that no agent has taken yet. */
  readonly sent: ReadonlyArray<Row>;
  /** What goes with one of them, or with the next one. */
  readonly coming: ReadonlyArray<PendingRow>;
  readonly live: Thread.Live;
  readonly running: boolean;
}

/** As the agent was told of it. */
const requestText = ({ cause, headers, body, isCut }: Thread.OutsideRequest) =>
  cause === undefined
    ? [
        `headers: ${JSON.stringify(headers)}`,
        isCut ? `The body starts like this. The attachment has all of it: ${body}` : `body: ${body.trim()}`,
      ].join("\n")
    : body.trim();

/** The request that an automation sent a message for, as a row shows it. */
export const requestIn = (content: Thread.ItemContent): string | undefined =>
  content._tag === "User" && content.request !== undefined ? requestText(content.request) : undefined;

const userRow = (
  { id, at, item, steer }: Pick<RowOf<"user">, "id" | "at" | "item" | "steer">,
  {
    text,
    from,
    by,
    access,
    writer,
    report,
    request,
    attachments = [],
    captures = [],
    citations = [],
    lineComments = [],
    folders = [],
    credentials = [],
    recording,
  }: UserItem,
): RowOf<"user"> => ({
  kind: "user",
  id,
  at,
  item,
  text,
  recording,
  files: looseFiles({ attachments, captures, citations }).filter(({ id: file }) => file !== recording?.attachmentId),
  lineComments,
  folders,
  credentials,
  captures: captures.map((capture) => ({
    ...capture,
    files: attachments.filter(({ id: file }) => capture.attachmentIds.includes(file)),
  })),
  fromAgent: from === "agent",
  by,
  access: from === "outside" && writer === undefined && report === undefined ? (access ?? "") : undefined,
  writer,
  isReport: report !== undefined,
  isAutomatic: from === "automation",
  request: request === undefined ? undefined : requestText(request),
  steer,
});

/** Those that no agent has taken. Each goes by the same name as where it was sent from. */
export function waitingRows(
  messages: ReadonlyArray<Thread.WaitingMessage>,
  isAtWork: boolean,
): ReadonlyArray<RowOf<"user">> {
  const first = messages.find(({ isHeld }) => isHeld === undefined);
  return messages.map((message) => {
    const { id, at, content, isHeld } = message;
    const name = content.sentAs ?? RowId.sent(id);
    // As it is once it is taken, or it would change its shape then: the first one begins a turn, unless there is one.
    const steer = isHeld === undefined && (isAtWork || message !== first);
    return { ...userRow({ id: name, at, item: undefined, steer }, content), waits: message };
  });
}

const promptRows = (
  item: Thread.ItemHead | undefined,
  mail: Mail | undefined,
  steer: boolean,
  { expanded, look }: View,
): ReadonlyArray<Row> => {
  if (item?.content._tag !== "User") {
    return [];
  }
  const { note, text } = item.content;
  const id = RowId.item(item.position);
  // It is for the agent, and people see in a line that it was told.
  return note === undefined
    ? [
        {
          ...userRow({ id, at: item.createdAt, item, steer }, item.content),
          ...(mail && { mail: mailNow(mail, look) }),
        },
      ]
    : [{ kind: "note", id, at: item.createdAt, label: showHidden(note), text, item, expanded: expanded.has(id) }];
};

const wokenRow = ({ id, at, happening, item, index }: Woken, expanded: Expanded): Row => ({
  kind: "woken",
  id,
  at,
  happening,
  item,
  index,
  expanded: expanded.has(id),
});

type View = Pick<TimelineInput, "expanded" | "look"> & {
  readonly now?: ThreadLook["now"];
  readonly compact?: Pick<Shown, "first" | "quietAt">;
};

type Step = { readonly work: Work; readonly sight: Sight; readonly off: boolean };

type WorkEntry = Extract<Entry, { readonly _tag: "Work" }>;

type Part = {
  readonly id: string;
  readonly pinned: boolean;
  readonly beside?: boolean;
  readonly isWork?: boolean;
  readonly sight?: Sight;
} & (
  | { readonly entry: WorkEntry; readonly step: Step }
  /** One that stands by itself is no step among others. */
  | { readonly entry: Entry; readonly step?: never }
);

function classify(entry: Entry, { view }: ThreadLook): Part {
  switch (entry._tag) {
    case "Work": {
      const { work } = entry;
      const { content } = work;
      const isWork = content._tag === "Call";
      const beside = isWork && (content.goesOn === true || content.isUnheard === true);
      const sight = sightOf(view, deedOf(work));
      if (!beside && isByItself(work)) {
        return { entry, id: work.id, pinned: true, isWork };
      }
      const step = { work, sight, off: sight.isOff && !beside };
      return { entry, id: work.id, pinned: beside, beside, isWork, sight, step };
    }
    case "Subagent": {
      const { id, state } = entry.subagent;
      const beside = state === "running" || state === "waiting";
      const pinned = beside || state === "failed" || state === "blocked";
      return { entry, id, pinned, beside, isWork: true, sight: sightOf(view, "subagent") };
    }
    case "Message":
      return { entry, id: entry.id, pinned: isSentOut(entry.text), sight: sightOf(view, "words") };
    case "Request":
      return { entry, id: entry.request.id, pinned: entry.request.answer === null || !isLeave(entry.request.ask) };
    case "Woken":
      return { entry, id: entry.woken.id, pinned: true };
    case "Note":
      return { entry, id: entry.id, pinned: entry.folds !== true };
    case "Report":
    case "Error":
    case "Steer":
    case "Plugin":
    case "Files":
    case "Cards":
      return { entry, id: entry.id, pinned: true };
  }
}

const asksAnew = (entry: Entry) =>
  entry._tag === "Steer" ||
  entry._tag === "Report" ||
  entry._tag === "Woken" ||
  (entry._tag === "Note" && entry.item.content._tag === "Outcome");

type Answer = Pick<RowOf<"assistant">, "final" | "isWithin" | "isBetween" | "spent" | "answer">;
const NO_ANSWER: Answer = { final: false, isWithin: false, spent: undefined, answer: [] };

/** One that came with a call, unless that ends its work, is between what the agent does, whatever else comes first. */
const goesStraightOn = (messages: ReadonlyArray<Message>) => {
  const content = messages.at(-1)?.item?.content;
  return content?._tag === "Assistant" && content.toolCalls.some(({ name }) => name !== FINISH_TOOL);
};

/** Before a new question, or whatever the agent does or says next after a person's, the latest words are an answer. */
function answersWithin(parts: ReadonlyArray<Part>) {
  const answers = new Map<Message, Answer>();
  const said = new Set<Entry>();
  let last: Message[] = [];
  let lastWord = -1;
  let rested = 0;
  let asked = false;
  let pending = 0;

  const take = (
    messages: ReadonlyArray<Message>,
    { isWithin = true, ...rest }: Partial<Pick<Answer, "isWithin" | "isBetween" | "spent">> = {},
  ) => {
    const tail = messages.at(-1);
    if (tail !== undefined) {
      const answer = messages.map(({ text, item, told }) => ({ text, item, ...(told && { told }) }));
      answers.set(tail, { answer, final: true, isWithin, spent: undefined, ...rest });
      for (const message of messages) {
        said.add(message);
      }
    }
  };

  for (const [index, { entry, isWork }] of parts.entries()) {
    if (entry._tag === "Message") {
      if (!entry.goesOn || lastWord !== index - 1) {
        // A call with which it speaks has no row, so that its next words may be all that follows.
        if (asked && pending < last.length) {
          take(last.slice(pending), { isBetween: true });
          asked = false;
        }
        last = [];
        pending = 0;
      }
      last.push(entry);
      lastWord = index;
    }

    const rests = entry._tag === "Message" && entry.isRest === true;
    if (!isWork && !rests && !asksAnew(entry)) {
      continue;
    }

    if (pending < last.length && (!isWork || asked)) {
      take(last.slice(pending), isWork || goesStraightOn(last) ? { isBetween: true } : {});
      if (!isWork) {
        rested = rests ? index + 1 : index;
      }
      asked = false;
    }
    if (!isWork) {
      asked =
        entry._tag === "Steer" && entry.message.content._tag === "User" && entry.message.content.from === undefined;
    }
    pending = last.length;
  }

  return { answers, said, last, lastWord, rested, take };
}

/** A turn in progress keeps folded only what was folded when the agent rested. */
function foldedIn(parts: ReadonlyArray<Part>, end: number, endedAfter: number, said: ReadonlySet<Entry>) {
  const ended = new Set<string>();
  for (const { entry } of parts.slice(endedAfter)) {
    if (entry._tag === "Note" && entry.item.content._tag === "Outcome" && entry.item.content.state !== "silent") {
      ended.add(entry.item.content.callId);
    }
  }

  const hidden = new Set<Part>();
  const thoughts: Part[] = [];
  let steered = false;
  let kept = false;
  let run = 0;

  for (const [index, part] of parts.entries()) {
    if (index >= end) {
      break;
    }
    const { entry, pinned, sight, isWork, step } = part;
    steered ||= entry._tag === "Steer";
    const stays = (step !== undefined && ended.has(part.id)) || (steered && (step !== undefined || isWork));
    if (!pinned && !sight?.isKept && !said.has(entry) && !stays) {
      hidden.add(part);
    } else if (!step) {
      run = thoughts.length;
      kept = false;
    } else if (isWork || sight?.isKept) {
      thoughts.length = run;
      kept = true;
    } else if (!kept) {
      thoughts.push(part);
    }
  }

  // Orphaned thoughts come after the rest in the list of held IDs.
  for (const thought of thoughts) {
    hidden.add(thought);
  }
  return hidden;
}

const idOf = (part: Part) => part.id;
const holdsOf = (hidden: ReadonlySet<Part>) => [...hidden].map(idOf);

/** There can be three views: folded, open but for what was turned off, and whole. */
function foldFor(
  turn: number,
  expanded: Expanded,
  folded: ReadonlySet<Part>,
  off: ReadonlySet<Part>,
  isOpenAtFirst: boolean,
) {
  const [opens, byHand, whole] = [RowId.fold(turn), RowId.foldedByHand(turn), RowId.whole(turn)];
  const all = new Set([...folded, ...off]);
  const isWhole = expanded.has(whole);
  const holds = holdsOf(all);
  if (off.size === all.size) {
    // There is nothing between folded and whole.
    const header = { expanded: isWhole && all.size > 0, toggles: [whole], opens: whole, rest: undefined, holds };
    return { header, isWhole, hidden: isWhole ? NOTHING_HIDDEN : all };
  }
  const isOpen = expanded.has(opens) || (isOpenAtFirst && !expanded.has(byHand));
  const toggles = !isOpenAtFirst
    ? [opens]
    : isOpen
      ? [opens, byHand].filter((name) => expanded.has(name) === (name === opens))
      : [byHand];
  const rest = isOpen && off.size > 0 ? { toggles: whole, expanded: isWhole, holds: holdsOf(off) } : undefined;
  return {
    header: { expanded: isOpen, toggles, opens, rest, holds },
    isWhole: isOpen && isWhole,
    hidden: !isOpen ? all : isWhole ? NOTHING_HIDDEN : off,
  };
}

const NOTHING_HIDDEN: ReadonlySet<Part> = new Set();

/** The activity line has the trailing work, plus a call the agent still waits for across a message from somebody else. */
function activity(parts: ReadonlyArray<Part>, lastWord: number) {
  const start = parts.findLastIndex(({ step }) => !step) + 1;
  const tail = parts.slice(start).flatMap(({ step }) => step ?? []);
  const waits = parts.some(({ entry }) => entry._tag === "Request" && entry.request.answer === null);
  const running = tail.findLast(({ work }) => work.status === "running");
  const before =
    waits || running
      ? undefined
      : parts.findLast(({ step, beside }, index) => index > lastWord && step?.work.status === "running" && !beside);
  const all = before?.step ? [before.step, ...tail] : tail;
  return { start, before, all, running: running ?? before?.step, waits };
}

/** `goesOn` is for a part of a turn that has not its end. */
export function turnRows(turn: Shown, isLatest: boolean, given: View, goesOn = false): ReadonlyArray<Row | QuietTurn> {
  const { expanded, look } = given;
  const rows = [
    ...promptRows(turn.prompt, turn.mail, false, given),
    ...turn.woken.map((woken) => wokenRow(woken, expanded)),
  ];
  const parts = turn.entries.map((entry) => classify(entry, look));

  if (isLatest && turn.isWorking) {
    const step = parts.findLast((part) => part.sight)?.id;
    return [...rows, ...bodyRows(turn, parts, { expanded, look, now: { turn: turn.first, step } }, "working")];
  }
  if (goesOn) {
    return [...rows, ...bodyRows(turn, parts, given, "partial")];
  }

  const stopped = isLatest && turn.isStopped;
  const quiet = quietRows(turn, parts, given);
  return [...rows, ...(quiet ?? bodyRows(turn, parts, given, stopped ? "stopped" : "finished"))];
}

function changedRow(turn: Shown, hasFiles: boolean): RowOf<"changed"> | undefined {
  if (!hasFiles) {
    return undefined;
  }
  const changes = changedFiles(turn.entries, turn.files, turn.compared);
  const files = [...changes.saved, ...changes.edited.map(({ file }) => file)];
  return files.length === 0 ? undefined : { kind: "changed", id: RowId.changed(turn.first), first: turn.first, files };
}

function bodyRows(
  turn: Shown,
  parts: ReadonlyArray<Part>,
  given: View,
  mode: "working" | "partial" | "stopped" | "finished",
): ReadonlyArray<Row> {
  const { expanded, look } = given;
  const { line: place, hasPrice, hasFiles, folds } = look.view;
  const { answers, said, last, lastWord, rested, take } = answersWithin(parts);
  const recent = new Set<Entry>(parts.at(-1)?.isWork ? [] : last);

  // A stopped turn stays open until the next one, unless the person turned something off.
  const canHide = ({ entry, pinned, sight }: Part) => !pinned && sight?.isOff && !recent.has(entry);
  if (mode === "stopped" && !parts.some(canHide)) {
    const changed = changedRow(turn, hasFiles);
    return [
      ...rowsOf(parts, given, answers),
      ...(changed === undefined ? [] : [changed]),
      { kind: "interrupted", id: RowId.stopped(turn.first) },
    ];
  }

  const live = mode === "working" ? activity(parts, lastWord) : undefined;
  const finished = !live && mode !== "partial";
  const view = finished && look.now?.turn === turn.first ? { ...given, now: look.now } : given;
  const { now } = view;
  if (finished && !turn.saidNothing && turn.quietAt === undefined) {
    take(last, {
      isWithin: parts.some((part) => part.beside),
      spent: hasPrice ? turn.spent : undefined,
    });
  }

  const foldsWords = now !== undefined && look.view["content.words"] === "active";
  const off = new Set<Part>();
  for (const part of parts) {
    const { entry, pinned, sight, step } = part;
    if (pinned || said.has(entry) || (step && step === live?.running)) {
      continue;
    }
    const past = foldsWords && entry._tag === "Message" && entry.id !== now.step;
    if ((past || sight?.isOff) && (!recent.has(entry) || (foldsWords && entry._tag === "Message" && entry.isSaid))) {
      off.add(part);
    }
  }

  if (mode === "partial") {
    return rowsOf(
      expanded.has(RowId.whole(turn.first)) ? parts : parts.filter((part) => !off.has(part)),
      view,
      answers,
    );
  }

  // Without an answer or a turn line, only steps that save a row need a fold.
  const compact =
    finished &&
    place === "hidden" &&
    !turn.isStopped &&
    turn.askedBy === undefined &&
    answers.size === 0 &&
    !parts.some((part) => part.beside) &&
    parts.some((part) => !part.pinned || part.entry._tag === "Report");

  const [wake, next] = parts;
  if (compact && wake && isSilent(wake.entry) && next && off.has(next)) {
    off.add(wake);
  }

  const folded = compact
    ? NOTHING_HIDDEN
    : foldedIn(parts, live ? rested : parts.length, live ? rested : lastWord + 1, said);
  const { header, hidden, isWhole } = foldFor(turn.first, expanded, folded, off, mode === "stopped" || !folds);
  const { holds, rest } = header;
  const visible = parts.filter(
    (part, index) => !hidden.has(part) && (!live || (index < live.start && part !== live.before)),
  );
  const rows = rowsOf(visible, compact ? { ...view, compact: turn } : view, answers);

  const id = RowId.fold(turn.first);
  let took: string | undefined;
  let askedBy: string | undefined;
  let activeAgents = 0;

  if (live) {
    rows.unshift({ kind: "working", id: RowId.working(turn.first), since: turn.at, groupId: id, ...header, place });
  } else {
    const changed = changedRow(turn, hasFiles);
    const nothing = changed === undefined && (holds.length === 0 || (!isWhole && holds.length === off.size));
    const worked = parts.some((part) => part.isWork || part.entry._tag === "Report");
    if (!compact && nothing && !worked && !turn.isStopped && !turn.saidNothing) {
      return rows;
    }

    if (changed !== undefined) {
      const answer = rows.findLastIndex(({ kind }) => kind === "assistant");
      rows.splice(answer === -1 ? rows.length : answer + 1, 0, changed);
    }

    if (compact) {
      if (off.size > 0) {
        rows.unshift({
          kind: "turn-fold",
          id,
          at: turn.at,
          place: "above",
          compact: true,
          label: `${off.size} hidden`,
          activeAgents: 0,
          ...header,
        });
      }
      return rows;
    }

    const duration = Elapsed.exactly(turn.endedAt - turn.at);
    took = turn.isStopped ? `Stopped after ${duration}` : duration;
    askedBy = turn.askedBy === undefined ? undefined : `asked by ${showHidden(turn.askedBy.join(", "))}`;
    activeAgents = parts.filter(({ entry, beside }) => beside && entry._tag === "Subagent").length;
    const time = turn.isStopped ? `You stopped after ${duration}` : `Worked for ${duration}`;
    const label = askedBy === undefined ? time : `${time}, ${askedBy}`;
    rows.unshift({ kind: "turn-fold", id, at: turn.at, label, ...header, activeAgents, place });
  }

  if (place === "hidden" && (!live || holds.length > 0)) {
    const index = rows.findLastIndex((row) => row.kind === "assistant" && row.final);
    const answer = rows[index];
    const head = rows[0];
    const held = new Set(holds);
    const steps = parts.filter((part) => part.isWork && held.has(part.id)).length;
    if (answer?.kind === "assistant") {
      const toggles = holds.length === 0 ? [] : header.toggles;
      const work: WorkUnder = { id, toggles, expanded: header.expanded, rest, took, askedBy, activeAgents, steps };
      rows[index] = { ...answer, work };
    } else if (head?.kind === "turn-fold" && (holds.length > 0 || activeAgents > 0 || turn.isStopped)) {
      const summary = tookOf({
        took: turn.isStopped ? "Stopped" : undefined,
        steps,
        activeAgents: header.expanded ? 0 : activeAgents,
        askedBy,
      });
      const label = summary.length > 0 ? summary.join(" · ") : "Work";
      rows[0] = { ...head, label, activeAgents: 0, place: "above" };
    }
  }

  return live ? [...rows, ...activityRows(live, turn, view, isWhole)] : rows;
}

/** When something came last, after which the model is silent; nothing where that is not known. */
function heardAt(last: Entry | undefined): number | undefined {
  switch (last?._tag) {
    case "Work": {
      const { content, item, at } = last.work;
      return (content._tag === "Call" ? content.answer?.createdAt : undefined) ?? item?.createdAt ?? at;
    }
    case "Message":
      return last.item?.createdAt ?? last.at;
    case "Subagent":
      return last.subagent.endedAt;
    case "Woken":
      return last.woken.at;
    case undefined:
    case "Request":
    case "Files":
    case "Cards":
      return undefined;
    case "Report":
    case "Steer":
    case "Note":
    case "Plugin":
    case "Error":
      return last.at;
  }
}

function activityRows(
  { all, running, before, waits }: ReturnType<typeof activity>,
  { at, entries, prompt }: Shown,
  view: View,
  isWhole: boolean,
): ReadonlyArray<Row> {
  const { expanded, look } = view;
  const last = entries.at(-1);
  const message = last === undefined ? prompt : last._tag === "Steer" ? last.message : undefined;
  const asked = message?.content._tag === "User" ? message.content.sentAs : undefined;

  // A hidden live thought can say that the agent thinks, but not what it thinks.
  const secret = !isWhole && running?.off && running.work.content._tag === "Thought";
  const shown = all.filter((step) => isWhole || !step.off || (step === running && !secret));
  if (running?.sight.content === "active" && opensByItself(running.sight, running.work, view.now)) {
    return workRows(shown, view);
  }

  const each = !look.view.isTogether;
  const cut = each ? 0 : shown.findLastIndex((step) => step !== running && standsAlone(step, view)) + 1;
  const group = each ? shown.filter((step) => step === running) : shown.slice(cut);
  const hasLine = running !== before?.step && running !== all.at(-1);
  const done = each ? shown.filter((step) => step !== running || hasLine) : shown.slice(0, cut);
  const rows = workRows(done, view);

  const works = group.map(({ work }) => work);
  const groupId = RowId.group(works[0]?.id ?? "");
  const open = expanded.has(groupId);
  const holds = works.map(({ id }) => id);
  const now =
    secret && works.length > 0
      ? { ...running.work, content: { _tag: "Thought", text: "" } as const }
      : (works.findLast((work) => work.status === "running") ?? works.at(-1));
  const thought =
    look.view["content.thinking"] === "active"
      ? undefined
      : group.findLast((step) => step !== before?.step && step.work.content._tag === "Thought")?.work;

  const active = { id: RowId.ACTIVITY, holds };
  const together = { groupId, thought, expanded: open };
  if (now && now.status !== "failed" && now.status !== "stopped") {
    rows.push({ kind: "work-live", ...active, ...together, work: now, steps: works.length });
  } else if (waits || (last?._tag === "Message" && last.streaming)) {
    return rows;
  } else {
    rows.push({
      ...THINKING,
      ...active,
      since: last === undefined ? at : heardAt(last),
      ...(now ? together : { expanded: false, isJustAsked: last === undefined || asksAnew(last), asked }),
    });
  }
  if (open) {
    rows.push({ kind: "work-group", id: RowId.groupContent(groupId), works });
  }
  return rows;
}

/** That a call was silent, in a turn that nobody need know of. */
const isSilent = (entry: Entry) => entry._tag === "Note" && entry.folds === true;
/** Whether it only looks at a call that goes on, or mutes it: that is no work of its own. */
const isAboutSilence = ({ work: { content } }: WorkEntry): boolean => {
  const own = content._tag === "Call" ? ownCall(content.call.name, content.call.arguments) : undefined;
  return own?.tool === "left_call" && own.given.do !== "stop";
};

/** What wakes an agent, among what is in a turn. */
const isNews = ({ _tag }: Entry) => _tag === "Plugin" || _tag === "Woken" || _tag === "Report";

function deferred(draw: () => ReadonlyArray<Row>) {
  let rows: ReadonlyArray<Row> | undefined;
  return () => (rows ??= draw());
}

function quietRows(turn: Shown, parts: ReadonlyArray<Part>, view: View): ReadonlyArray<Row | QuietTurn> | undefined {
  const { quietAt } = turn;
  if (quietAt === undefined || parts.some(({ entry, pinned }) => pinned && !isNews(entry))) {
    return undefined;
  }

  const later = ({ entry }: Part) => entry._tag === "Plugin" && entry.item.position > quietAt;
  const came = parts.filter((part) => isNews(part.entry) && !later(part));
  const all = parts.filter(({ entry }) => !isNews(entry));
  const silent =
    all.some(({ entry }) => isSilent(entry)) &&
    !all.some(({ entry, isWork }) => isWork && !(entry._tag === "Work" && isAboutSilence(entry)));
  const did = silent ? [] : all;
  const hasLine = view.look.view.line !== "hidden";
  const id = RowId.fold(turn.first);
  const took: Row = { kind: "took", id, at: turn.at, label: `Worked for ${Elapsed.exactly(turn.endedAt - turn.at)}` };

  const usual = deferred(() => {
    if (silent) {
      return [];
    }
    const own = parts.filter((part) => !later(part));
    return bodyRows(turn, own, view, "finished");
  });
  const rows = deferred(() => (did.length === 0 ? [] : [...(hasLine ? [took] : []), ...rowsOf(did, view)]));
  return [
    ...rowsOf(came, view),
    { kind: "quiet", holds: did.length === 0 ? [] : [...(hasLine ? [id] : []), ...did.map(idOf)], rows, usual },
    ...rowsOf(parts.filter(later), view),
  ];
}

/** What there is to see of a text by now, while more of it comes. */
const writtenOf = (text: string, { answers }: ThreadLook): string =>
  answers === "written" ? text : answers === "paragraphs" ? endedOf(text) : "";

const saidOf = ({ text, streaming, isSaid = false }: Message, look: ThreadLook): string =>
  !streaming || isSaid ? text : writtenOf(text, look);

const mailNow = (mail: Mail, look: ThreadLook): Mail => ({
  ...mail,
  answers: mail.answers.flatMap((answer) => {
    const text = answer.item === undefined ? writtenOf(answer.text, look) : answer.text;
    return text === "" && answer.item === undefined ? [] : [{ ...answer, text }];
  }),
});

/** Entries as rows, with neighboring work in one group and neighboring subagents in one list. */
function rowsOf(entries: ReadonlyArray<Part>, view: View, answers?: ReadonlyMap<Message, Answer>): Row[] {
  const { expanded, look } = view;
  const rows: Row[] = [];

  for (let index = 0; index < entries.length; index += 1) {
    const part = entries[index];
    if (!part) {
      continue;
    }
    if (part.step !== undefined) {
      const steps = [part.step];
      for (let next = entries[index + 1]?.step; next; next = entries[index + 1]?.step) {
        steps.push(next);
        index += 1;
      }
      rows.push(...workRows(steps, view));
      continue;
    }

    const { entry } = part;
    switch (entry._tag) {
      case "Work":
        rows.push({ kind: "work", id: entry.work.id, work: entry.work });
        break;
      case "Message": {
        const said = saidOf(entry, look);
        const streaming = entry.streaming && (look.answers === "written" ? "written" : "paragraphs");
        const row: Row = {
          kind: "assistant",
          id: entry.id,
          at: entry.at,
          text: said,
          ...(entry.told && { told: entry.told }),
          streaming,
          ...(answers?.get(entry) ?? NO_ANSWER),
          item: entry.item,
        };
        rows.push(...(said === "" ? [] : [row]), ...(streaming === "paragraphs" ? [WRITING] : []));
        break;
      }
      case "Steer":
        rows.push(...promptRows(entry.message, entry.mail, true, view));
        break;
      case "Woken":
        rows.push(wokenRow(entry.woken, expanded));
        break;
      case "Files":
        rows.push({ kind: "files", id: entry.id, along: entry.along });
        break;
      case "Cards":
        rows.push({ kind: "cards", id: entry.id, cards: entry.cards });
        break;
      case "Request": {
        const { by, request, call } = entry;
        const { id, ask, answer: given, leftAt, threadId, callId } = request;
        rows.push(
          given === null
            ? { kind: "request", id, request, by }
            : { kind: "answered", id, ask, answer: given, leftAt, by, threadId, callId, call },
        );
        break;
      }
      case "Report":
        rows.push({
          kind: "report",
          id: entry.id,
          at: entry.at,
          report: entry.report,
          ...(view.compact ? { standalone: true as const } : {}),
        });
        break;
      case "Note": {
        const { id, at, label, text, item, choice } = entry;
        rows.push({ kind: "note", id, at, label, text, item, choice, expanded: expanded.has(id) });
        break;
      }
      case "Plugin": {
        const { id, at, item, content } = entry;
        rows.push({ kind: "plugin", id, at, item, content, expanded: expanded.has(id) });
        break;
      }
      case "Error": {
        const { id, at, title, text, item } = entry;
        rows.push({ kind: "error", id, at, title, text, item });
        break;
      }
      case "Subagent": {
        const subagents = [entry.subagent];
        for (let next = entries[index + 1]?.entry; next?._tag === "Subagent"; next = entries[index + 1]?.entry) {
          subagents.push(next.subagent);
          index += 1;
        }
        rows.push({ kind: "subagents", id: RowId.subagents(entry.subagent.id), subagents });
        break;
      }
    }
  }
  return rows;
}

const standsAlone = ({ sight, work }: Step, { look, now }: View) =>
  !look.view.isTogether || sight.isKept || opensByItself(sight, work, now);

function workRows(steps: ReadonlyArray<Step>, view: View): Row[] {
  const { expanded, now } = view;
  const rows: Row[] = [];
  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index];
    if (!step) {
      continue;
    }

    const { work, sight } = step;
    const works = [work];
    if (!view.compact && !standsAlone(step, view)) {
      for (let next = steps[index + 1]; next && !standsAlone(next, view); next = steps[index + 1]) {
        works.push(next.work);
        index += 1;
      }
    }
    if (works.length === 1) {
      const open = opensByItself(sight, work, now);
      const row = { kind: "work", id: work.id, work, ...(open ? { isOpen: true as const } : {}) } as const;
      if (view.compact) {
        const joins = !standsAlone(step, view) && !sight.isOff && work.status === "done" && work.answered === undefined;
        rows.push({ ...row, compact: { first: view.compact.first, joins, quiet: view.compact.quietAt !== undefined } });
      } else {
        rows.push(row);
      }
      continue;
    }

    const groupId = RowId.group(work.id);
    const isOpen = expanded.has(groupId);
    rows.push({
      kind: "work-toggle",
      id: RowId.groupToggle(groupId),
      groupId,
      at: work.at,
      summary: groupSummary(works),
      icon: sameKind(works),
      failed: works.findLast(({ content }) => content._tag === "Call")?.status === "failed",
      expanded: isOpen,
      holds: works.map(({ id }) => id),
    });
    if (isOpen) {
      rows.push({ kind: "work-group", id: RowId.groupContent(groupId), works });
    }
  }
  return rows;
}

const isStop = ({ work: { content } }: RowOf<"work">) => {
  if (content._tag !== "Call" || content.call.name !== "left_call") {
    return false;
  }
  const own = ownCall(content.call.name, content.call.arguments);
  return own?.tool === "left_call" && own.given.do === "stop";
};

/** Only after wake-ups have found their news do we know which steps stand next to each other. */
export function compactRows(rows: ReadonlyArray<Row>, expanded: Expanded): ReadonlyArray<Row> {
  const result: Row[] = [];
  let run: Row[] = [];
  let works: RowOf<"work">[] = [];

  const flush = () => {
    const first = works[0];
    if (!first) {
      return;
    }

    if (works.length === 1) {
      // A silence that woke the agent belongs with the details of the step it led to.
      result.push(...(expanded.has(first.id) || first.isOpen ? run : [first]));
    } else {
      const opens = RowId.group(first.id);
      const shut = RowId.shut(opens);
      const keep = !expanded.has(shut) && works.some(({ id }) => expanded.has(id));
      const open = expanded.has(opens) || keep;
      const stopped = works.filter(isStop).length;
      const label = `${works.length} steps${stopped === 0 ? "" : ` · ${stopped} stopped`}`;
      result.push({
        kind: "turn-fold",
        compact: true,
        id: RowId.groupToggle(opens),
        at: first.work.at,
        place: "above",
        label,
        activeAgents: 0,
        expanded: open,
        holds: run.map((row) => row.id),
        opens,
        toggles: keep ? (expanded.has(opens) ? [opens, shut] : [shut]) : [opens],
        rest: undefined,
      });
      if (open) {
        result.push(...run);
      }
    }
    works = [];
    run = [];
  };

  for (const [index, row] of rows.entries()) {
    const next = rows[index + 1];
    if (
      row.kind === "note" &&
      row.item?.content._tag === "Outcome" &&
      row.item.content.state === "silent" &&
      !row.expanded &&
      next?.kind === "work" &&
      next.compact?.quiet &&
      next.compact.first === row.item.position &&
      !expanded.has(RowId.whole(row.item.position))
    ) {
      if (!next.compact.joins) {
        flush();
      }
      run.push(row);
      continue;
    }
    if (row.kind === "work" && row.compact) {
      if (!row.compact.joins || (!row.compact.quiet && works.at(-1)?.compact?.first !== row.compact.first)) {
        flush();
      }
      run.push(row);
      works.push(row);
      if (!row.compact.joins) {
        flush();
      }
      continue;
    }
    flush();
    result.push(row);
  }
  flush();
  return result;
}
