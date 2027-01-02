import { allHere, openApp } from "./app.ts";
import { coding } from "./runningPlugin.ts";

import { EnvironmentId } from "@loft/domain/Environment";
import { RepositoryId } from "@loft/domain/Repository";
import { CodingRpcs } from "@loft/plugin-coding/CodingRpcs";
import { beforeAll, expect, it } from "vite-plus/test";

// A thread that works in several repositories has them in a list under its message field.

const checkout = (id: string, path: string, isMain = false) => ({
  id: RepositoryId.make(id),
  path,
  environmentId: EnvironmentId.make("harbor"),
  environment: "harbor",
  isMain,
});

const changed = new Set(["old", "buoys"]);
let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["tides"], (server) => {
    server.answer("plugins.watch", () => [[coding]]);
    server.answerFor("coding", CodingRpcs, {
      checkouts: () => [
        checkout("charts", "/work/charts"),
        checkout("old", "/old/boats"),
        checkout("boats", "/work/boats", true),
        checkout("buoys", "/work/buoys"),
      ],
      changes: ({ checkoutId: id }) => ({
        branch: `${id}-branch`,
        base: null,
        ahead: 0,
        behind: 0,
        files: changed.has(id)
          ? [{ path: `${id}.ts`, from: null, kind: "Modified" as const, added: 3, removed: 1 }]
          : [],
        isCut: false,
      }),
      patch: () => ({ text: "", isTooLong: false }),
    });
  });
  await app.open("tides");
});

const scopes = () => allHere("[role=menuitemradio]");
const rows = () => allHere("[aria-label=Repositories] button");

it("has those with changes first and then the main one, and leads to the changes of the one that is chosen", async () => {
  await app.press("4 repositories");
  await app.until("the repositories", () => rows().length === 4);
  expect(rows().map(({ textContent }) => textContent)).toEqual([
    "boats/oldold-branch+3-1",
    "buoysbuoys-branch+3-1",
    "boats/workboats-branch",
    "chartscharts-branch",
  ]);

  rows()[1]?.click();
  await app.until("the changes", () => app.tabs().some((tab) => tab.includes("Changes")));
  await app.sees("buoysbuoys-branch");
  expect(rows()).toEqual([]);

  // Also where the tab is open already, at another one.
  await app.open("tides");
  await app.press("4 repositories");
  await app.until("the repositories again", () => rows().length === 4);
  rows()[0]?.click();
  await app.sees("boatsold-branch");
});

it("asks Git again each time, and leads to what it has counted", async () => {
  await app.press("Which changes: Uncommitted");
  await app.until("the choice", () => scopes().length === 2);
  scopes()[0]?.click();
  await app.button("Which changes: Changes");

  changed.add("charts");
  await app.open("tides");
  await app.press("4 repositories");
  await app.until("the repositories", () => rows().length === 4);
  expect(rows().map(({ textContent }) => textContent)).toContain("chartscharts-branch+3-1");
  expect(rows().at(-1)?.textContent).toContain("boats/work");

  rows()[0]?.click();
  await app.button("Which changes: Uncommitted");
});
