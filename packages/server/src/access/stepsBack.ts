import type { Action } from "@loft/domain/Access";
import { CallId } from "@loft/domain/CallId";
import type { Citation } from "@loft/domain/Citation";
import { withPlainMentions } from "@loft/domain/Mention";
import type { ProjectId } from "@loft/domain/Project";
import { parseFragmentId } from "@loft/domain/Reference";
import type { Request, WordsPlace } from "@loft/domain/Request";
import { writerOf } from "@loft/domain/Speaker";
import { ThreadId } from "@loft/domain/Thread";
import type { Item, Thread } from "@loft/domain/Thread";
import { calledOf, placeOf as serviceOf } from "@loft/domain/Who";
import type { Known } from "@loft/domain/Who";
import { inLine } from "@loft/domain/setOff";
import type { Heard, PassedOn, PersonsWord } from "@loft/plugin/server/Approvers";
import type { Origin } from "@loft/plugin/server/Origins";
import type { Acquaintance } from "@loft/plugin/server/WhoIs";
import * as Excerpt from "@loft/utils/Excerpt";
import * as JsonText from "@loft/utils/JsonText";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";

import { History } from "../history/History.ts";
import type { Exchanged } from "../history/History.ts";
import type { WantedExchanges } from "../history/ItemStore.ts";
import { Ceilings } from "../threads/Ceilings.ts";
import { Threads } from "../threads/Threads.ts";
import type { OnCard } from "./RequestStore.ts";
import { Requests } from "./Requests.ts";
import { withoutOutputLabels } from "./outputs.ts";
import { cardWord, personsWords, wordsTo } from "./personsWords.ts";

const MOST_WORDS = 12;
const MOST_BEFORE = 3;
const MOST_PASSED = 5;
const MOST_ORIGINS = 10;
const MOST_ALLOWED = 6;
const MOST_THREADS = 5;
const MOST_STEPS = 60;
const LONGEST_STEPS = 20_000;
const MOST_AROUND = 3;
const REACH = 12;
/** How many places are followed that somebody has handed on. */
export const MOST_BROUGHT = 5;

const LONGEST_WORD = 4000;
const LONGEST_PASSED = 1000;
const LONGEST_AROUND = 500;
/** Of what the agent said before one, the end: that is where it asks. */
const LONGEST_BEFORE = 1000;

type Step = PersonsWord | PassedOn | Heard;
type Placed = Step & {
  readonly at: number;
  readonly id: string;
  readonly allowed?: string;
  readonly in?: ThreadId;
  readonly corrected?: string;
  readonly place?: WordsPlace;
};

type Said = Pick<WordsPlace, "threadId" | "position">;
type Call = Extract<Origin, { readonly _tag: "Call" }>;

interface Passed {
  readonly step: Placed;
  readonly origin: Call;
  readonly brought: ReadonlyArray<Said>;
  readonly isOver: Effect.Effect<boolean>;
}

export interface StepsBack {
  readonly projectIds: ReadonlySet<ProjectId>;
  readonly steps: ReadonlyArray<Step>;
  /** Only by the person's own word, and not by their leave to do this very thing once before. */
  readonly canGoBy: (index: number, action: Action) => boolean;
  /** One with what to do instead is none to that, so it is only for the very thing it was said of. */
  readonly canRefuseBy: (index: number, action: Action) => boolean;
  readonly placeOf: (index: number) => WordsPlace | undefined;
  readonly hasSaidSince: (at: number) => boolean;
}

const TELLS = /^tell:(?<threadId>[0-9a-f-]{36}):(?<callId>.+)$/;

/** Where something was said that is quoted, and where it was quoted: the person may have said something of it there. */
export const placeOfCited = ({ id, way }: Pick<Citation, "id" | "way">): ReadonlyArray<Said> => {
  const places = [way?.[0]?.id ?? id, id].flatMap((one) => parseFragmentId(one) ?? []);
  return Arr.dedupe(places.map(({ threadId, position }) => ({ threadId, position })));
};

