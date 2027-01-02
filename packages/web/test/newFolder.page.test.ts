import { allHere, oneHere, openApp } from "./app.ts";
import { Refused } from "./standInServer.ts";

import { EnvironmentId, EnvironmentUnavailable } from "@loft/domain/Environment";
import { FolderId, FolderProblem } from "@loft/domain/ProjectFolder";
import { ProjectId } from "@loft/domain/Project";
import { ProviderId } from "@loft/domain/Template";
import * as PosixPath from "@loft/utils/PosixPath";
import { beforeEach, expect, it } from "vite-plus/test";

// A folder that is not there yet, made and chosen with one press.

const HOME = "/home/mira";
/** What is in the environment, by its full path. */
let folders = new Set<string>();
const files = new Set([`${HOME}/letters`]);
/** What making one ends with, if not with a folder. */
let refusal: string | undefined;
const NAMES = ["deep", "one", "near", "search", "file", "refused", "sandbox", "offline"];
const app = await openApp(NAMES, (server) => {
  server.answer("folders.known", () => []);
  server.answer("machines.list", () => [
    {
      environmentId: EnvironmentId.make("host-sandbox"),
      spec: {
        provider: ProviderId.make("p"),
        image: "debian",
        cpus: 1,
        memoryMb: 512,
        setup: "",
        folders: ["~/work"],
        retention: {},
      },
      fromTemplate: {
        provider: ProviderId.make("p"),
        image: "debian",
        cpus: 1,
        memoryMb: 512,
        setup: "",
        folders: ["~/work"],
        retention: {},
      },
      projectId: null,
      kept: true,
      state: "hot",
      wanted: "hot",
      keepsPrograms: true,
      isAway: false,
      problem: null,
      heldUntil: null,
      archive: null,
      next: null,
    },
  ]);
  server.answer("folders.lookIn", ({ path: named }) => {
    if (named.includes("offline")) {
      throw new Refused(
        new EnvironmentUnavailable({
          environment: "host-offline",
          reason: { _tag: "Unreachable" },
          detail: "Connection refused",
        }),
      );
    }
    const path = named.replace(/^~/, HOME).replace(/(?<=.)\/$/, "");
    const isThere = folders.has(path);
    const way = [...folders].filter((one) => PosixPath.isWithin(path, one));
    const isUnderFile = [...files].some((one) => PosixPath.isWithin(path, one));
    return {
      home: HOME,
      path,
      checkout: null,
      folders: [...folders]
        .filter((one) => one !== path && PosixPath.parent(one) === path)
        .map((one) => ({ name: PosixPath.name(one), isRepository: false })),
      others: [...files].filter((one) => PosixPath.parent(one) === path).map((one) => PosixPath.name(one)),
      isCut: false,
      problem: isThere ? null : "There is no such folder",
      canBeMade: !isThere && way.length > 0 && !isUnderFile,
    };
  });
  server.answer("folders.make", ({ path }) => {
    if (refusal !== undefined) {
      throw new Refused(new FolderProblem({ detail: refusal }));
    }
    for (let one = path; !folders.has(one); one = PosixPath.parent(one)) {
      folders.add(one);
    }
  });
  server.answer("folders.add", ({ environmentId, path }) => ({
    id: FolderId.make(path),
    environmentId,
    path,
    isRepository: false,
    remote: null,
    isMain: true,
  }));
});
for (const name of NAMES) {
  app.workOn(name, `host-${name}`);
  app.trust(`host-${name}`);
}
beforeEach(() => {
  folders = new Set(["/", "/home", HOME, `${HOME}/work`, `${HOME}/work/containers`]);
  refusal = undefined;
});

const made = (name: string) =>
  app.server.asked("folders.make").filter(({ environmentId }) => environmentId === EnvironmentId.make(`host-${name}`));
const chosen = (name: string) =>
  app.server.asked("folders.add").filter(({ projectId }) => projectId === ProjectId.make(`project of ${name}`));
/** The names of what can be pressed under the list. */
const offers = () =>
  allHere("[role=dialog] button")
    .map(({ textContent }) => textContent)
    .filter((one) => /“/.test(one));
