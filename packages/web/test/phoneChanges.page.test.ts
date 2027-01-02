import { PHONE, sizePage } from "./page.ts";
import { openApp } from "./app.ts";
import { coding } from "./runningPlugin.ts";

import { EnvironmentId } from "@loft/domain/Environment";
import { RepositoryId } from "@loft/domain/Repository";
import { CodingRpcs } from "@loft/plugin-coding/CodingRpcs";
import { beforeAll, expect, it } from "vite-plus/test";

// What has changed, as a phone has it.

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  sizePage(PHONE);
  app = await openApp(["tides"], (server) => {
    server.answer("plugins.watch", () => [[coding]]);
    server.answerFor("coding", CodingRpcs, {
      checkouts: () => [
        {
          id: RepositoryId.make("boats"),
          path: "/home/keeper/boats",
          environmentId: EnvironmentId.make("harbor"),
          environment: "harbor",
          isMain: true,
        },
      ],
      changes: () => ({
        branch: "winter-timetable",
        base: null,
        ahead: 0,
        behind: 0,
        files: [
          { path: "fares.ts", from: null, kind: "Added" as const, added: 1, removed: 0 },
          { path: "src/data/seasons.ts", from: null, kind: "Modified" as const, added: 3, removed: 1 },
        ],
        isCut: false,
      }),
      patch: () => ({ text: "", isTooLong: false }),
    });
  });
  await app.touch("tides");
  await app.comesTo("tides");
});

const sheet = () => document.querySelector("[role=dialog]");

it("has the changed files in a sheet as a tree has them, each with its folder and how many lines changed", async () => {
  await app.touch("Changes");
  await app.touch("2 files");
  await app.until("the files", () => sheet()?.querySelectorAll("li").length === 2);
  expect([...(sheet()?.querySelectorAll("li") ?? [])].map(({ textContent }) => textContent)).toEqual([
    "seasons.tssrc/data+3-1",
    "fares.ts+1-0",
  ]);
  await app.touch("fares.ts");
  await app.until("the changes alone", () => sheet() === null);
});

it("says over the tab what is checked out", () => {
  expect(document.querySelector("header h1 + p")?.textContent).toBe("winter-timetable");
});
