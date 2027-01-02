import { AttachmentId } from "@loft/domain/Attachment";
import { CallId } from "@loft/domain/CallId";
import type { Citation } from "@loft/domain/Citation";
import { withoutNothing } from "@loft/domain/quietEnd";
import { agentName } from "@loft/domain/replies";
import * as Thread from "@loft/domain/Thread";
import { expect, it } from "vite-plus/test";

import { lastWordOf, wordFor } from "./lastWord.ts";

const answer = (text: string): Thread.Item => ({
  position: 1,
  createdAt: 0,
  content: withoutNothing({ _tag: "Assistant", text, thinking: "", toolCalls: [], error: null }),
});

it("says to who asked that there was nothing to tell, and not by the mark for that", () => {
  expect(lastWordOf([answer("<nothing />")], false)).toEqual({ state: "done", text: "It had nothing to tell." });
  expect(lastWordOf([answer("Six")], false)).toEqual({ state: "done", text: "Six" });
});

const file = (id: string) => ({ id: AttachmentId.make(id), name: "tides.csv", mimeType: "text/csv", size: 14 });

it("gives what an answer both quotes and hands on once, with the files that were copied for that", () => {
  const callId = CallId.make("end");
  const quoted = (id: string, files: string): Citation => ({
    id,
    words: "Take the second",
    who: "person",
    at: 0,
    thread: "Pier",
    files: [file(files)],
  });
  const items: ReadonlyArray<Thread.Item> = [
    {
      position: 1,
      createdAt: 0,
      content: {
        _tag: "Assistant",
        text: "So it is",
        thinking: "",
        toolCalls: [{ callId, name: "status", arguments: { state: "done" } }],
        error: null,
        citations: [quoted("a", "there"), quoted("b", "only there")],
      },
    },
    {
      position: 2,
      createdAt: 0,
      content: {
        _tag: "ToolResult",
        callId,
        name: "status",
        text: "",
        isError: false,
        along: { citations: [quoted("a", "copy"), quoted("c", "other")], attachments: [file("copy"), file("other")] },
      },
    },
  ];
  const { handed } = lastWordOf(items, false);
  expect(handed?.lines.map(({ id }) => id)).toEqual(["c"]);
  expect(handed?.citations.map(({ id }) => id)).toEqual(["b", "a", "c"]);
  expect(handed?.attachments.map(({ id }) => id)).toEqual(["copy", "other", "only there"]);
});

const sixFrom = (id: string): Citation => ({ id, words: "Six", who: "agent", at: 0, thread: null, files: [file(id)] });
it("keeps from who asked the files of what another agent was told beside it", () => {
  const [pier, crane] = [Thread.ThreadId.make("pier-0001"), Thread.ThreadId.make("crane-0002")];
  const [theirs, own] = ["tides/2/text/0-3", "tides/4/text/0-3"];
  const word = lastWordOf(
    [
      {
        position: 1,
        createdAt: 0,
        content: {
          _tag: "Assistant",
          text: `[@Six](loft:message/${own})\n<reply to="${agentName(pier)}">[@Six](loft:message/${theirs})</reply>`,
          thinking: "",
          toolCalls: [],
          error: null,
          citations: [sixFrom(theirs), sixFrom(own)],
        },
      },
    ],
    false,
  );
  const { text, handed } = wordFor(word, crane, false);
  expect(text).toBe(`[@Six](loft:message/${own})`);
  expect(handed?.citations.map(({ id }) => id)).toEqual([own]);
  expect(handed?.attachments.map(({ id }) => id)).toEqual([own]);
});
