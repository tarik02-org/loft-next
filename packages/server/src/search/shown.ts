import { SAY_TOOL } from "@loft/domain/OwnTool";
import type { ReadArguments } from "@loft/domain/OwnTool";
import { inWords } from "@loft/domain/providerWords";
import * as JsonText from "@loft/utils/JsonText";
import { citedBelow, replaceMentions } from "@loft/domain/Mention";
import type { ItemPlace, Match } from "@loft/domain/Search";
import type * as Thread from "@loft/domain/Thread";
import * as SearchWords from "@loft/utils/SearchWords";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";

import type { NotesOfCalls } from "./CallNotes.ts";
import { markdownText } from "./markdownText.ts";

// What the app shows of a thread, once all in it is unfolded. The app looks for a match in the row of its place by
// number, so texts of a place are in the order in which the row has them, in elements with `data-find`.

/** A text in which something can be counted. */
type Shown = (phrase: string) => number;

const plain = (text: string): Shown => {
  const folded = SearchWords.fold(text);
  return (phrase) => SearchWords.countIn(folded, phrase);
};

/** Parsing takes long, so only a text that has the longest word of a phrase is parsed, and once. */
const markdown = (text: string, options: { readonly lineBreaks: boolean }): Shown => {
  const source = SearchWords.fold(text);
  let shown: string | undefined;
  return (phrase) => {
    if (!source.includes(SearchWords.longestWord(phrase))) {
      return 0;
    }
    shown ??= SearchWords.fold(markdownText(text, options));
    return SearchWords.countIn(shown, phrase);
  };
};

const texts = (...all: ReadonlyArray<unknown>): ReadonlyArray<Shown> =>
  all.flatMap((text) => (typeof text === "string" && text !== "" ? [plain(text)] : []));

/** What a person says of what is cited: what they speak of there is shown by its name. */
const saidOf = (all: ReadonlyArray<{ readonly comment: string }>): ReadonlyArray<Shown> =>
  texts(...all.map(({ comment }) => replaceMentions(comment, ({ label }) => label)));

/** Which arguments stand in the row of a call, where not all of them do. */
const IN_ROW: { readonly [Name in keyof ReadArguments]?: ReadonlyArray<keyof ReadArguments[Name]> } = {
  bash: ["description", "command"],
  codemode: ["code"],
  look: ["text", "path", "commit"],
  search_threads: ["words", "who"],
  read_thread: [],
  read: ["path"],
  write: ["path", "content"],
  edit: ["path", "edits"],
};
const inRow: ReadonlyMap<string, ReadonlyArray<string>> = new Map(Object.entries(IN_ROW));

/** What stands in the row of a call, but for what it answered. */
const callTexts = ({ name, arguments: given }: Thread.ToolCall): ReadonlyArray<Shown> => {
  const values = inRow.get(name)?.map((key) => given[key]) ?? Object.values(given);
  return texts(
    ...values.map((value) => (value === undefined || typeof value === "string" ? value : JsonText.of(value))),
  );
};

interface ShownPlace {
  readonly place: ItemPlace;
  readonly texts: Array<Shown>;
}

const MOST_AT_ONCE = Duration.toMillis("10 millis");

/** So that a long thread keeps nobody else waiting, and ends when nobody waits for it. */
const makeGivingWay = Effect.fn("makeGivingWay")(function* () {
  let since = yield* Clock.currentTimeMillis;
  return Effect.fnUntraced(function* () {
    if ((yield* Clock.currentTimeMillis) - since >= MOST_AT_ONCE) {
      yield* Effect.yieldNow;
      since = yield* Clock.currentTimeMillis;
    }
  });
});

