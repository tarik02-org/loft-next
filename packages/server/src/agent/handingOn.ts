import { MAX_SIZE } from "@loft/domain/Attachment";
import type { Citation } from "@loft/domain/Citation";
import { parseMentionLink, renderMention } from "@loft/domain/Mention";
import { mimeTypeOf } from "@loft/domain/mimeType";
import { fragmentId, parseFragmentId, parseMessagePlace } from "@loft/domain/Reference";
import type * as Thread from "@loft/domain/Thread";
import * as Tool from "@loft/engine/Tool";
import * as ByteSource from "@loft/utils/ByteSource";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { forwardedLine } from "../access/outputs.ts";
import { Attachments } from "../files/Attachments.ts";
import { References } from "../references/References.ts";
import { linksToWords } from "../search/markdownText.ts";
import { Forwards } from "../threads/Forwards.ts";
import type { HandedOn } from "../threads/Forwards.ts";
import { makeReadable } from "../threads/readable.ts";
import { makeFamilyRead } from "./familyAccess.ts";
import type { Asker } from "../threads/readable.ts";
import { baseName } from "./copyTools.ts";
import { Places } from "./Places.ts";

/** How an agent names what was said. */
export const NAMED =
  "`loft:message/…` links, `loft:message/<thread>/<position>`, or words from this conversation, where the beginning of a message and … is all of it";
/** What tools that write to others take, beside what the agent says itself. */
export const Forward = Schema.optionalKey(
  Schema.Array(Schema.NonEmptyString).annotate({
    description: `What was said, as it is with its files: ${NAMED}`,
  }),
);
/** The same for files of its own. That they may be read is looked at in `holding.ts`, by the arguments. */
export const Files = Schema.optionalKey(
  Schema.Array(Schema.Struct({ at: Schema.String, path: Schema.NonEmptyString })).annotate({
    description: "Files to go along",
  }),
);
interface Given {
  readonly forward?: typeof Forward.Type | undefined;
  readonly files?: typeof Files.Type | undefined;
}

const CUT = /(?:…|\.\.\.)$/;

interface Looked extends Pick<HandedOn, "citations" | "lines"> {
  readonly attachments: ReadonlyArray<{ readonly name: string }>;
}
/** A message as a person is asked about it: with all that goes along. */
export const shownWith = (message: string, { lines, citations, attachments }: Looked): string =>
  [
    message,
    ...citations.map((one, index) => forwardedLine(one, lines[index]?.label ?? "")),
    ...(attachments.length === 0 ? [] : [`Files: ${attachments.map(({ name }) => name).join(", ")}`]),
  ].join("\n\n");

