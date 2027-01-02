import { AttachmentId } from "@loft/domain/Attachment";
import { CredentialRef } from "@loft/domain/Credential";
import { ProjectId } from "@loft/domain/Project";
import { ZoneId } from "@loft/domain/Zone";
import { onlyIn } from "@loft/domain/Zones";
import { documentOf } from "@loft/domain/documentOf";
import { renderMention } from "@loft/domain/Mention";
import { toMarkdown } from "@loft/domain/toMarkdown";
import { expect, it } from "vite-plus/test";

import { besideWords, filesOf, partedFor, searchedIn, withFiles, withTaken } from "#/drafts/stash.ts";
import type { MessageDraft } from "#/message/drafts.ts";
import { messageOf } from "#/message/messageDraft.ts";

const [work, home] = [ZoneId.make("work"), ZoneId.make("home")];
const inZone = (id: string, zoneId: ZoneId) => ({ id: ProjectId.make(id), zoneId });
const known = {
  zones: [{ id: work }, { id: home }],
  projects: [inZone("tides", work), inZone("trip", home)],
  credentials: [
    { ref: CredentialRef.make("loft/deploy"), zones: onlyIn(work) },
    { ref: CredentialRef.make("loft/both"), zones: onlyIn(work, home) },
  ],
};
const text = (words: string) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: words }] }],
});
const file = (id: string) => ({ id: AttachmentId.make(id), name: `${id}.png`, mimeType: "image/png", size: 1 });
const quote = (thread: string) => ({
  key: `quote of ${thread}`,
  id: `${thread}/4/text/0-9`,
  label: `from ${thread}`,
  comment: "",
});
const stored = (ref: string) => ({
  _tag: "Stored" as const,
  key: ref,
  ref: CredentialRef.make(ref),
  kind: "secret" as const,
});
const capture = { id: "c", title: "Buoys", source: null, url: null, text: "seen", files: [file("shot")] };
const message: MessageDraft = {
  document: text("Tag it"),
  files: [file("a")],
  captures: [capture],
  citations: [quote("release"), quote("train")],
  secrets: [stored("loft/deploy"), stored("loft/both")],
};

it("goes anywhere with its words, files and quotes, and leaves what is of another zone", () => {
  const { goes, stays } = partedFor(message, work, home, known);
  expect(goes).toEqual({
    document: message.document,
    files: message.files,
    citations: [quote("release"), quote("train")],
    secrets: [stored("loft/both")],
  });
  expect(stays).toEqual({
    document: null,
    files: [],
    captures: [capture],
    secrets: [stored("loft/deploy")],
  });
  expect(besideWords(stays ?? {})).toBe("1 capture, 1 secret");
});

it("goes with all of it within its zone, and where there is one zone alone", () => {
  const own = { ...message, citations: [quote("release")] };
  expect(partedFor(own, work, work, known)).toEqual({ goes: own, stays: undefined });
  expect(partedFor(message, work, home, { ...known, zones: [{ id: work }] })).toEqual({
    goes: message,
    stays: undefined,
  });
});

it("comes below what is written, and has once what is there already", () => {
  const written: MessageDraft = { document: text("First"), files: [file("a")], citations: [quote("free")] };
  const taken = withTaken(written, message);
  expect(JSON.stringify(taken.document)).toMatch(/First.*Tag it/);
  expect(taken.files).toEqual([file("a")]);
  expect(taken.citations).toEqual([quote("free"), quote("release"), quote("train")]);
  const nothing: MessageDraft = { document: null, files: [] };
  expect(withTaken(nothing, message)).toEqual(message);
});

it("has other files in the places of its own, also in what was captured", () => {
  expect(filesOf(message).map(({ id }) => id)).toEqual(["a", "shot"]);
  const copy = withFiles(message, new Map([["shot", file("copy")]]));
  expect(filesOf(copy).map(({ id }) => id)).toEqual(["a", "copy"]);
});

const link = (id: string) => renderMention({ kind: "attachment", id, label: "a.png" });
it("has all that its text says of a file go with the copy, by whichever name", () => {
  const written = { document: documentOf(`${link("key")} and ${link("a")}`), files: [{ ...file("a"), key: "key" }] };
  const copy = withFiles(written, new Map([["a", file("copy")]]));
  expect(messageOf(copy, toMarkdown(copy.document ?? {})).text).toBe(
    ["copy", "copy"].map((id) => renderMention({ kind: "attachment", id, label: "copy.png" })).join(" and "),
  );
});

it("is found by its words, what is with it, and where it was written", () => {
  const found = searchedIn({ message, from: "Release of the worker", zoneId: work });
  for (const words of ["Tag it", "a.png", "from train", "Release of"]) {
    expect(found).toContain(words);
  }
});

it("takes a secret of a project along within its zone, and to no other", () => {
  const ref = "loft/tide-db~1";
  const own = { ref: CredentialRef.make(ref), zones: onlyIn(), projectId: ProjectId.make("tides") };
  const withOwn = { ...known, credentials: [...known.credentials, own] };
  const written = { document: null, files: [], secrets: [stored(ref)] };
  expect(partedFor(written, work, work, withOwn).stays).toBeUndefined();
  expect(partedFor(written, work, home, withOwn).stays?.secrets).toEqual([stored(ref)]);
});
