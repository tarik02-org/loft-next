import { ask } from "@loft/database/Store";
import type { Citation, Step } from "@loft/domain/Citation";
import { NotFound } from "@loft/domain/error";
import { evidentSecret } from "@loft/domain/evidentSecret";
import { citedBelow } from "@loft/domain/Mention";
import { fragmentId } from "@loft/domain/Reference";
import type { Fragment, Reference, Selected } from "@loft/domain/Reference";
import type { ItemPlace } from "@loft/domain/Search";
import { writerOf } from "@loft/domain/Speaker";
import type { TextRange } from "@loft/utils/SearchWords";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { History } from "../history/History.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import { linkingText } from "../history/told.ts";
import type { Telling } from "../history/told.ts";
import { ThreadStoreLive } from "../history/ThreadStoreLive.ts";
import { PluginRegistry } from "../registry/PluginRegistry.ts";
import { linksToWords } from "../search/markdownText.ts";
import { makeSearched, shownAt } from "./finding.ts";
import { quotesIn } from "./quotes.ts";
import { References } from "./References.ts";
import { CITED, textsOf } from "./texts.ts";
import type { ItemText } from "./texts.ts";

/** Items other than messages that are looked through at once. */
const PAGE = 200;
const OTHERS = ["Assistant", "ToolResult", "Report", "Outcome", "Wake", "Plugin"] as const;

interface Candidate {
  readonly item: Thread.Item;
  readonly text: ItemText;
  readonly search: ReturnType<typeof makeSearched>;
}

const isSame = (one: ItemPlace, other: ItemPlace): boolean =>
  one._tag === other._tag &&
  (one._tag !== "Call" || (other._tag === "Call" && one.callId === other.callId)) &&
  (one._tag !== "Happening" || (other._tag === "Happening" && one.index === other.index));

/**
 * What an agent may quote from an item. What it thought and what it gave to calls are its own words, among them the
 * reason that is looked for. What a message quotes was said elsewhere, and is no reason here.
 */
const quotable = ({ position, content }: Thread.Item): ReadonlyArray<ItemText> =>
  textsOf({ position, content }).filter(
    ({ path, text }) => text !== "" && !path.startsWith(CITED) && (content._tag !== "Assistant" || path === "/text"),
  );

const candidatesIn = (items: ReadonlyArray<Thread.Item>): ReadonlyArray<Candidate> =>
  items.toReversed().flatMap((item) => quotable(item).map((text) => ({ item, text, search: makeSearched(text) })));

const referenceTo = (
  threadId: Thread.ThreadId,
  { createdAt, position }: Thread.Item,
  text: ItemText,
  { start, end }: TextRange,
): Reference => ({
  threadId,
  position,
  path: text.path,
  start,
  end,
  words: shownAt(text, { start, end })?.words ?? "",
  who: text.who,
  at: text.cited?.at ?? createdAt,
});

/** How words that a message quotes came to it: the way that they had, and that somebody handed them on there. */
function wayTo(
  place: Fragment,
  { content, createdAt }: Thread.Item,
  cited: Citation,
  title: string,
): ReadonlyArray<Step> {
  const comment = citedBelow(linkingText(content))
    .citations.flatMap((one) => (one.id === cited.id && one.comment !== "" ? [one.comment] : []))
    .join("\n");
  const isTold = comment !== "" && evidentSecret(comment) === undefined;
  return [
    // Without the title of a thread, it is this one.
    ...(cited.way ?? [
      { _tag: "Thread" as const, id: cited.id, title: cited.thread ?? title, who: cited.who, at: cited.at },
    ]),
    {
      _tag: "Thread",
      id: fragmentId(place),
      title,
      who: content._tag === "User" ? writerOf(content) : "agent",
      at: createdAt,
      ...(isTold ? { comment } : {}),
    },
  ];
}

/** What a link to words calls them is how they begin, and was said there. What is said of them has all of the link. */
const isInLabel = (text: string, { start, end }: TextRange): boolean =>
  linksToWords(text).some((link) => start >= link.start && end <= link.end && end - start < link.end - link.start);

const lookFor = (
  threadId: Thread.ThreadId,
  quotes: ReadonlyArray<string>,
  candidates: ReadonlyArray<Candidate>,
  isBeginning: boolean,
): Reference | undefined => {
  for (const quote of quotes) {
    for (const { item, text, search } of candidates) {
      const range = search(quote, { wholeWords: true }).find((one) => !isInLabel(text.text, one));
      if (range !== undefined && (!isBeginning || range.atStart)) {
        return referenceTo(threadId, item, text, range);
      }
    }
  }
  return undefined;
};

