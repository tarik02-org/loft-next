import type { Action } from "@loft/domain/Access";
import type { Citation } from "@loft/domain/Citation";
import { renderMention, replaceMentions } from "@loft/domain/Mention";
import * as Excerpt from "@loft/utils/Excerpt";

// What calls gave never gets to an approver, also where somebody quotes it or hands it on.

const LEFT_OUT = "an output of a call, left out";

/** How much of each a person sees who is asked whether it may be sent. */
const LONGEST_SHOWN = 1000;

/** Words that go along with a message, as a person is asked about them. */
export const forwardedLine = ({ words, way = [] }: Citation, label: string): string => {
  const comments = way.flatMap(({ comment = "" }) =>
    comment === "" ? [] : [`, and beside it: “${Excerpt.counted(comment, LONGEST_SHOWN)}”`],
  );
  return `${forwarded(words === "" ? label : Excerpt.counted(words, LONGEST_SHOWN))}${comments.join("")}`;
};
const forwarded = (shown: string): string => `Forwarded: “${shown}”`;

/** What is asked, for an approver. Only what Loft itself had put there is taken out. */
export const withoutForwardedOutput = (detail: string, forwards: ReadonlyArray<Citation> = []): string =>
  forwards
    .filter(({ who, words }) => who === "tool" && words !== "")
    .reduce(
      (all, { words }) =>
        all.replaceAll(forwarded(Excerpt.counted(words, LONGEST_SHOWN)), () => `Forwarded: [${LEFT_OUT}]`),
      detail,
    );

/** Something that an agent is about to do, or has done, as an approver is told of it. */
export const forApprover = ({ toApprover, ...action }: Action): Action =>
  toApprover === undefined ? action : { ...action, detail: toApprover };

/** A text without how the outputs begin that it quotes, which is what the links to them are called. */
export const withoutOutputLabels = ({
  text,
  citations = [],
}: {
  readonly text: string;
  readonly citations?: ReadonlyArray<Citation>;
}): string => {
  const outputs = new Set(citations.flatMap(({ id, who }) => (who === "tool" ? [id] : [])));
  const without = (all: string): string =>
    replaceMentions(all, (mention, link) =>
      mention.plugin !== undefined || mention.kind !== "message"
        ? link
        : renderMention({
            ...mention,
            ...(outputs.has(mention.id) ? { label: LEFT_OUT } : {}),
            ...(mention.comment === undefined ? {} : { comment: without(mention.comment) }),
          }),
    );

  return outputs.size === 0 ? text : without(text);
};