/** All places on its way if the person said some of it: at another one they may have taken it back. */
export const placeOfPersons = ({ id, who, way }: Pick<Citation, "id" | "who" | "way">): ReadonlyArray<Said> => {
  const steps = way ?? [{ id, who }];
  return steps.some((step) => step.who === "person") ? steps.flatMap((step) => placeOfCited({ id: step.id })) : [];
};

const keyOf = ({ threadId, position }: Said): string => `${threadId} ${position}`;

const cut = (step: Step): Step => {
  switch (step._tag) {
    case "PassedOn":
      return { ...step, passedOn: Excerpt.start(withPlainMentions(step.passedOn), LONGEST_PASSED) };
    case "Heard":
      return {
        ...step,
        heard: Excerpt.start(withPlainMentions(step.heard), step.isNamed === true ? LONGEST_WORD : LONGEST_AROUND),
      };
    case "Said": {
      const { text, answering, quoting, on } = step;
      return {
        ...step,
        text: Excerpt.start(text, LONGEST_WORD),
        ...(answering === undefined ? {} : { answering: Excerpt.end(withPlainMentions(answering), LONGEST_BEFORE) }),
        ...(quoting === undefined
          ? {}
          : { quoting: { ...quoting, heard: Excerpt.start(withPlainMentions(quoting.heard), LONGEST_BEFORE) } }),
        ...(on?._tag === "Lines" && on.text !== undefined
          ? { on: { ...on, text: Excerpt.start(on.text, LONGEST_BEFORE) } }
          : {}),
      };
    }
  }
};

const lengthOf = (step: Step): number =>
  step._tag === "PassedOn"
    ? step.passedOn.length
    : step._tag === "Heard"
      ? step.heard.length
      : step.text.length +
        (step.answering?.length ?? 0) +
        (step.quoting?.heard.length ?? 0) +
        (step.on?._tag === "Lines" ? (step.on.text?.length ?? 0) : 0);

const inOrder = (all: ReadonlyArray<Placed>): ReadonlyArray<Placed> =>
  [...new Map(all.map((one) => [one.id, one])).values()].toSorted((one, other) => one.at - other.at);

/** Nothing is left out between: a later no of the person must not be missing where an earlier yes is there. */
export const fitting = (all: ReadonlyArray<Placed>): ReadonlyArray<Placed> => {
  const kept: Array<Placed> = [];
  let length = 0;
  for (const one of inOrder(all).toReversed()) {
    length += lengthOf(cut(one));
    if (kept.length === MOST_STEPS || length > LONGEST_STEPS) {
      break;
    }
    kept.unshift(one);
  }
  return kept;
};

const lastOf = (all: ReadonlyArray<Placed>, most: number): ReadonlyArray<Placed> => {
  const messageOf = ({ place, id }: Placed) => (place === undefined ? id : `${place.threadId} ${place.position}`);
  const last = new Set([...new Set(all.map(messageOf).toReversed())].slice(0, most));
  return all.filter((one) => last.has(messageOf(one)));
};

const firstOf = (found: ReadonlyArray<Exchanged>, most: number) =>
  found.length < most ? undefined : found[0]?.said.position;

const isPlainUser = ({ said: { content } }: Exchanged) =>
  content._tag === "User" && content.from === undefined && content.note === undefined;

export const nameOf = ({ kind, target, detail }: Action): string => JsonText.of([kind, target, detail]);

const cardStep = (card: OnCard): ReadonlyArray<Placed> => {
  const word = cardWord(card);
  if (word === undefined) {
    return [];
  }
  const { action, answer, answeredAt: at } = card;
  const name = nameOf(action);
  return answer._tag === "Approved"
    ? [{ _tag: "Said", ...word, at, id: `allowed ${at} ${name}`, allowed: name }]
    : [
        {
          _tag: "Said",
          ...word,
          at,
          id: `declined ${name}`,
          ...(word.declined !== undefined ? { corrected: name } : {}),
        },
      ];
};

/**
 * Finds what the work of a thread goes back to: what the person said there, and in the threads that messages of agents and
 * reminders in it came from, with all that they have said since. `originOf` says it for messages of plugins.
 */