export const makeReferences = Effect.fn("makeReferences")(function* () {
  const history = yield* History;
  const threads = yield* ThreadStore;
  const repeating = (yield* PluginRegistry).repeating;
  /** Notes, for one, tell an agent of reasons from other threads. */
  const isRepeated = ({ content }: Thread.Item) => content._tag === "ToolResult" && repeating.has(content.name);

  const lookBefore = Effect.fnUntraced(function* (
    threadId: Thread.ThreadId,
    quotes: ReadonlyArray<string>,
    before: number,
    isBeginning = false,
  ) {
    const messages = yield* history.itemsBefore(threadId, before, { kinds: ["User"], most: Number.MAX_SAFE_INTEGER });
    const byPerson = messages.filter(({ content }) => content._tag === "User" && writerOf(content) === "person");
    const inMessages =
      lookFor(threadId, quotes, candidatesIn(byPerson), isBeginning) ??
      lookFor(threadId, quotes, candidatesIn(messages.filter((item) => !byPerson.includes(item))), isBeginning);
    if (inMessages !== undefined || quotes.length === 0) {
      return inMessages;
    }
    let position = before;
    for (;;) {
      const items = yield* history.itemsBefore(threadId, position, { kinds: OTHERS, most: PAGE });
      const found = lookFor(threadId, quotes, candidatesIn(items.filter((item) => !isRepeated(item))), isBeginning);
      const [first] = items;
      if (found !== undefined || first === undefined || items.length < PAGE) {
        return found;
      }
      position = first.position;
      yield* Effect.yieldNow;
    }
  });

  const textAt = Effect.fnUntraced(function* (
    { threadId, position }: Pick<Fragment, "threadId" | "position">,
    isWanted: (text: ItemText) => boolean,
    tell: Telling = Effect.succeed,
  ) {
    const found = yield* history.itemAt(threadId, position);
    const [item] = found === undefined ? [] : yield* tell([found.item]);
    const texts = item === undefined ? [] : textsOf(item).filter(isWanted);
    return found === undefined || item === undefined || texts.length === 0
      ? yield* new NotFound({ entity: "Message", id: `${threadId}/${position}` })
      : { ...found, item, texts };
  });

  const read = Effect.fnUntraced(function* (fragment: Fragment, tell?: Telling) {
    const { threadId, position, path, start, end } = fragment;
    const { item, texts, branchId, isCurrent } = yield* textAt(
      { threadId, position },
      (text) => text.path === path,
      tell,
    );
    const [text] = texts;
    const shown = text === undefined ? undefined : shownAt(text, { start, end });
    const thread = yield* ask(threads.meta(threadId));
    if (text === undefined || shown === undefined || thread === undefined) {
      return yield* new NotFound({ entity: "Content", id: `${threadId}/${position}${path}` });
    }
    const reference: Reference = {
      ...referenceTo(threadId, item, text, { start, end }),
      ...(text.cited === undefined ? {} : { way: wayTo(fragment, item, text.cited, thread.title) }),
    };
    return {
      title: thread.title,
      shown: {
        reference,
        place: text.place,
        nth: shown.nth,
        isWhole: start === 0 && end === text.text.length,
        branchId: isCurrent ? null : branchId,
      },
    };
  });

  const find = Effect.fn("References.find")(function* (
    { threadId, place, path, words, nth = 0 }: Selected,
    tell?: Telling,
  ) {
    const { position } = place;
    const { item, texts } = yield* textAt(
      { threadId, position },
      (text) => (path === undefined ? isSame(text.place, place) : text.path === path),
      tell,
    );
    for (const text of texts) {
      const found = words === undefined ? [] : makeSearched(text)(words, { wholeWords: false });
      // One that is not there as often as on the page is another one, unless there is no other.
      const range =
        words === undefined
          ? { start: 0, end: text.text.length }
          : (found[nth] ?? (found.length === 1 ? found[0] : undefined));
      if (range !== undefined && (range.start < range.end || (path !== undefined && text.text === ""))) {
        return referenceTo(threadId, item, text, range);
      }
    }
    return yield* new NotFound({ entity: "Content", id: `${threadId}/${position}` });
  });

  const readInReferences = Effect.fn("References.read")((fragment: Fragment, tell?: Telling) =>
    Effect.map(read(fragment, tell), ({ shown }) => shown),
  );

  const cite = Effect.fn("References.cite")(function* (fragment: Fragment, tell?: Telling) {
    const { title, shown } = yield* read(fragment, tell);
    const { words, who, at, way } = shown.reference;
    return {
      id: fragmentId(fragment),
      words: evidentSecret(words) === undefined ? words : "",
      who,
      at,
      thread: title,
      ...(way === undefined ? {} : { way }),
    };
  });

  const quoted: References["Service"]["quoted"] = Effect.fn("References.quoted")(function* (
    { threadId, callId },
    reason,
  ) {
    const position = yield* history.callAt(threadId, callId);
    if (position === undefined) {
      return undefined;
    }
    const reference = yield* lookBefore(threadId, quotesIn(reason), position);
    if (reference !== undefined) {
      return { reference, isQuoted: true };
    }
    const [answered] = yield* history.itemsBefore(threadId, position, {
      kinds: ["User", "Report", "Outcome"],
      most: 1,
    });
    const [text] = answered === undefined ? [] : textsOf(answered);
    return answered === undefined || text === undefined || text.text === ""
      ? undefined
      : {
          reference: referenceTo(threadId, answered, text, { start: 0, end: text.text.length }),
          isQuoted: false,
        };
  });

  const quotedIn: References["Service"]["quotedIn"] = Effect.fn("References.quotedIn")(function* (
    threadId,
    reason,
    { isBeginning } = { isBeginning: false },
  ) {
    // An explicit quotation can be a single word or emoji, too short to infer from a reason.
    const quotes = quotesIn(reason);
    const reference = yield* lookBefore(
      threadId,
      quotes.length === 0 ? [reason] : quotes,
      Number.MAX_SAFE_INTEGER,
      isBeginning,
    );
    return reference === undefined ? undefined : { reference, isQuoted: true };
  });

  return References.of({ find, read: readInReferences, cite, quoted, quotedIn });
});

export const ReferencesLive = Layer.effect(References, makeReferences()).pipe(Layer.provide(ThreadStoreLive));
