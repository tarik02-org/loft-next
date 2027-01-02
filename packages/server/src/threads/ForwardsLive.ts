import { AttachmentId } from "@loft/domain/Attachment";
import type { Attachment } from "@loft/domain/Attachment";
import type { Capture } from "@loft/domain/Capture";
import { labelOf, looseFiles } from "@loft/domain/Citation";
import type { Citation, SpokenOf } from "@loft/domain/Citation";
import { NotFound, Rejected } from "@loft/domain/error";
import { citedBelow, withCitations } from "@loft/domain/Mention";
import type { CitedWords } from "@loft/domain/Mention";
import { fragmentId, parseFragmentId } from "@loft/domain/Reference";
import type { Fragment } from "@loft/domain/Reference";
import type * as Thread from "@loft/domain/Thread";
import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import { Attachments, UNREADABLE, unreadable } from "../files/Attachments.ts";
import { History } from "../history/History.ts";
import { isWordless } from "../history/render/citations.ts";
import { citationsIn, linkingText } from "../history/told.ts";
import { attachedAt, namedIn } from "../references/finding.ts";
import { References } from "../references/References.ts";
import { CITED, textsOf } from "../references/texts.ts";
import { Forwards } from "./Forwards.ts";
import type { HandedOn, QuotedFor, ToldOf } from "./Forwards.ts";

type Range = Pick<Fragment, "path" | "start" | "end">;
/** Of what was quoted there already, the number of that. */
type Part = Range & { readonly cited?: number };

const TEXT = "/text";
const allOf = (path: string, text: string): Range => ({ path, start: 0, end: text.length });
const quotedAll = (words: string, index: number): Part => ({ ...allOf(`${CITED}${index}/words`, words), cited: index });

/** The parts of a place, each of which somebody else may have said: what a message says itself, and what it quotes. */
function partsOf({ path, start, end }: Range, content: Thread.ItemContent, isWhole: boolean): ReadonlyArray<Part> {
  const known = citationsIn(content);
  const itself = known.findIndex(
    ({ words }, index) => path === `${CITED}${index}/words` && end - start === words.length,
  );
  if (itself !== -1) {
    return [{ path, start, end, cited: itself }];
  }
  if (path !== TEXT || (content._tag !== "User" && known.length === 0)) {
    return [{ path, start, end }];
  }
  const { lineComments = [], request } = content._tag === "User" ? content : {};
  const text = linkingText(content).slice(start, end);
  const { body, citations } = citedBelow(text);
  const below = [...new Set(citations.map(({ id }) => id))].map((id) => known.findIndex((one) => one.id === id));
  // What is gone since before it was sent, the text alone has the beginning of. Old messages quote within a sentence.
  const isApart = !below.includes(-1) && text.startsWith(body);
  // What an agent quotes may stand anywhere in its text.
  const within = content._tag === "User" || !isWhole ? [] : [...known.keys()].filter((index) => !below.includes(index));
  const parts = [
    ...(isApart ? (body.trim() === "" ? [] : [{ path, start, end: start + body.length }]) : [{ path, start, end }]),
    ...[...below, ...within].flatMap((index) => {
      const citation = known[index];
      return citation === undefined ? [] : [quotedAll(citation.words, index)];
    }),
    ...(isWhole
      ? [
          ...lineComments.map(({ comment }, index) => allOf(`/lineComments/${index}/comment`, comment)),
          ...(request === undefined ? [] : [allOf("/request/body", request.body)]),
        ].filter((part) => part.end > 0)
      : []),
  ];
  // One that has only files is a place all the same, as that says where these are from.
  return parts.length === 0 ? [{ path, start, end }] : parts;
}

/** What the words of a part speak of among the files and captures of their message. */
function spokenOfIn(part: Range, content: Thread.ItemContent): ReadonlyArray<SpokenOf> {
  if (part.path === TEXT) {
    return content._tag === "User" ? attachedAt(content.text, part) : [];
  }
  const { lineComments = [] } = content._tag === "User" ? content : {};
  const commented = lineComments.find((_, index) => part.path === `/lineComments/${index}/comment`);
  if (commented !== undefined) {
    return namedIn(commented.comment.slice(part.start, part.end)).spokenOf;
  }
  const cited = citationsIn(content).find((_, index) => part.path === `${CITED}${index}/words`);
  return (cited?.spokenOf ?? []).flatMap((one) =>
    one.start >= part.start && one.end <= part.end
      ? [{ ...one, start: one.start - part.start, end: one.end - part.start }]
      : [],
  );
}

