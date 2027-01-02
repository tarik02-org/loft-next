import { afterEach, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import {
  aPull,
  adapter,
  anIssue,
  codeHost,
  files as changed,
  issues,
  ownIssues,
  pulls,
  resetForge,
  reviews,
  takes,
  trackerHost,
  uploaded,
} from "../src/testing/fakeForge.ts";
import { makeCoding } from "./codingHost.ts";

afterEach(resetForge);

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
const TEXT = new TextEncoder().encode("not a picture");
const LIGHT = { path: "light.png" };
const DARK = { at: "nimbus", path: "/work/app/dark mode.png" };
const TABLE = "| Light | Dark |\n| - | - |\n| ![L](light.png) | ![D](</work/app/dark mode.png>) |";
const PUT =
  "| Light | Dark |\n| - | - |\n| ![L](https://forge.example/pictures/1) | ![D](<https://forge.example/pictures/2>) |";

const makeWriting = Effect.fnUntraced(function* (host = adapter) {
  const coding = yield* makeCoding();
  coding.files.set(LIGHT.path, PNG).set(DARK.path, JPEG);
  pulls.set(1, aPull(1));
  ownIssues.set(1, anIssue(1));
  issues.set(1, anIssue(1));
  const { thread } = yield* coding.working(host === trackerHost ? undefined : "tides", host);
  return {
    ...coding,
    write: (name: string, input: object) => coding.use(thread, name, input),
    sees: (name: string, input: object) => coding.shown(thread, name, input),
  };
});
const saidIn = (number: number) =>
  pulls.get(number)?.entries.flatMap((entry) => (entry._tag === "Said" ? [entry.comment.body] : []));

it.effect(
  "shows pictures wherever an agent writes about code: in a description, a comment, a review and its lines",
  () =>
    Effect.gen(function* () {
      const { write } = yield* makeWriting();
      const files = [LIGHT, DARK];
      expect(yield* write("pulls__open", { title: "Tides", body: TABLE, files })).toMatchObject({ isError: false });
      expect(pulls.get(101)?.body).toBe(PUT);
      expect(uploaded).toEqual([
        { to: "acme/app", name: "light.png", type: "image/png" },
        // By what is in it, and in signs that every host takes.
        { to: "acme/app", name: "dark-mode.jpg", type: "image/jpeg" },
      ]);
      uploaded.length = 0;
      yield* write("pulls__update", { pull: "#1", body: TABLE, files });
      expect(pulls.get(1)?.body).toBe(PUT);
      uploaded.length = 0;
      yield* write("pulls__comment", { pull: "#1", text: TABLE, files });
      expect(saidIn(1)).toEqual([PUT]);
      uploaded.length = 0;
      yield* write("issues__create", { title: "Tides", body: TABLE, files });
      expect(ownIssues.get(2)?.body).toBe(PUT);
      uploaded.length = 0;
      const patch = "@@ -1 +1 @@\n-low\n+high";
      changed.set(1, [{ path: "src/tide.ts", from: null, kind: "Modified", added: 1, removed: 1, patch }]);
      yield* write("pulls__review", {
        pull: "#1",
        commit: "one",
        verdict: "comment",
        text: "![L](light.png), twice ![L](light.png)",
        comments: [{ file: "src/tide.ts", line: 1, text: "Here: ![L](light.png)" }],
        files: [LIGHT],
      });
      expect(reviews).toMatchObject([
        {
          body: "![L](https://forge.example/pictures/1), twice ![L](https://forge.example/pictures/1)",
          comments: [{ body: "Here: ![L](https://forge.example/pictures/1)" }],
        },
      ]);
      expect(uploaded).toHaveLength(1);
    }),
);

it.effect("puts nothing anywhere if one of the pictures cannot go there, and says which and why", () =>
  Effect.gen(function* () {
    const { write, files } = yield* makeWriting();
    files.set("notes.png", TEXT).set("large.png", Uint8Array.from([...PNG, ...new Uint8Array(2000)]));
    const refusals: ReadonlyArray<readonly [string, string, ReadonlyArray<object>]> = [
      ["no picture", "![L](light.png) ![N](notes.png)", [LIGHT, { path: "notes.png" }]],
      ["Fake takes pictures of up to 1000 B", "![L](light.png) ![N](large.png)", [LIGHT, { path: "large.png" }]],
      ["There is no gone.png", "![L](light.png) ![N](gone.png)", [LIGHT, { path: "gone.png" }]],
      ["No text shows light.png", "Look at `![L](light.png)`", [LIGHT]],
      ["twice", "![L](light.png)", [LIGHT, { at: "nimbus", path: "light.png" }]],
    ];
    for (const [why, text, given] of refusals) {
      expect(yield* write("pulls__comment", { pull: "#1", text, files: given })).toMatchObject({
        isError: true,
        text: expect.stringContaining(why),
      });
    }
    expect(yield* write("pulls__update", { pull: "#1", title: "Tides", files: [LIGHT] })).toMatchObject({
      isError: true,
    });
    expect([uploaded, saidIn(1)]).toEqual([[], []]);
  }),
);

it.effect(
  "refuses a text that shows a file of the project without giving it, and no text that only looks like that",
  () =>
    Effect.gen(function* () {
      const { write, sees, files } = yield* makeWriting();
      files.set("/workspace/shot 1.png", PNG).set("/workspace/shot%201.png", PNG);
      for (const text of [
        "![S](/work/app/dark%20mode.png)",
        "![S](</workspace/shot 1.png>)",
        "![S](file:///work/app/dark%20mode.png)",
      ]) {
        const refusal = { isError: true, text: expect.stringContaining("Name it in `files`") };
        expect(yield* write("pulls__comment", { pull: "#1", text })).toMatchObject(refusal);
        expect(yield* Effect.flip(sees("pulls__comment", { pull: "#1", text }))).toBeDefined();
      }
      expect(saidIn(1)).toEqual([]);

      const fine = [
        "Write `![S](</workspace/shot 1.png>)` for it",
        "<!-- <img src='/workspace/shot 1.png'> -->",
        "```md\n![D](</work/app/dark mode.png>)\n```",
        "> ![D](</work/app/dark mode.png>)",
        "[the file](</work/app/dark mode.png>)",
        "![U](/uploads/1a2b/shot.png)",
        "![L](light.png)",
      ];
      for (const text of fine) {
        expect(yield* write("pulls__comment", { pull: "#1", text })).toMatchObject({ isError: false });
      }
      expect(saidIn(1)).toEqual(fine);

      const literal = {
        pull: "#1",
        text: "![S](/workspace/shot%201.png)",
        files: [{ path: "/workspace/shot%201.png" }],
      };
      expect(yield* write("pulls__comment", literal)).toMatchObject({ isError: false });
    }),
);

it.effect("writes nothing where a host takes no pictures, or has lost one", () =>
  Effect.gen(function* () {
    const without = yield* makeWriting(codeHost);
    const input = { pull: "#1", text: "![L](light.png)", files: [LIGHT] };
    expect(yield* without.write("pulls__comment", input)).toMatchObject({
      isError: true,
      text: expect.stringContaining("no pictures on Code"),
    });
    const { write } = yield* makeWriting();
    takes.isBroken = true;
    expect(yield* write("pulls__comment", input)).toMatchObject({ isError: true });
    expect(saidIn(1)).toEqual([]);
  }),
);

it.effect("adds pictures to an issue that has to be there first, and does not lose the issue if they fail", () =>
  Effect.gen(function* () {
    const { write } = yield* makeWriting(trackerHost);
    const input = { repository: "ABC", title: "Tides", body: "Now: ![L](light.png)", files: [LIGHT] };
    expect(JSON.parse((yield* write("issues__create", input)).text)).not.toHaveProperty("refused");
    expect(issues.get(101)?.body).toBe("Now: ![L](https://tracker.example/pictures/1)");
    expect(uploaded).toMatchObject([{ to: "ABC-101" }]);
    yield* write("issues__comment", { issue: "ABC-1", text: "![L](light.png)", files: [LIGHT] });
    expect(uploaded).toMatchObject([{ to: "ABC-101" }, { to: "ABC-1" }]);
    takes.isBroken = true;
    expect(JSON.parse((yield* write("issues__create", input)).text)).toMatchObject({
      issue: "ABC-102",
      refused: [expect.stringContaining("The storage is full.")],
    });
    // Nothing in it leads to a file that nobody else has.
    expect(issues.get(102)?.body).toBe("Now: ![L]()");
    // What can be known before is no reason to make one.
    expect(yield* write("issues__create", { ...input, files: [LIGHT, { path: "gone.png" }] })).toMatchObject({
      isError: true,
    });
    expect(issues.size).toBe(3);
  }),
);

it.effect("tells the person which pictures go where, and that everybody can see them, and lets them look", () =>
  Effect.gen(function* () {
    const { sees, files } = yield* makeWriting();
    files.set("/tmp/shot.png", PNG);
    const input = {
      pull: "#1",
      text: "![L](light.png) ![S](/tmp/shot.png)",
      files: [LIGHT, { path: "/tmp/shot.png" }],
    };
    const before = yield* sees("pulls__comment", input);
    expect(before).toMatchObject({
      about: "2 pictures for acme/app#1: light.png (9 B), shot.png (9 B)",
      pictures: [
        { name: "light.png", file: { place: null, path: "light.png" } },
        { name: "shot.png", file: null },
      ],
    });
    expect(before).not.toHaveProperty("doubt");
    takes.isPublic = true;
    expect(yield* sees("pulls__open", { title: "Tides", body: "![L](light.png)", files: [LIGHT] })).toMatchObject({
      about: "1 picture for a new pull request in acme/app: light.png (9 B)",
      doubt: expect.stringContaining("acme/app is public"),
    });
    // Another picture under the same name is not what they said yes to.
    takes.isPublic = false;
    files.set("light.png", Uint8Array.from([...PNG.subarray(0, 8), 2]));
    expect(yield* sees("pulls__comment", input)).not.toEqual(before);
    expect(yield* sees("pulls__comment", { pull: "#1", text: "Fine" })).toEqual({
      repository: expect.anything(),
    });
    expect(uploaded).toEqual([]);
  }),
);