/** A thread as it is shown, which is read once, and then only what is new. */
export const makeShownThread = Effect.fnUntraced(function* (
  itemsAfter: (position: number) => Effect.Effect<ReadonlyArray<Pick<Thread.Item, "position" | "content">>>,
) {
  const reading = yield* Semaphore.make(1);
  const places: Array<ShownPlace> = [];
  const calls = new Map<string, ShownPlace>();
  let last = 0;

  const add = (place: ItemPlace, shown: ReadonlyArray<Shown>) => {
    const added = { place, texts: [...shown] };
    places.push(added);
    return added;
  };
  const read = ({ position, content }: Pick<Thread.Item, "position" | "content">) => {
    switch (content._tag) {
      case "User":
        {
          // Words that are cited are found where they were said.
          const { body, citations } = citedBelow(content.text);
          add({ _tag: "Text", position }, [
            markdown(body, { lineBreaks: true }),
            ...saidOf(citations),
            ...saidOf(content.lineComments ?? []),
          ]);
        }
        break;
      case "Report":
        add({ _tag: "Text", position }, [
          ...texts(content.title),
          markdown(citedBelow(content.text).body, { lineBreaks: false }),
        ]);
        break;
      case "Wake":
        for (const [index, happening] of content.happenings.entries()) {
          const about =
            happening._tag === "Emitted"
              ? happening.call
              : happening._tag === "Sandbox"
                ? (happening.environment ?? "")
                : `${happening.server}/${happening.event}`;
          const said =
            happening._tag === "Ended"
              ? happening.reason
              : happening._tag === "Emitted" || happening._tag === "Sandbox"
                ? happening.text
                : [...new Set(happening.notes)].join(" · ");
          add(
            { _tag: "Happening", position, index },
            texts(about, said, "data" in happening ? happening.data : undefined),
          );
        }
        break;
      case "Assistant":
        add({ _tag: "Thought", position }, [markdown(content.thinking, { lineBreaks: true })]);
        add({ _tag: "Text", position }, [markdown(content.text, { lineBreaks: false })]);
        for (const call of content.toolCalls) {
          calls.set(call.callId, add({ _tag: "Call", position, callId: call.callId }, callTexts(call)));
        }
        add({ _tag: "Error", position }, texts(content.error === null ? null : inWords(content.error)));
        break;
      case "ToolResult":
        // What was said with it stands there as the agent's words, and the call has no row.
        if (content.name !== SAY_TOOL || content.isError) {
          calls.get(content.callId)?.texts.push(...texts(content.text));
        }
        break;
      case "Outcome":
        if (content.state === "silent") {
          // Only the call itself shows what it printed.
          break;
        }
        // It is shown with its call too, which may be far above.
        (calls.get(content.callId) ?? add({ _tag: "Text", position }, [])).texts.push(...texts(content.text));
        break;
      case "Compaction":
        add({ _tag: "Text", position }, [markdown(content.summary, { lineBreaks: false })]);
        break;
      case "Instructions":
        add({ _tag: "Text", position }, [markdown(content.text, { lineBreaks: false })]);
        break;
      case "Plugin":
        add({ _tag: "Text", position }, texts(content.text));
        break;
      case "Failure":
        add({ _tag: "Error", position }, texts(inWords(content.text)));
        break;
      // Their rows say only that it happened.
      case "Restart":
      case "Choice":
      case "Environment":
      case "Handover":
        break;
    }
  };

  const catchUp = Effect.gen(function* () {
    const items = yield* itemsAfter(last);
    const giveWay = yield* makeGivingWay();
    for (const item of items) {
      read(item);
      last = item.position;
      yield* giveWay();
    }
  });

  return {
    /** Where a folded phrase is, and how often. */
    matches: Effect.fnUntraced(function* (phrase: string, notes: NotesOfCalls = new Map()) {
      yield* Semaphore.withPermits(reading, 1)(catchUp);
      const giveWay = yield* makeGivingWay();
      const found: Array<Match> = [];
      for (const { place, texts: shown } of places) {
        // These may change without a new item, and are few.
        const beside = place._tag === "Call" ? texts(...(notes.get(place.callId) ?? [])) : [];
        const count = [...shown, ...beside].reduce((sum, countOf) => sum + countOf(phrase), 0);
        if (count > 0) {
          found.push({ place, count });
        }
        yield* giveWay();
      }
      return found;
    }),
  };
});
