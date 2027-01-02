import { AttachmentId } from "@loft/domain/Attachment";
import { CallId } from "@loft/domain/CallId";
import { CredentialRef } from "@loft/domain/Credential";
import { CardId } from "@loft/domain/CredentialCard";
import { renderMention } from "@loft/domain/Mention";
import type { MentionKind } from "@loft/domain/Mention";
import { ThreadId } from "@loft/domain/Thread";
import type { ItemContent } from "@loft/domain/Thread";
import { expect, it } from "vite-plus/test";

import { contentWithin, linkingText, partsWithin, threadsBeside } from "./told.ts";

const ALL = { thread: () => true, project: () => true };
const callId = CallId.make("look");
const images = [{ id: AttachmentId.make("a"), name: "secret-plan.png", mimeType: "image/png", size: 14 }];

it("tells programs outside that a call had an image, and nothing of it", () => {
  const seen: ReadonlyArray<ItemContent> = [
    { _tag: "ToolResult", callId, name: "read", text: "of the plan", isError: false, images },
    { _tag: "Outcome", callId, call: "call-1", name: "read", state: "done", text: "of the plan", images },
  ];
  expect(seen.map((content) => contentWithin(content, ALL))).toEqual([
    { _tag: "ToolResult", callId, name: "read", text: "[Image]", isError: false },
    { _tag: "Outcome", callId, call: "call-1", name: "read", state: "done", text: "[Image]" },
  ]);
});

it("tells programs outside nothing of the credentials that were shown to the person", () => {
  const credentials = [{ ref: CredentialRef.make("loft/pier-admin"), kind: "login" as const }];
  const cards = [{ id: CardId.make("a"), credentials }];
  const seen: ReadonlyArray<ItemContent> = [
    { _tag: "ToolResult", callId, name: "show_credentials", text: "They have it", isError: false, cards },
    { _tag: "Outcome", callId, call: "call-1", name: "codemode", state: "done", text: "They have it", cards },
  ];
  expect(JSON.stringify(seen.map((content) => contentWithin(content, ALL)))).not.toContain("pier-admin");
});

it("tells programs outside that instructions changed without revealing the owner's instructions", () => {
  const updated: ItemContent = {
    _tag: "Instructions",
    text: "## Instructions: zone Secret Zone\n\nNever share keys.",
  };
  const cleared: ItemContent = {
    _tag: "Instructions",
    text: "There are no custom instructions any more.",
    cleared: true,
  };
  expect(contentWithin(updated, ALL)).toEqual({ _tag: "Instructions", text: "" });
  expect(contentWithin(cleared, ALL)).toEqual({ _tag: "Instructions", text: "", cleared: true });
  expect(partsWithin(updated, [{ path: "/text", mediaType: "text/plain", size: 50, count: null }])).toEqual([]);
});

const [KNOWN, SECRET] = ["0198c0de-0000-7000-8000-000000000001", "0198c0de-0000-7000-8000-000000000002"];
const ours = { thread: (id: string) => id === KNOWN, project: (id: string) => id === KNOWN };
const link = (kind: MentionKind, id: string, label: string) => renderMention({ kind, id, label });
const told = (text: string) => contentWithin({ _tag: "User", text }, ours);

it("tells programs outside no title of a capture, also in what is said of a quotation", () => {
  const page = link("capture", "c1", "Covert operation");
  const quoted = renderMention({ kind: "message", id: `${KNOWN}/4/text/0-9`, label: "it", comment: `as on ${page}` });
  const seen = decodeURIComponent(JSON.stringify([told(`See ${page}`), told(quoted)]));
  expect(seen).not.toContain("Covert");
  expect(seen).toContain("as on [@Capture](loft:capture/c1)");
});

