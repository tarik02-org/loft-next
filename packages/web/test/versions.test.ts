import { BranchId, ThreadId } from "@loft/domain/Thread";
import { CredentialRef } from "@loft/domain/Credential";
import { AttachmentId } from "@loft/domain/Attachment";
import { withCitations } from "@loft/domain/Mention";
import { RepositoryId } from "@loft/domain/Repository";
import { expect, it } from "vite-plus/test";

import { toMarkdown } from "@loft/domain/toMarkdown";
import { documentOf } from "@loft/domain/documentOf";
import { withWritten } from "@loft/client/message/drafts";
import { draftAgain, draftOf, lastWritten, untakenSaid, versionsByMessage } from "@loft/client/drafts/versions";
import { itemAt, says, userAt } from "@loft/client/testing/turns";

const kinds = (text: string) => (documentOf(text).content ?? []).map(({ type }) => type);

it.each([
  "one\n\n  two\nthree",
  "$ ls *.ts | grep -v '_test' > <out> # [x]",
  "Look at [@nimbus](loft:environment/9f) and [@#1](loft:coding/pull/a/b/1), **now**, with `ls -la`",
  "> said\n> more\n\nand I",
  "before\n\n```ts\nconst a = `b`;\n\n\nend\n```\n\nafter",
  "````md\n```\nx\n```\n````",
  "- a\n  - b\n1. c\n\n## Head",
  "```\nnever closed",
  "> \n>no space\n>> deep",
  "a\n\n\n\n> far\n\n\n\nb",
  "**a** ** b ** `` c ``",
])("sends again what was sent: %j", (text) => {
  expect(toMarkdown(documentOf(text))).toBe(text.trim());
});

it("takes no message for the last one where a later one may not be read yet", () => {
  const items = [userAt(1), itemAt(2, says("At noon.")), itemAt(90, says("And so on."))];
  expect(lastWritten(items, [])).toBe(1);
  expect(lastWritten(items, [{ after: 2 }])).toBeUndefined();
  expect(lastWritten([...items, userAt(91)], [{ after: 2 }])).toBe(91);
});

it("shows code, quotes and mentions as what they are", () => {
  expect(kinds("before\n\n```ts\nx\n```\n\n> said")).toEqual(["paragraph", "codeBlock", "blockquote"]);
  const [line] = documentOf("on [@nimbus](loft:environment/9f)").content ?? [];
  expect(line?.content).toMatchObject([
    { type: "text", text: "on " },
    { type: "mention", attrs: { kind: "environment", id: "9f", label: "nimbus" } },
  ]);
});

const AT = { threadId: ThreadId.make("t"), position: 7 };
const NONE: ReadonlySet<CredentialRef> = new Set();
const file = (id: string) => ({ id: AttachmentId.make(id), name: `${id}.txt`, mimeType: "text/plain", size: 1 });

it("puts the files of a message beside it, and those of a capture into that", () => {
  const capture = {
    id: "page",
    title: "Page",
    source: null,
    url: null,
    text: "seen",
    attachmentIds: [AttachmentId.make("b")],
  };
  const draft = draftOf(AT, { _tag: "User", text: "", attachments: [file("a"), file("b")], captures: [capture] }, NONE);
  expect(draft).toMatchObject({
    document: null,
    files: [{ id: "a" }],
    captures: [{ id: "page", title: "Page", text: "seen", files: [{ id: "b" }] }],
  });
});

it("leaves out the files of what a message quotes as it is to be sent anew", () => {
  const quoted = {
    id: "t/42/text/0-4",
    words: "that",
    who: "person",
    at: 0,
    thread: null,
    files: [file("b")],
  } as const;
  const sent = { _tag: "User", text: "", attachments: [file("a"), file("b")], citations: [quoted] } as const;
  expect(draftAgain(AT, sent, NONE).files).toEqual([file("a")]);
  expect(draftOf(AT, sent, NONE).files).toEqual([file("a"), file("b")]);
});

it("puts what a message cites below its text again, and sends the same if nobody changes it", () => {
  const cited = [
    { kind: "message", id: "t/42/text/0-18", label: "use the second one", comment: "why (now)?\nбо" },
    { kind: "message", id: "t/42/text/0-18", label: "use the second one", comment: "" },
  ] as const;
  const text = withCitations("See [@a place](loft:message/t/9/text/0-3)\n\n> said", cited);
  const { document, citations = [] } = draftOf(AT, { _tag: "User", text }, NONE);
  expect(citations.map(({ key: _key, ...one }) => one)).toEqual(cited.map(({ kind: _kind, ...one }) => one));
  expect(new Set(citations.map(({ key }) => key)).size).toBe(2);
  expect(withCitations(toMarkdown(document ?? {}), cited)).toBe(text);
  expect(draftOf(AT, { _tag: "User", text: withCitations("", cited) }, NONE).document).toBeNull();
});