/** All of it with other files in the place of these; without those that there are none for. */
function withFiles(handed: HandedOn, files: ReadonlyMap<AttachmentId, Attachment>): HandedOn {
  const other = (all: ReadonlyArray<Attachment>) => all.flatMap(({ id }) => files.get(id) ?? []);
  return {
    lines: handed.lines,
    citations: handed.citations.map((citation) => {
      const { files: came, spokenOf } = citation;
      return came === undefined && spokenOf === undefined
        ? citation
        : {
            ...citation,
            ...(came === undefined ? {} : { files: other(came) }),
            ...(spokenOf === undefined
              ? {}
              : {
                  spokenOf: spokenOf.flatMap((one) => {
                    const id = one.kind === "attachment" ? files.get(AttachmentId.make(one.id))?.id : one.id;
                    return id === undefined ? [] : [{ ...one, id }];
                  }),
                }),
          };
    }),
    attachments: other(handed.attachments),
    captures: handed.captures.map((capture) => ({
      ...capture,
      attachmentIds: capture.attachmentIds.flatMap((id) => files.get(id)?.id ?? []),
    })),
  };
}

export const makeForwards = Effect.fn("makeForwards")(function* () {
  const attachments = yield* Attachments;
  const history = yield* History;
  const references = yield* References;

  /** With `hasLoose`, files come also with all that a message says itself, and not only with the whole of it. */
  const lookAt = Effect.fnUntraced(function* (id: string, told?: ToldOf, hasLoose = false) {
    const fragment = parseFragmentId(id);
    const found = fragment === undefined ? undefined : yield* history.itemAt(fragment.threadId, fragment.position);
    const tell = fragment === undefined ? undefined : told?.(fragment.threadId);
    const [item] = found === undefined ? [] : tell === undefined ? [found.item] : yield* tell([found.item]);
    if (fragment === undefined || found === undefined || item === undefined) {
      return yield* new NotFound({ entity: "Message", id });
    }
    const { content } = item;
    const textIn = (of: Thread.Item) => textsOf(of).find(({ path }) => path === fragment.path)?.text;
    const [written = "", text] = [textIn(found.item), textIn(item)];
    const isAll = fragment.start === 0 && fragment.end === written.length;
    // Some words of a text that says something else for them are nowhere in it.
    if (text === undefined || (!isAll && text !== written)) {
      return yield* new NotFound({ entity: "Message", id });
    }
    const isWhole = fragment.path === TEXT && isAll;
    const range = isAll ? { ...fragment, end: text.length } : fragment;
    const parts = partsOf(range, content, isWhole);
    const cited = citationsIn(content);
    // Above what it quotes, all that a message says itself is a place of its own.
    const isBody =
      hasLoose && !isAll && fragment.path === TEXT && range.start === 0 && range.end === citedBelow(text).body.length;
    const attached = "attachments" in content && (isWhole || isBody) ? (content.attachments ?? []) : [];
    const files = isBody ? looseFiles({ ...content, attachments: attached, citations: cited }) : attached;
    const captures = isWhole && (content._tag === "User" || content._tag === "Report") ? (content.captures ?? []) : [];
    const own = looseFiles({ attachments: files, captures, citations: cited });
    const citations = yield* Effect.forEach(
      parts,
      Effect.fnUntraced(function* ({ cited: index, ...part }, nth) {
        const citation = yield* references.cite({ ...fragment, ...part }, tell);
        const came = index === undefined ? (nth === 0 ? own : []) : (cited[index]?.files ?? []);
        const along = new Set<string>([...files, ...came].map((file) => file.id));
        // The title of a capture is not of who said the rest, also where the capture stays behind.
        const spokenOf = spokenOfIn(part, content).filter((one) => one.kind === "capture" || along.has(one.id));
        const isNamed = spokenOf.length > 0 && citation.words !== "";
        // What is said of lines is no Markdown, and would have the links in it.
        const words = part.path.startsWith("/lineComments/") ? namedIn(citation.words).words : citation.words;
        return {
          ...citation,
          ...(came.length === 0 ? {} : { files: came }),
          ...(isNamed ? { words, spokenOf } : {}),
        };
      }),
    );
    const nameOf = ({ files: came = [] }: Citation, nth: number) =>
      [...(nth === 0 ? captures.map(({ title }) => title) : []), ...came.map(({ name }) => name)].join(", ");
    return {
      citations: citations.map((citation, nth) => ({
        citation,
        label: labelOf(citation.words === "" && isWordless(citation) ? nameOf(citation, nth) : citation.words),
      })),
      attachments: [...files, ...citations.flatMap((citation) => citation.files ?? [])],
      captures,
    };
  });
  type Found = Effect.Success<ReturnType<typeof lookAt>>;

  const lineOf = ({ citation, label }: Found["citations"][number], comment: string): CitedWords => ({
    kind: "message",
    id: citation.id,
    label,
    comment,
  });

  const handedOf = (found: ReadonlyArray<Found>): HandedOn => {
    const all = new Map(found.flatMap(({ citations }) => citations.map((one) => [one.citation.id, one] as const)));
    return {
      lines: [...all.values()].map((one) => lineOf(one, "")),
      citations: [...all.values()].map(({ citation }) => citation),
      attachments: [...new Map(found.flatMap((one) => one.attachments.map((file) => [file.id, file]))).values()],
      captures: found.flatMap(({ captures }) => captures),
    };
  };

  /** Those that a message has already stay its own: it was taken back with them, and is sent anew. */
  const withoutCaptures = (found: Found, own: ReadonlyArray<Capture> = []): Found => {
    const has = (capture: Capture) => own.some(({ id }) => id === capture.id);
    const left = new Set(found.captures.filter(has).flatMap(({ attachmentIds }) => attachmentIds));
    return {
      ...found,
      captures: found.captures.filter((capture) => !has(capture)),
      attachments: found.attachments.filter(({ id }) => !left.has(id)),
    };
  };

  const copied = Effect.fnUntraced(function* (handed: HandedOn) {
    const copies = yield* Effect.forEach(handed.attachments, ({ id, name }) =>
      attachments.again(id).pipe(
        Effect.catchTag(UNREADABLE, unreadable(`The file “${name}” could not be read: `)),
        Effect.map((copy) => [[id, copy] as const]),
        // An answer quotes files of another project, which may be deleted since. The words are here all the same.
        Effect.catchTag("NotFound", () => Effect.succeed([])),
      ),
    );
    return withFiles(handed, new Map(copies.flat()));
  });

  const look = Effect.fn("Forwards.look")(function* (places: ReadonlyArray<string>, told?: ToldOf) {
    return handedOf(yield* Effect.forEach(new Set(places), (place) => lookAt(place, told)));
  });

  const gather = Effect.fn("Forwards.gather")(function* (places: ReadonlyArray<string>, told?: ToldOf) {
    return yield* copied(yield* look(places, told));
  });

  const quoted = Effect.fn("Forwards.quoted")(function* (text: string, at: QuotedFor) {
    const { body, citations } = citedBelow(text);
    const edited =
      at.threadId === undefined || at.position === undefined
        ? undefined
        : yield* history.itemAt(at.threadId, at.position);
    const known = new Set(edited === undefined ? [] : citationsIn(edited.item.content).map(({ id }) => id));
    const places = new Set(
      citations.flatMap(({ id }) => (known.has(id) || parseFragmentId(id)?.threadId === at.threadId ? [] : [id])),
    );
    const looked = yield* Effect.forEach(places, (id) =>
      lookAt(id, undefined, true).pipe(
        Effect.catchTag("NotFound", () => {
          const label = citations.find((line) => line.id === id)?.label ?? "";
          return new Rejected({
            reason: { _tag: "Invalid" },
            detail: `“${label}” was deleted. Remove the quote to send the rest.`,
          });
        }),
        Effect.map((one) => [id, withoutCaptures(one, at.captures)] as const),
      ),
    );
    const found = new Map(looked);
    if (found.size === 0) {
      return { text };
    }

    const said = new Set<string>();
    const lines = citations
      .flatMap((line) => {
        const parts = found.get(line.id)?.citations ?? [];
        return parts.length === 0 ? [line] : parts.map((one, nth) => lineOf(one, nth === 0 ? line.comment : ""));
      })
      .filter(({ id, comment }) => {
        const isNew = !said.has(id);
        said.add(id);
        return isNew || comment !== "";
      });
    const handed = yield* copied(handedOf([...found.values()]));
    return { text: withCitations(body, lines), handed: { ...handed, lines: [] } };
  });

  const again = Effect.fn("Forwards.again")(function* (handed: HandedOn) {
    const copies = yield* Effect.forEach(handed.attachments, (file) =>
      Effect.map(Effect.option(attachments.again(file.id)), (copy) => [file, Option.getOrUndefined(copy)] as const),
    );
    return {
      handed: withFiles(
        handed,
        new Map(copies.flatMap(([{ id }, copy]) => (copy === undefined ? [] : [[id, copy] as const]))),
      ),
      missing: copies.flatMap(([{ name }, copy]) => (copy === undefined ? [name] : [])),
    };
  });

  const wholeAt = Effect.fn("Forwards.wholeAt")(function* (threadId: ThreadId, position: number) {
    const found = yield* history.itemAt(threadId, position);
    const texts = found === undefined ? [] : textsOf({ position, content: found.item.content });
    const main = texts.find(({ path }) => path === TEXT);
    const hasFiles = found !== undefined && "attachments" in found.item.content;
    const said =
      main !== undefined && (main.text !== "" || hasFiles)
        ? [main]
        : texts.filter(({ path, text }) => text !== "" && /^\/(?:summary$|happenings\/)/.test(path));
    return said.length === 0
      ? yield* new NotFound({ entity: "Message", id: `${threadId}/${position}` })
      : said.map(({ path, text }) => fragmentId({ threadId, position, ...allOf(path, text) }));
  });

  return Forwards.of({ look, gather, quoted, again, wholeAt });
});

export const ForwardsLive = Layer.effect(Forwards, makeForwards());