export const makeStepsBack = Effect.fn("makeStepsBack")(function* (
  originOf: (threadId: ThreadId, key: string | null) => Effect.Effect<Origin | undefined>,
  whoIs: (account: { readonly who: Known; readonly projectId: ProjectId }) => Effect.Effect<Acquaintance | undefined>,
) {
  const history = yield* History;
  const threads = yield* Threads;
  const ceilings = yield* Ceilings;
  const requests = yield* Requests;

  /** Per-call memoized loaders for metadata, own requests, short complete histories, and identical `before` slices. */
  const makeLoaders = (line: ReadonlyArray<Pick<Thread, "id" | "title" | "projectId" | "parent" | "startedBy">>) => {
    const metas = new Map<ThreadId, Pick<Thread, "id" | "title" | "projectId" | "parent" | "startedBy"> | undefined>(
      line.map((thread) => [thread.id, thread]),
    );
    const complete = new Map<ThreadId, ReadonlyArray<Exchanged>>();
    const beforeSlices = new Map<string, ReadonlyArray<Exchanged>>();
    const ownRequests = new Map<ThreadId, ReadonlyArray<Request>>();

    const metaOf = Effect.fnUntraced(function* (id: ThreadId) {
      if (metas.has(id)) {
        return metas.get(id);
      }
      const found = yield* Effect.catchTag(threads.meta(id), "NotFound", () => Effect.undefined);
      metas.set(id, found);
      return found;
    });

    const exchangesOf = Effect.fnUntraced(function* (id: ThreadId, wanted: WantedExchanges) {
      const whole = complete.get(id);
      if (whole !== undefined) {
        return whole
          .filter(
            ({ said: { position, createdAt }, sentAt }) =>
              (wanted.after === undefined || position > wanted.after) &&
              (wanted.before === undefined || position < wanted.before) &&
              (wanted.since === undefined || (createdAt >= wanted.since && sentAt >= wanted.since)),
          )
          .slice(-wanted.most);
      }
      const sliceKey =
        wanted.before !== undefined && wanted.after === undefined && wanted.since === undefined
          ? `${id}:${wanted.before}:${wanted.most}`
          : undefined;
      const cachedSlice = sliceKey === undefined ? undefined : beforeSlices.get(sliceKey);
      if (cachedSlice !== undefined) {
        return cachedSlice;
      }
      const found = yield* history.exchanges(id, wanted);
      if (
        wanted.after === undefined &&
        wanted.before === undefined &&
        wanted.since === undefined &&
        found.length < wanted.most
      ) {
        complete.set(id, found);
      } else if (sliceKey !== undefined) {
        beforeSlices.set(sliceKey, found);
      }
      return found;
    });

    const requestsOf = Effect.fnUntraced(function* (id: ThreadId) {
      let found = ownRequests.get(id);
      if (found === undefined) {
        // `ofThread` includes direct subagents; keep only this thread's own cards.
        found = (yield* requests.ofThread(id)).filter((one) => one.threadId === id);
        ownRequests.set(id, found);
      }
      return found;
    });

    return { metaOf, titleOf: (id: ThreadId) => metas.get(id)?.title, exchangesOf, requestsOf };
  };
  type Loaders = ReturnType<typeof makeLoaders>;

  const wordsAt = Effect.fnUntraced(function* (
    load: Loaders,
    threadId: ThreadId,
    { said: { content, position }, sentAt, key, after }: Exchanged,
    isWithBefore: boolean,
  ): Effect.fn.Return<ReadonlyArray<Placed>> {
    const prefix = `${threadId} ${position}`;
    if (content._tag === "User") {
      const words = personsWords(
        content,
        isWithBefore
          ? after.map((one) => (one.content._tag === "Assistant" ? withoutOutputLabels(one.content) : ""))
          : undefined,
      );
      if (words.length === 0) {
        return [];
      }
      const place = { threadId, position };
      if (content.isPersons !== true) {
        return words.map((word, nth) =>
          Object.assign({ _tag: "Said" as const, at: sentAt, id: `${prefix} ${nth}`, place }, word),
        );
      }
      const origin = yield* originOf(threadId, key);
      return origin?._tag === "Person"
        ? words.map((word) =>
            Object.assign(
              { _tag: "Said" as const, at: origin.at, id: `scheduled ${origin.at} ${word.text}`, place },
              word,
            ),
          )
        : [];
    }
    if (content._tag !== "ToolResult" && content._tag !== "Outcome") {
      return [];
    }
    const { callId } = content;
    return (yield* load.requestsOf(threadId))
      .filter((one) => one.callId === callId)
      .flatMap(wordsTo)
      .map((word, nth) =>
        Object.assign(
          { _tag: "Said" as const, at: sentAt, id: `${prefix} ${nth}`, place: { threadId, position, callId } },
          word,
        ),
      );
  });

  const wordsIn = Effect.fnUntraced(function* (
    load: Loaders,
    id: ThreadId,
    wanted: WantedExchanges,
    isOfWork: boolean,
  ) {
    const found = yield* load.exchangesOf(id, wanted);
    const words = yield* Effect.forEach(found, (one) => wordsAt(load, id, one, isOfWork || !one.isAfterOthers));
    return { found, words: words.flat() };
  });

  const heardIn = Effect.fnUntraced(function* (
    { content, createdAt, position }: Item,
    threadId: ThreadId,
    projectId: ProjectId,
  ): Effect.fn.Return<ReadonlyArray<Placed & Heard>> {
    const said = { _tag: "Heard" as const, at: createdAt, id: `heard ${threadId} ${position}`, in: threadId };
    if (content._tag === "Assistant" || content._tag === "Report") {
      const heard = withoutOutputLabels(content);
      return heard.trim() === "" ? [] : [{ ...said, heard, by: "agent" }];
    }
    if (content._tag !== "User" || content.isPersons === true || content.text === "") {
      return [];
    }
    const { writer } = content;
    const heard = withoutOutputLabels(content);
    const by = writerOf(content);
    if (by === "person") {
      return [];
    }
    if (by !== "outside" || writer === undefined) {
      return [{ ...said, heard, by }];
    }
    const known = yield* whoIs({ who: writer, projectId });
    return [
      {
        ...said,
        heard,
        by,
        who: `${inLine(known?.name ?? calledOf(writer))}, ID ${inLine(writer.id)} in ${writer.service}, ${inLine(serviceOf(writer))}${known?.isBot === true || writer.isBot === true ? ", a bot" : ""}`,
        ...(known === undefined || known.note === "" ? {} : { note: known.note }),
      },
    ];
  });

  const passedIn = Effect.fnUntraced(function* (
    load: Loaders,
    { id, parent, startedBy }: Pick<Thread, "id" | "parent" | "startedBy">,
    between: Pick<WantedExchanges, "after" | "before">,
    leaves: Effect.Effect<number | undefined>,
  ) {
    const found = yield* history.exchanges(id, { ...between, most: MOST_PASSED, isOfAgents: true });
    const begunBy = parent ?? startedBy;
    const result: Array<Passed> = [];
    for (const {
      said: { content, position },
      sentAt,
      key,
    } of found) {
      if (content._tag !== "User") {
        continue;
      }
      const isLater = content.from === "automation";
      const { threadId, callId } = TELLS.exec(key ?? "")?.groups ?? {};
      const origin = isLater
        ? yield* originOf(id, key)
        : threadId !== undefined && callId !== undefined
          ? ({ _tag: "Call", threadId: ThreadId.make(threadId), callId: CallId.make(callId) } as const)
          : begunBy === null
            ? undefined
            : ({ _tag: "Call", threadId: begunBy.threadId, callId: begunBy.callId } as const);
      if (origin?._tag !== "Call") {
        continue;
      }
      result.push({
        step: {
          _tag: "PassedOn",
          passedOn: withoutOutputLabels(content),
          isLater,
          at: sentAt,
          id: `${id} ${position}`,
        },
        origin,
        brought: (content.citations ?? []).flatMap(placeOfCited),
        isOver: Effect.flatMap(leaves, (call) =>
          Effect.map(
            load.exchangesOf(id, {
              most: MOST_STEPS,
              after: position,
              before: call !== undefined && position < call ? call : undefined,
            }),
            (since) => since.some(isPlainUser),
          ),
        ),
      });
    }
    return result;
  });

  const placeOf = Effect.fnUntraced(function* (load: Loaders, { threadId, callId }: Call) {
    const thread = yield* load.metaOf(threadId);
    const position = thread === undefined ? undefined : yield* history.callAt(threadId, callId);
    // One of a script is within that of the script.
    const at =
      position === undefined
        ? undefined
        : yield* history.calledAt(threadId, CallId.make(callId.split("/", 1)[0] ?? callId));
    return thread === undefined || position === undefined || at === undefined ? undefined : { thread, position, at };
  });

  return Effect.fn("Approving.stepsBack")(function* (
    id: ThreadId,
    named: ReadonlyArray<Said> = [],
  ): Effect.fn.Return<StepsBack | undefined> {
    const line = yield* Effect.orDie(threads.workFrom(id));
    const ofWork = new Set(line.map((thread) => thread.id));
    const load = makeLoaders(line);

    // Phase 1: discover the origin graph, quoted places, anchor timestamps, and ceilings.
    const own: Array<Placed> = [];
    const waiting: Array<Passed> = [];
    const starts: Array<number> = [];
    const askedFor: Array<number> = [];

    const anchor = Effect.fnUntraced(function* (threadId: ThreadId, before: number, fallbackAt: number) {
      const { found, words } = yield* wordsIn(load, threadId, { most: MOST_BEFORE, before }, ofWork.has(threadId));
      const times = words.map((one) => one.at);
      starts.push(...(times.length === 0 ? [fallbackAt] : times));
      askedFor.push(...times);
      return found;
    });

    for (const [nth, thread] of line.entries()) {
      const { found, words } = yield* wordsIn(load, thread.id, { most: MOST_WORDS }, true);
      for (const word of words) {
        if (word.id.startsWith("scheduled ")) {
          starts.push(word.at);
        } else {
          own.push(word);
        }
      }
      const callId = (line[nth - 1]?.parent ?? line[nth - 1]?.startedBy)?.callId;
      const leaves = callId === undefined ? Effect.undefined : history.callAt(thread.id, callId);
      waiting.push(...(yield* passedIn(load, thread, { after: firstOf(found, MOST_WORDS) }, leaves)));
    }

    const elsewhere = new Map<ThreadId, ProjectId>();
    const followed = new Set<string>();
    const passed: Array<Placed> = [];
    const handedOn: Array<Said> = [];

    for (let next = waiting.shift(); next !== undefined && followed.size < MOST_ORIGINS; next = waiting.shift()) {
      const { step, origin, isOver, brought } = next;
      const name = `${origin.threadId} ${origin.callId}`;
      const isKnown = ofWork.has(origin.threadId) || elsewhere.has(origin.threadId);
      const place = isKnown || elsewhere.size < MOST_THREADS ? yield* placeOf(load, origin) : undefined;
      if (place === undefined) {
        continue;
      }
      if (!followed.has(name) && (yield* ceilings.of(origin)) !== undefined) {
        if (yield* isOver) {
          continue;
        }
        yield* Effect.logInfo("The approver is not asked: somebody else has a hand in what this goes back to", {
          threadId: id,
          through: origin.threadId,
          callId: origin.callId,
        });
        return undefined;
      }
      // What the agent that asks now had wanted of another one says nothing of what the person wants of it.
      if (origin.threadId !== id || (step._tag === "PassedOn" && step.isLater)) {
        passed.push(step);
      }
      handedOn.push(...brought);
      if (followed.has(name)) {
        continue;
      }
      followed.add(name);
      if (!isKnown) {
        elsewhere.set(origin.threadId, place.thread.projectId);
      }
      const { thread, position, at } = place;
      const found = yield* anchor(thread.id, position, at);
      waiting.push(
        ...(yield* passedIn(
          load,
          thread,
          { before: position, after: firstOf(found, MOST_BEFORE) },
          Effect.succeed(position),
        )),
      );
    }

    const heard: Array<Placed> = [];
    const pointedAt = new Map([...handedOn.slice(-MOST_BROUGHT), ...named].map((one) => [keyOf(one), one]));
    for (const place of pointedAt.values()) {
      const thread = yield* load.metaOf(place.threadId);
      if (thread === undefined) {
        return undefined;
      }
      if (!ofWork.has(thread.id)) {
        elsewhere.set(thread.id, thread.projectId);
      }
      const there = yield* history.itemsAround(place.threadId, place.position, REACH);
      const item = there.find(({ position }) => position === place.position);
      if (item === undefined) {
        continue;
      }
      const said = (yield* Effect.forEach(there, (one) =>
        Effect.map(heardIn(one, thread.id, thread.projectId), (found) =>
          found.map((step) => ({ position: one.position, step })),
        ),
      )).flat();
      heard.push(
        ...said
          .filter(({ position }) => position < place.position)
          .slice(-MOST_AROUND)
          .map(({ step }) => step),
        ...said
          .filter(({ position }) => position >= place.position)
          .slice(0, MOST_AROUND + 1)
          .map(({ step }) => step),
      );
      yield* anchor(thread.id, place.position + 1, item.createdAt);
    }

    // Phase 2: slice cached histories from `since`, merge cards, and format steps.
    const since = starts.length === 0 ? undefined : Math.min(...starts);
    const all = [...ofWork, ...elsewhere.keys()];
    const declined = (yield* Effect.forEach([id, ...all.filter((one) => !ofWork.has(one))], (one) =>
      requests.declined(one),
    ))
      .flat()
      .flatMap(cardStep);
    const last = lastOf(inOrder([...own, ...declined]), MOST_WORDS);
    const allowedSince = (time: number, most: number) =>
      Effect.map(requests.allowedOnce(all, time, most), (cards) => cards.flatMap(cardStep));
    const usual = [...last, ...(yield* allowedSince(last[0]?.at ?? 0, MOST_ALLOWED))];

    const said =
      since === undefined
        ? []
        : (yield* Effect.forEach(all, (one) =>
            Effect.map(wordsIn(load, one, { most: MOST_STEPS + 1, since }, ofWork.has(one)), ({ words }) => words),
          )).flat();
    const allowed = since === undefined ? [] : yield* allowedSince(since, MOST_STEPS);
    const whole = inOrder([...said, ...passed, ...declined, ...allowed].filter(({ at }) => at >= (since ?? Infinity)));
    const window = fitting(whole);
    if (
      named.length > 0 &&
      (window.length < whole.length || whole.some((one) => one._tag === "Said" && one.text.length > LONGEST_WORD))
    ) {
      yield* Effect.logInfo("An approver does not hear what a request goes by: too much was said since", {
        threadId: id,
      });
      return undefined;
    }

    const isPointedAt = ({ id: its, place }: Placed) =>
      [...pointedAt.keys()].some((key) => its === `heard ${key}` || (place !== undefined && key === keyOf(place)));
    const answered = new Set([...usual, ...window].map((step) => (step._tag === "Said" ? step.answering : undefined)));
    const others = heard.filter((step) => !(step._tag === "Heard" && answered.has(step.heard.trim())));
    const steps = inOrder([...usual, ...window, ...others]);

    const elsewhereOf = ({ place, in: from = place?.threadId, at }: Placed) => {
      const thread = from === undefined || ofWork.has(from) ? undefined : load.titleOf(from);
      return thread === undefined ? {} : { elsewhere: { thread, at } };
    };
    const canGoBy = (index: number, action: Action) => {
      const step = steps[index];
      return step !== undefined && step._tag === "Said" && step.allowed !== nameOf(action);
    };

    return {
      projectIds: new Set([...line.map(({ projectId }) => projectId), ...elsewhere.values()]),
      steps: steps.map((one) => {
        const { at: _at, id: _id, in: _in, place: _place, allowed: _allowed, corrected: _corrected, ...step } = one;
        const pointed = isPointedAt(one) ? { isNamed: true as const } : {};
        return cut(step._tag === "PassedOn" ? step : { ...step, ...pointed, ...elsewhereOf(one) });
      }),
      placeOf: (index) => steps[index]?.place,
      canGoBy,
      canRefuseBy: (index, action) =>
        canGoBy(index, action) && [undefined, nameOf(action)].includes(steps[index]?.corrected),
      hasSaidSince: (time) => own.some(({ at }) => at > time) || askedFor.some((at) => at > time),
    };
  });
});