it("has the comments on lines of a message again, without what the server knew of their place", () => {
  const lines = {
    _tag: "Lines",
    of: { _tag: "Repository", id: RepositoryId.make("r"), since: "commit" },
    path: "a.ts",
    first: { side: "new", number: 1 },
    last: { side: "new", number: 1 },
    lines: [{ old: null, new: 1, text: "a" }],
    count: 1,
    above: [],
    below: [],
    comment: "why?",
  } as const;
  const sent = { ...lines, environment: "harbor", repository: "/srv/tides" };
  const { lineComments = [] } = draftOf(AT, { _tag: "User", text: "", lineComments: [sent, sent] }, NONE);
  expect(lineComments.map(({ key: _key, ...one }) => one)).toEqual([lines, lines]);
  expect(new Set(lineComments.map(({ key }) => key)).size).toBe(2);
  const back = withWritten({ document: null, files: [], lineComments: lineComments.slice(0, 1) }, undefined);
  expect(withWritten(back, { document: null, files: [], lineComments: lineComments.slice(1) }).lineComments).toEqual(
    lineComments,
  );
});

it("tells apart all that a message cites and says of lines, also from the same in another thread", () => {
  const text = withCitations("", [{ kind: "message", id: "t/42/text/0-18", label: "that", comment: "" }]);
  const line = {
    _tag: "Lines",
    of: { _tag: "Repository", id: RepositoryId.make("r"), since: "commit" },
    path: "a.ts",
    first: { side: "new", number: 1 },
    last: { side: "new", number: 1 },
    lines: [],
    count: 1,
    above: [],
    below: [],
    comment: "why?",
    environment: "harbor",
    repository: "/srv/tides",
  } as const;
  const keys = ["t", "u"].flatMap((id) => {
    const at = { threadId: ThreadId.make(id), position: 7 };
    const { citations = [], lineComments = [] } = draftOf(at, { _tag: "User", text, lineComments: [line] }, NONE);
    return [...citations, ...lineComments].map(({ key }) => key);
  });
  expect(new Set(keys).size).toBe(4);
});

const user = (position: number, from?: "agent" | "automation" | "outside") =>
  itemAt(position, { _tag: "User", text: "t", ...(from === undefined ? {} : { from }) });

it("finds the message that has versions behind what was noted before it, and says if there is none yet", () => {
  const handover = itemAt(5, { _tag: "Handover", engine: "Pi", because: "engine", how: "Record", way: "record" });
  const items = [user(1), itemAt(2, says("a")), handover, user(6), itemAt(7, says("a"))];
  const place = { after: 2, shown: 1, branchIds: ["a", "b"].map((id) => BranchId.make(id)) };
  expect([...versionsByMessage(items, [place], () => true)]).toEqual([[6, place]]);
  expect([...versionsByMessage(items.slice(0, 3), [place], () => true)]).toEqual([[undefined, place]]);
  // Read back to just after the message before it, or not as far as to the one it is about.
  expect([...versionsByMessage(items.slice(2), [place], (after) => after >= 2)]).toEqual([[6, place]]);
  // What came from outside meanwhile is nobody's to write anew.
  expect([
    ...versionsByMessage([user(1), itemAt(2, says("a")), user(5, "outside"), user(6)], [place], () => true),
  ]).toEqual([[6, place]]);
  const later = [...items, user(9), itemAt(10, says("a"))];
  expect([...versionsByMessage(later.slice(5), [place], (after) => after >= 7)]).toEqual([]);
});

it("begins without secrets that the thread does not have any more", () => {
  const [kept, gone] = [CredentialRef.make("loft/kept"), CredentialRef.make("loft/gone")];
  const credentials = [
    { ref: gone, kind: "secret" as const },
    { ref: kept, kind: "login" as const },
  ];
  const { secrets = [] } = draftOf(AT, { _tag: "User", text: "", credentials }, new Set([kept]));
  expect(secrets).toMatchObject([{ _tag: "Stored", ref: kept, kind: "login" }]);
});

it("says what is shown while nothing came of it yet", () => {
  const place = { after: 2, shown: 1, branchIds: [BranchId.make("a"), BranchId.make("b")] };
  expect(untakenSaid(place)?.title).toBe("The agent hasn't seen this version");
  const ofSummary = { ...place, isOfSummary: true } as const;
  expect(untakenSaid(ofSummary)?.title).toBe("Continues from the full thread");
  expect(untakenSaid({ ...ofSummary, shown: 0 })?.title).toBe("Continues from the summary");
  // The summary has no other version worth going to: its note leads there.
  expect(untakenSaid({ ...ofSummary, shown: 0, isWholeEmpty: true })).toBeUndefined();
  expect(untakenSaid({ ...ofSummary, isWholeEmpty: true })?.title).toBe("Continues from the full thread");
});
