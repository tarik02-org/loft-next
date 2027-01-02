import { targetInWords } from "@loft/domain/Access";
import { linesLabel } from "@loft/domain/LineComment";
import type { DiffLine, LineComment } from "@loft/domain/LineComment";
import { citedBelow, isAttached, mentionsIn, replaceMentions } from "@loft/domain/Mention";
import type { Mention } from "@loft/domain/Mention";
import { repliesIn } from "@loft/domain/replies";
import type { Request } from "@loft/domain/Request";
import type { UserItem } from "@loft/domain/Thread";
import type { PersonsWord, WrittenOn } from "@loft/plugin/server/Approvers";
import * as Excerpt from "@loft/utils/Excerpt";
import * as JsonText from "@loft/utils/JsonText";

import type { OnCard } from "./RequestStore.ts";
import { forApprover } from "./outputs.ts";

// What the person themselves has said, and nothing of what others have.

type Words = Omit<PersonsWord, "_tag">;

/** Of what they declined, so that it is not cut where it begins. */
const LONGEST_ABOUT = 200;
const LONGEST_DETAIL = 500;

const withoutName = (mention: Mention, link: string): string => (isAttached(mention) ? `[${mention.kind}]` : link);

/** Without what somebody else wrote there: nothing that it quotes, and no title of a page or name of a file. */
export const own = (text: string): string =>
  replaceMentions(text, (mention, link) =>
    // Its label is what somebody wrote there.
    mention.plugin === undefined && mention.kind === "message"
      ? replaceMentions(mention.comment ?? "", withoutName)
      : withoutName(mention, link),
  )
    .split("\n")
    .filter((line) => !line.trimStart().startsWith(">"))
    .join("\n")
    .trim();

/** What an agent said, as far as a person had it before them where they wrote: in a service, only what went there. */
const readThere = (text: string, via: UserItem["via"]): string =>
  via === undefined
    ? text
    : repliesIn(text)
        .flatMap((one) => (one._tag === "Reply" && one.to === via.place ? [one.text] : []))
        .join("\n\n");

const signOf = ({ old, new: now }: DiffLine) => (old === null ? "+" : now === null ? "-" : " ");

/** Which account reads it tells an approver nothing, and hides from it whose repository that is. */
const ACCOUNT = /^[0-9a-f-]{36}\//;

const placeIn = (commented: LineComment): WrittenOn => {
  const { path } = commented;
  const of =
    commented.of._tag === "Mentioned"
      ? replaceMentions(commented.of.mention, ({ label, kind, id }) => `${label} (${kind} ${id.replace(ACCOUNT, "")})`)
      : commented.repository;
  const at = { path, ...(of === null ? {} : { of }) };
  if (commented._tag !== "Lines") {
    return { _tag: "File", ...at };
  }
  const { lines } = commented;
  return {
    _tag: "Lines",
    ...at,
    label: linesLabel(commented),
    ...(lines.length === 0 ? {} : { text: lines.map((line) => `${signOf(line)} ${line.text}`).join("\n") }),
  };
};

/**
 * What the person says in a message themselves, and of each quotation in it: nothing of who else wrote it. `after` is what
 * the agent had said last by then, the last thing last, or nothing if no words of the agent are to be told.
 */
export function personsWords(
  { text, from, isPersons, note, forwarded, via, before, citations = [], lineComments = [] }: UserItem,
  after: ReadonlyArray<string> | undefined,
): ReadonlyArray<Words> {
  if (note !== undefined || (from !== undefined && isPersons !== true)) {
    return [];
  }
  // Of what they only passed on, what they say of it is their word.
  const { body, citations: cited } = citedBelow(forwarded === undefined ? text : (forwarded.note ?? ""));
  // What others have said since may be what it answers, and an automation answers nothing.
  const answering =
    from !== undefined || before !== undefined
      ? undefined
      : after?.map((one) => readThere(one, via).trim()).findLast((one) => one !== "");
  /** Only what the agent said in this thread itself is its word. All else may be a stranger's, and is told as such. */
  const quoted = (id: string): Pick<Words, "answering" | "quoting" | "on"> => {
    const { who, thread, way, words = "" } = citations.find((one) => one.id === id) ?? {};
    if (who === "tool") {
      return { on: { _tag: "Output" } };
    }
    return who === undefined || words === ""
      ? {}
      : who === "agent" && thread === null && way === undefined && after !== undefined
        ? { answering: words }
        : { quoting: { heard: words, by: who } };
  };
  // Words above an output with none of its own beside it are about that, whatever had been asked before.
  const isOnOutput = [...cited.filter(({ comment }) => own(comment) === ""), ...mentionsIn(body)].some(
    ({ id }) => quoted(id).on !== undefined,
  );

  return [
    isOnOutput
      ? { text: own(body), on: { _tag: "Output" as const } }
      : { text: own(body), ...(answering === undefined ? {} : { answering }) },
    ...cited.map(({ id, comment }) => Object.assign({ text: own(comment) }, quoted(id))),
    ...lineComments.map((one) => ({ text: own(one.comment), on: placeIn(one) })),
  ].filter(({ text: said }) => said !== "");
}

/** What they say to questions of an agent, each with what it was asked. */
export function wordsTo({ ask, answer }: Pick<Request, "ask" | "answer">): ReadonlyArray<Words> {
  // A program may answer in their place.
  if (ask._tag !== "Questions" || answer === null || "access" in answer) {
    return [];
  }
  if (answer._tag === "Declined") {
    const text = own(answer.note ?? "");
    return text === "" ? [] : [{ text, answering: ask.questions.map(({ question }) => question).join("\n") }];
  }
  return answer._tag !== "Said"
    ? []
    : ask.questions.flatMap(({ question, choices }, index) => {
        const { chosen = [], words = "" } = answer.said[index] ?? {};
        const text = [...chosen, own(words)].filter((one) => one !== "").join("\n");
        const meant = choices.flatMap(({ label, means }) =>
          means !== undefined && chosen.includes(label) ? [`${label}: ${means}`] : [],
        );
        return text === "" ? [] : [{ text, answering: [question, ...meant].join("\n") }];
      });
}

/** What a card asks, as an agent would. */
const askedOn = ({ action, about }: OnCard): string => {
  const { kind, does, thread, detail } = forApprover(action);
  const asked = JsonText.of({
    action: kind,
    ...(does === undefined ? {} : { does }),
    target: targetInWords(action),
    ...(thread === undefined ? {} : { thread }),
    ...(about === null ? {} : { about: Excerpt.start(about, LONGEST_ABOUT) }),
    details: Excerpt.start(detail, LONGEST_DETAIL),
  });
  return `May I do this? ${asked}`;
};

/** What they said to a card: a yes for that one time, or a no to that alone, whatever they wrote before it. */
export function cardWord(card: OnCard): Words | undefined {
  const { answer } = card;
  if (answer.approver !== undefined || answer.access !== undefined) {
    return undefined;
  }
  if (answer._tag !== "Declined") {
    return answer._tag === "Approved" && answer.longer === undefined
      ? { text: "yes, this once", answering: askedOn(card) }
      : undefined;
  }
  const note = own(answer.note ?? "");
  const declined = answer.longer === undefined ? "no" : "never";
  const answering = askedOn(card);
  return note === "" ? { text: declined, answering } : { declined, text: note, answering };
}
