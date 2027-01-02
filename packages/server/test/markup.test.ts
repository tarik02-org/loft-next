import * as NodeServices from "@effect/platform-node/NodeServices";
import { BOUNDED, INNER, PLAIN, WRITTEN } from "@loft/domain/messageTags";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { expect, it } from "@effect/vitest";
import { forFile } from "./support/forFile.ts";

// The rule and the list of the tags are in `docs/internals/context.md`.

const ROOT = new URL("../../..", import.meta.url).pathname;
/** What is drawn for people, where a tag is one of HTML. */
const DRAWN = /^packages\/(?:ci|client|desktop|docs|ui|web)\/|\/src\/(?:client|kit|web)\/|\/src\/testing\//;
const ALLOWED = new Set([
  // Where they are written.
  "packages/domain/src/messageTags.ts",
  // Pages for a browser that are not the app.
  "packages/plugin/src/server/plainPage.ts",
  "packages/server/src/credentials/otherBrowser.ts",
  "packages/server/src/http/apartRoute.ts",
  "packages/server/src/http/backRoutes.ts",
  "plugins/crafts/src/dress.ts",
  "plugins/portal/src/server/answering.ts",
  "plugins/portal/src/server/waking.ts",
  // What launchd reads.
  "packages/server/src/service/launchd.ts",
  // Pi's own, which is found again in what Pi wrote.
  "plugins/pi/src/server/summing.ts",
]);
/** The end of one, as each has one, also where its name is put together. */
const END = /<\/(?:[a-z][\w.-]*|\$\{[^}]*\})(?:\$\{[^}]*\}|[\w.-])*>/g;
const COMMENT = /^\s*(?:\/\/|\/?\*)/;

const { sources, document } = await forFile(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const folders = yield* Effect.forEach(["packages", "plugins"], (parent) =>
      Effect.map(fs.readDirectory(`${ROOT}${parent}`), (names) => names.map((name) => `${parent}/${name}/src`)),
    );
    const files = yield* Effect.forEach(
      folders.flat(),
      Effect.fnUntraced(function* (folder) {
        const names = (yield* fs.exists(`${ROOT}${folder}`))
          ? yield* fs.readDirectory(`${ROOT}${folder}`, { recursive: true })
          : [];
        return names
          .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
          .map((name) => `${folder}/${name}`);
      }),
    );
    return {
      sources: yield* Effect.forEach(
        files.flat().filter((name) => !DRAWN.test(name) && !ALLOWED.has(name)),
        (name) => Effect.map(fs.readFileString(`${ROOT}${name}`), (text) => ({ name, text })),
        { concurrency: 32 },
      ),
      document: yield* fs.readFileString(`${ROOT}docs/internals/context.md`),
    };
  }).pipe(Effect.provide(NodeServices.layer)),
);

it("has all tags for models in one place", () => {
  expect(sources.length).toBeGreaterThan(300);
  const byHand = sources.flatMap(({ name, text }) =>
    text
      .split("\n")
      .flatMap((line, index) =>
        COMMENT.test(line) ? [] : [...line.matchAll(END)].map(([tag]) => `${name}:${index + 1} ${tag}`),
      ),
  );
  expect(byHand).toEqual([]);
});

it("has a document that lists each of them", () => {
  const listed = [...document.matchAll(/^\| `<([a-z-]+)>`/gm)].map(([, name]) => name);
  const all = [...PLAIN, ...BOUNDED, ...INNER, ...WRITTEN];
  expect(listed).toHaveLength(all.length);
  expect(new Set(listed)).toEqual(new Set<string>(all));
});