it("tells programs outside neither the name nor the place of what is out of reach that a message links to", () => {
  const words = "handed on";
  const seen = [
    ["thread", KNOWN, "Our own"],
    ["thread", SECRET, "Buy the harbour"],
    ["project", KNOWN, "Pier"],
    ["project", SECRET, "Covert operation"],
    ["files", SECRET, "Covert operation"],
    ["file", `${KNOWN}/shared/plan.md`, "plan.md"],
    ["file", `${SECRET}/shared/covert.md`, "covert.md"],
    ["message", `${SECRET}/42/text/0-9`, words],
  ] as const;
  expect(seen.map(([kind, id, label]) => told(`See ${link(kind, id, label)}!`))).toEqual(
    [
      `[@Our own](loft:thread/${KNOWN})`,
      "[@A thread out of reach](loft:thread/out-of-reach)",
      `[@Pier](loft:project/${KNOWN})`,
      "[@A project out of reach](loft:project/out-of-reach)",
      "[@A project out of reach](loft:project/out-of-reach)",
      link("file", `${KNOWN}/shared/plan.md`, "plan.md"),
      "[@A project out of reach](loft:project/out-of-reach)",
      // Words that were handed on are for all who may read them there.
      link("message", "out-of-reach/42/text/0-9", words),
    ].map((text) => ({ _tag: "User", text: `See ${text}!` })),
  );
});

it("goes by the same in what an agent answered, reported and summed up", () => {
  const text = `See ${link("thread", SECRET, "Buy the harbour")}!`;
  const seen: ReadonlyArray<ItemContent> = [
    { _tag: "Assistant", text, thinking: "", toolCalls: [], error: null },
    { _tag: "Report", threadId: ThreadId.make(KNOWN), title: "Our own", state: "done", text },
    { _tag: "Compaction", summary: text },
  ];
  const beyond = "See [@A thread out of reach](loft:thread/out-of-reach)!";
  expect(seen.map((content) => linkingText(contentWithin(content, ours)))).toEqual([beyond, beyond, beyond]);
  expect(seen.map(threadsBeside)).toEqual([[SECRET], [KNOWN, SECRET], [SECRET]]);
});

it("tells whose words they quote, but not from where that is out of reach, nor what came with them there", () => {
  const files = [{ id: AttachmentId.make("a"), name: "berths.csv", mimeType: "text/csv", size: 14 }];
  const quoted = (id: string) => ({
    id: `${id}/42/text/0-9`,
    words: "handed on",
    who: "person" as const,
    at: 1,
    thread: "Buy the harbour",
    way: [
      { _tag: "Thread" as const, id: `${id}/42/text/0-9`, title: "Buy the harbour", who: "person" as const, at: 1 },
    ],
    files,
  });
  const seen: ReadonlyArray<(id: string) => ItemContent> = [
    (id) => ({ _tag: "Assistant", text: "So", thinking: "", toolCalls: [], error: null, citations: [quoted(id)] }),
    (id) => ({
      _tag: "Report",
      threadId: ThreadId.make(KNOWN),
      title: "Our own",
      state: "done",
      text: "So",
      citations: [quoted(id)],
    }),
  ];
  for (const made of seen) {
    expect(contentWithin(made(KNOWN), ours)).toEqual(made(KNOWN));
    expect(contentWithin(made(SECRET), ours)).toMatchObject({
      citations: [{ id: "out-of-reach/42/text/0-9", words: "handed on", thread: "A thread out of reach", way: [] }],
    });
    // It came through a thread in reach, and the files are still those of the one before.
    const through = (id: string) => ({ ...quoted(id), id: `${KNOWN}/1/citations/0/words/0-9`, thread: "Our own" });
    const come = { _tag: "Assistant", text: "So", thinking: "", toolCalls: [], error: null } as const;
    expect(JSON.stringify(contentWithin({ ...come, citations: [through(SECRET)] }, ours))).not.toContain("berths");
    expect(JSON.stringify(contentWithin(made(SECRET), ours))).not.toMatch(/Buy the harbour|berths/);
    expect(threadsBeside(made(SECRET))).toContain(SECRET);
    // Names of files go with the files; the title of a capture is told from the words in any case.
    const spokenOf = [
      { kind: "attachment", id: "f1", start: 0, end: 3 },
      { kind: "capture", id: "c1", start: 4, end: 9 },
    ] as const;
    const naming = (id: string) => contentWithin({ ...come, citations: [{ ...quoted(id), spokenOf }] }, ours);
    expect(naming(KNOWN)).toMatchObject({ citations: [{ spokenOf }] });
    expect(naming(SECRET)).toMatchObject({ citations: [{ spokenOf: [spokenOf[1]] }] });
  }
  expect(
    contentWithin(
      { _tag: "ToolResult", callId, name: "status", text: "", isError: false, along: { citations: [quoted(SECRET)] } },
      ours,
    ),
  ).not.toHaveProperty("along");
});