/** Reads what an agent hands on, as far as it may read that itself. */
export const makeHandingOn = Effect.fn("makeHandingOn")(function* ({
  id: threadId,
  projectId,
}: Pick<Thread.Thread, "id" | "projectId">) {
  const attachments = yield* Attachments;
  const forwards = yield* Forwards;
  const places = yield* Places;
  const references = yield* References;
  const authorize = yield* makeFamilyRead();
  const readable = yield* makeReadable(projectId);

  type Checks = Array<Effect.Effect<void, Tool.ToolFailure>>;
  const placesOf = Effect.fnUntraced(function* (given: string, call: Asker, checks?: Checks) {
    const gone = Tool.failed(`There is no such message, or it is in a zone you cannot reach: ${given}`);
    const mayRead = (id: Thread.ThreadId) =>
      Effect.flatMap(readable.thread(id, call), (thread) =>
        thread === undefined ? gone : authorize(call, thread, checks),
      );
    const wholeAt = (id: Thread.ThreadId, position: number) =>
      Effect.andThen(
        mayRead(id),
        Effect.catchTag(forwards.wholeAt(id, position), "NotFound", () => gone),
      );

    const target = parseMentionLink(given);
    if (target !== undefined) {
      if (target.plugin !== undefined || target.kind !== "message") {
        return yield* Tool.failed(`${given} is no link to a message`);
      }
      const fragment = parseFragmentId(target.id);
      if (fragment !== undefined) {
        yield* mayRead(fragment.threadId);
        return [fragmentId(fragment)];
      }
      const place = parseMessagePlace(target.id);
      if (place !== undefined && place.path === undefined) {
        return yield* wholeAt(place.threadId, place.position);
      }
      return yield* gone;
    }
    if (given.startsWith("loft:message/")) {
      return yield* gone;
    }
    const found = yield* references.quotedIn(threadId, given.replace(CUT, "").trim(), {
      isBeginning: CUT.test(given),
    });
    if (found === undefined) {
      return yield* Tool.failed(`Nobody said this here: ${Excerpt.start(given, 200)}`);
    }
    const { reference } = found;
    return CUT.test(given) ? yield* wholeAt(threadId, reference.position) : [fragmentId(reference)];
  });

  const toldPlacesOf = Effect.fnUntraced(function* (given: string, call: Asker, checks?: Checks) {
    const found = yield* placesOf(given.trim(), call, checks);
    for (const id of found) {
      const place = parseFragmentId(id);
      if (place === undefined || !(yield* readable.isTold(place, call))) {
        return yield* Tool.failed("There is no such message, or it is not for whoever wrote here from outside.");
      }
    }
    return found;
  });
  const allPlacesOf = Effect.fnUntraced(function* (forward: ReadonlyArray<string>, call: Asker) {
    const checks: Checks = [];
    const found = yield* Effect.forEach(forward, (one) => toldPlacesOf(one, call, checks));
    // While someone decided about a later link, an earlier one could have moved.
    yield* Effect.all(checks.slice(0, -1), { discard: true });
    return found.flat();
  });

  const opened = Effect.fnUntraced(function* ({ at, path }: { readonly at: string; readonly path: string }) {
    const file = yield* (yield* places.named(threadId, at)).openFile(path, MAX_SIZE);
    const name = baseName(path);
    return { file, name, mimeType: mimeTypeOf(name) };
  });
  const nameOf = (given: { readonly at: string; readonly path: string }) =>
    Effect.scoped(Effect.map(opened(given), ({ name }) => ({ name })));
  const copied = Effect.fnUntraced(function* (given: { readonly at: string; readonly path: string }) {
    const { file, ...named } = yield* opened(given);
    return yield* attachments
      .add({ ...named, content: ByteSource.content(file) }, null)
      .pipe(
        Effect.catchTag(["BlobProblem", "FileTooLarge"], ({ message }) =>
          Tool.failed(`${named.name} could not be taken along: ${message}`),
        ),
      );
  }, Effect.scoped);

  return {
    /** What would go along, for the person who is asked about it. It fails where that could not be. */
    look: Effect.fnUntraced(function* ({ forward = [], files = [] }: Given, call: Asker) {
      const handed = yield* Effect.catchTag(
        forwards.look(yield* allPlacesOf(forward, call), yield* readable.told(call)),
        "NotFound",
        Tool.toFailure,
      );
      const own = yield* Effect.forEach(files, nameOf);
      return { ...handed, attachments: [...handed.attachments, ...own] } satisfies Looked;
    }),
    /** With copies of the files, for a message that is sent now. Only a day later they are gone if it is not. */
    take: Effect.fnUntraced(function* ({ forward = [], files = [] }: Given, call: Asker) {
      if (forward.length + files.length === 0) {
        return undefined;
      }
      const handed = yield* Effect.catchTag(
        forwards.gather(yield* allPlacesOf(forward, call), yield* readable.told(call)),
        ["NotFound", "Rejected"],
        Tool.toFailure,
      );
      const own = yield* Effect.forEach(files, copied);
      return { ...handed, attachments: [...handed.attachments, ...own] } satisfies HandedOn;
    }),
    /** Has the files stay in the agent's own project, where they are shown and handed on later. */
    keep: (handed: HandedOn | undefined) =>
      Effect.catchTag(
        attachments.claim(
          (handed?.attachments ?? []).map(({ id }) => id),
          projectId,
        ),
        "NotFound",
        Tool.toFailure,
      ),
    /**
     * An answer of the agent with what it quotes by links. What it calls them is no matter: they get the words that were
     * said there. A link that leads to nothing which it may read becomes words of its own.
     */
    quoting: Effect.fnUntraced(function* (text: string, call: Asker) {
      const citations = new Map<string, Citation>();
      const told = yield* readable.told(call);
      let all = "";
      let from = 0;
      for (const { start, end, href, label, isAlone } of linksToWords(text)) {
        const found = yield* Effect.option(
          Effect.flatMap(toldPlacesOf(href, call), (ids) => forwards.look(isAlone ? ids : ids.slice(0, 1), told)),
        );
        const { lines = [], citations: cited = [] } = found._tag === "Some" ? found.value : {};
        // Within a sentence there is room for one.
        const quoted = isAlone ? lines : lines.slice(0, 1);
        for (const one of cited.filter(({ id }) => quoted.some((line) => line.id === id))) {
          citations.set(one.id, parseFragmentId(one.id)?.threadId === threadId ? { ...one, thread: null } : one);
        }
        const links = quoted.map(({ id, label: words }) => renderMention({ kind: "message", id, label: words }));
        all += text.slice(from, start) + (links.length === 0 ? label : links.join("\n\n"));
        from = end;
      }
      return { text: all + text.slice(from), citations: [...citations.values()] };
    }),
  };
});
export type HandingOn = Effect.Success<ReturnType<typeof makeHandingOn>>;
