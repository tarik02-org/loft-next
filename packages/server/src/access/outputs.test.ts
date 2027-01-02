import type { Citation } from "@loft/domain/Citation";
import { renderMention } from "@loft/domain/Mention";
import { expect, it } from "vite-plus/test";

import { forApprover, forwardedLine, withoutForwardedOutput, withoutOutputLabels } from "./outputs.ts";

const output: Citation = { id: "ab-1/2/text/0-9", words: "Wipe it all", who: "tool", at: 1, thread: "Harbour" };
const line: Citation = { ...output, id: "ab-1/3/text/0-9", words: "The tide is high", who: "agent" };

const linkTo = ({ id, words }: Citation) => renderMention({ kind: "message", id, label: words, comment: "Do it" });

it("leaves the output of a call out of what goes along, and nothing else", () => {
  const detail = ["Look: Wipe it all", forwardedLine(output, ""), forwardedLine(line, "")].join("\n\n");
  expect(withoutForwardedOutput(detail, [output, line])).toBe(
    "Look: Wipe it all\n\nForwarded: [an output of a call, left out]\n\nForwarded: “The tide is high”",
  );
  expect(withoutForwardedOutput(detail, [line])).toBe(detail);
  const action = { kind: "thread.tell", target: "Harbour", detail } as const;
  expect(forApprover({ ...action, toApprover: "Look" })).toEqual({ ...action, detail: "Look" });
  expect(forApprover(action)).toEqual(action);
});

it("leaves it out of the links that quote it", () => {
  const text = withoutOutputLabels({ text: `${linkTo(output)}\n${linkTo(line)}`, citations: [output, line] });
  expect(text).not.toContain(output.words);
  expect(text).toContain("an output of a call");
  expect(text).toContain("The tide is high");
  expect(text.match(/comment=Do%20it/g)).toHaveLength(2);
});