const says = (words: string) => oneHere("[role=dialog]")?.textContent.includes(words) === true;
/** Types it into the field for a folder of the thread's environment. */
async function looksFor(name: string, text: string) {
  await app.open(name);
  await app.press(`Equipment: host-${name}`);
  await app.press(`Choose a folder on host-${name}`);
  await app.fill("Folder", text);
  return oneHere("[role=dialog] input");
}

it("makes a folder with those above it that are missing, says so before, and chooses it", async () => {
  await looksFor("deep", "~/work/boats/red");
  await app.until("what is made", () => says("Creates ~/work/boats/red"));
  expect(says("There is no such folder")).toBe(false);
  expect(offers()).toEqual([expect.stringMatching(/^Create and use “red”/)]);
  await app.press("Create and use “red”");
  await app.until("it to be chosen", () => chosen("deep").length === 1);
  expect(made("deep")).toMatchObject([{ path: `${HOME}/work/boats/red` }]);
  expect(chosen("deep")).toMatchObject([{ path: `${HOME}/work/boats/red` }]);
});

it("does the same with the keys, for a name in the folder where one is", async () => {
  const field = await looksFor("one", "boats");
  await app.until("the offer", () => offers().length === 1);
  // It goes into what is found, and nothing is.
  app.key("Enter", { on: field });
  expect(made("one")).toEqual([]);
  app.key("Enter", { on: field, ctrlKey: true });
  await app.until("it to be chosen", () => chosen("one").length === 1);
  expect([made("one"), chosen("one")]).toMatchObject([[{ path: `${HOME}/boats` }], [{ path: `${HOME}/boats` }]]);
});

it("uses what is found by a part of its name, and makes one of that name only by its own button", async () => {
  const field = await looksFor("near", "~/work/cont");
  await app.until("both offers", () => offers().length === 2);
  expect(offers()).toEqual([
    expect.stringMatching(/^Create and use “cont”/),
    expect.stringMatching(/^Use “containers”/),
  ]);
  app.key("Enter", { on: field, ctrlKey: true });
  await app.until("it to be chosen", () => chosen("near").length === 1);
  expect([made("near"), chosen("near")]).toMatchObject([[], [{ path: `${HOME}/work/containers` }]]);
});

it("offers to make none of a name that is there", async () => {
  await looksFor("search", "~/work/containers");
  await app.until("the offer", () => offers().length > 0);
  expect(offers()).toEqual([expect.stringMatching(/^Use “containers”/)]);
});

it("offers to make none where a file is, or below it", async () => {
  await looksFor("file", "letters");
  await app.until("the list", () => says("No results"));
  expect(offers()).toEqual([]);
  await app.fill("Folder", "letters/of/may");
  await app.until("the list of the other", () => says("There is no such folder"));
  expect(offers()).toEqual([]);
});

it("says why it was not made, and chooses nothing then", async () => {
  refusal = "Permission denied";
  await looksFor("refused", "boats");
  await app.press("Create and use “boats”");
  await app.until("an end", () => oneHere("[role=dialog] [aria-busy=true]") === null);
  await app.until("the reason", () => says("Permission denied"));
  // It can be tried again.
  expect(offers()).toEqual([expect.stringMatching(/^Create and use “boats”/)]);
  expect(chosen("refused")).toEqual([]);
});

const note = () => allHere("[role=dialog] p").find((one) => one.textContent.includes("keeps only ~/work"));
const isSaid = () => note()?.classList.contains("invisible") === false;

it("says of a sandbox that its archive doesn't have a folder, and nothing of one that it has", async () => {
  await looksFor("sandbox", "~/");
  await app.until("the word", isSaid);
  await app.fill("Folder", "~/work/containers");
  await app.until("it to be gone", () => note()?.classList.contains("invisible") === true);
  await app.fill("Folder", "~/");
  await app.until("the word again", isSaid);
  expect(chosen("sandbox")).toEqual([]);
});

const mark = () => document.querySelector("nav[aria-label=Pages] a[href*=environments]")?.textContent;

it("shows a failed SSH connection in use until the next folder answers, without probing", async () => {
  const before = app.server.asked("environments.status").length;
  await looksFor("offline", "~/offline/child");
  await app.until("the outage", () => mark() === "Environments. Not working");
  await app.fill("Folder", "~/work/containers");
  await app.until("reached again", () => mark() === "Environments");
  expect(app.server.asked("environments.status")).toHaveLength(before);
});
