import { allHere, oneHere, openApp } from "./app.ts";
import { coding } from "./runningPlugin.ts";
import { Refused } from "./standInServer.ts";

import { ServiceId } from "@loft/domain/Connection";
import { CredentialRef } from "@loft/domain/Credential";
import { EnvironmentId } from "@loft/domain/Environment";
import { ProjectId } from "@loft/domain/Project";
import { FolderId } from "@loft/domain/ProjectFolder";
import { CloneProblem } from "@loft/plugin-coding/Clone";
import type { CloneStep, KeysThere, NewClone } from "@loft/plugin-coding/Clone";
import { CodingRpcs } from "@loft/plugin-coding/CodingRpcs";
import { AccountId, ForgeKind } from "@loft/plugin-coding/contract/Forge";
import * as PosixPath from "@loft/utils/PosixPath";
import { beforeEach, expect, it } from "vite-plus/test";

// A folder that is got by cloning a repository, where a folder is chosen.

const HOME = "/home/mira";
/** What is there, the one of tides as a checkout. */
const FOLDERS = ["work", "work/sea", "work/sea/north", "work/sea/tides"].map((one) => `${HOME}/${one}`);
const GITHUB = "https://github.com";
const account = {
  id: AccountId.make("mira"),
  kind: ForgeKind.make("github"),
  address: GITHUB,
  credential: CredentialRef.make("loft/github"),
  name: "mira",
  person: { login: "mira", name: null, avatarUrl: null, isBot: false },
  opens: [],
  problem: null,
};
const needsKey = new CloneProblem({
  reason: "NeedsKey",
  detail: "github.com lets in none of the SSH keys at studio.",
});
const keyOf = (name: string) => ({ ref: CredentialRef.make(`loft/${name}`), description: "" });
const own = (repository: string, isPublic: boolean) => ({
  accountId: account.id,
  repository,
  remote: `${GITHUB}/${repository}.git`,
  isPublic,
  changedAt: 0,
});
let ends: ReadonlyArray<CloneStep> | CloneProblem = [];
let branches: { main: string; branches: ReadonlyArray<string>; tags: [] } | CloneProblem | undefined;
let there: KeysThere = { canBeGiven: true, keys: [] };
/** The key that the host lets in, if it wants one. */
let right: string | undefined;
const NAMES = [
  "found",
  "pasted",
  "works",
  "failed",
  "same",
  "back",
  "branch",
  "unread",
  "key",
  "again",
  "keys",
  "made",
  "none",
  "deep",
  "last",
  "later",
  "gone into one",
  "home",
  "missing",
  "other",
];
const app = await openApp(NAMES, (server) => {
  server.answer("plugins.watch", () => [[coding]]);
  server.answerFor("coding", CodingRpcs, {
    hosts: () => [
      [
        {
          kind: account.kind,
          name: "GitHub",
          logo: "",
          address: GITHUB,
          pages: [],
          repositories: "^/(?<repository>[^/]+/[^/]+)(?=/|$)",
          service: ServiceId.make("github"),
          can: ["code" as const, "repos" as const],
        },
      ],
    ],
    accounts: () => ({ accounts: [account], sites: [] }),
    links: () => [],
    cloneable: () => ({ repositories: [own("acme/tides", false), own("acme/boats", true)], problems: [] }),
    keysThere: () => there,
    branches: ({ key }) => {
      if (right !== undefined && key !== right) {
        throw new Refused(needsKey);
      }
      if (branches === undefined || branches instanceof CloneProblem) {
        throw new Refused(branches);
      }
      return branches;
    },
    clone: ({ key }) => {
      if (right !== undefined && key !== right) {
        throw new Refused(needsKey);
      }
      if (ends instanceof CloneProblem) {
        throw new Refused(ends);
      }
      return ends;
    },
  });
  server.answer("folders.known", () => []);
  server.answer("folders.lookIn", ({ path: named }) => {
    const path = named.replace(/^~/, HOME).replace(/(?<=.)\/$/, "");
    const isThere = path === HOME || FOLDERS.some((one) => PosixPath.isWithin(one, path));
    return {
      home: HOME,
      path,
      checkout: null,
      folders: FOLDERS.filter((one) => PosixPath.parent(one) === path).map((one) => ({
        name: PosixPath.name(one),
        isRepository: one.endsWith("tides"),
      })),
      others: [],
      isCut: false,
      problem: isThere ? null : "There is no such folder",
      canBeMade: !isThere,
    };
  });
  server.answer("folders.add", ({ environmentId, path }) => ({
    id: FolderId.make(path),
    environmentId,
    path,
    isRepository: true,
    remote: null,
    isMain: true,
  }));
});
/** Those that come back to the environment of `last`. */
const BACK = new Set(["later", "gone into one"]);
const hostOf = (name: string) => `host-${BACK.has(name) ? "last" : name}`;
for (const name of NAMES) {
  app.workOn(name, hostOf(name));
  app.trust(hostOf(name));
}
beforeEach(() => {
  ends = [];
  right = undefined;
  branches = { main: "trunk", branches: ["summer/timetable", "trunk"], tags: [] };
});

const cloned = (name: string) =>
  app.server
    .heard()
    .filter(({ tag }) => tag === "coding/clone")
    .map(({ payload }) => payload as NewClone)
    .filter(({ environmentId }) => environmentId === EnvironmentId.make(`host-${name}`));
const chosen = (name: string) =>
  app.server.asked("folders.add").filter(({ projectId }) => projectId === ProjectId.make(`project of ${name}`));
const box = () => oneHere("[role=dialog]");
const says = (words: string) => box()?.textContent.includes(words) === true;
const button = (words: string) =>
  [...(box()?.querySelectorAll("button") ?? [])].find(({ textContent }) => textContent.includes(words));
const waysBack = () =>
  [...(box()?.querySelectorAll("button") ?? [])]
    .map((one) => one.getAttribute("aria-label") ?? "")
    .filter((name) => name.startsWith("Back"));

async function toFolders(name: string, folder = "~/work/") {
  await app.open(name);
  await app.press(`Equipment: ${hostOf(name)}`);
  await app.press(`Choose a folder on ${hostOf(name)}`);
  await app.fill("Folder", folder);
}
async function toClone(name: string, folder?: string) {
  await toFolders(name, folder);
  await app.until("the way to clone", () => button("Clone…")?.disabled === false);
  await app.press("Clone…");
  await app.until("the repositories", () => says("acme/tides"));
}
const whereTo = () => box()?.querySelector<HTMLInputElement>("form input") ?? null;
const goesTo = (path: string) => app.until(`it to go to ${path}`, () => whereTo()?.value === path);
/** What typing would replace. */
const marked = () => whereTo()?.value.slice(whereTo()?.selectionStart ?? 0, whereTo()?.selectionEnd ?? 0);
const press = (key: string, more = {}) => {
  app.key(key, { on: whereTo(), ...more });
};
const optionOf = (name: string) => allHere("[role=option]").find(({ textContent }) => textContent.includes(name));
const pick = (name: string) => {
  optionOf(name)?.click();
};

it("clones one of an account into the folder where the person is, by a name of theirs, and chooses it", async () => {
  ends = [{ _tag: "Cloned", path: `${HOME}/work/sea` }];
  await toClone("found");
  expect(says("Private")).toBe(true);
  await app.fill("Repository", "tid");
  await app.until("the others to go", () => !says("acme/boats"));
  expect(button("Clone")?.disabled).toBe(true);
  pick("acme/tides");
  await goesTo("~/work/tides");
  expect([document.activeElement, marked()]).toEqual([whereTo(), "tides"]);
  await app.fill("Clone to", "~/work/sea");
  await app.press("Clone");
  await app.until("it to be chosen", () => chosen("found").length === 1);
  expect(cloned("found")).toMatchObject([{ folder: `${HOME}/work`, name: "sea", remote: `${GITHUB}/acme/tides.git` }]);
  expect(chosen("found")).toMatchObject([{ path: `${HOME}/work/sea` }]);
});

it("takes an address that is pasted, also of a page in it", async () => {
  ends = [{ _tag: "Cloned", path: `${HOME}/work/lighthouse` }];
  await toClone("pasted");
  await app.fill("Repository", `${GITHUB}/keeper/lighthouse/tree/main/src`);
  await goesTo("~/work/lighthouse");
  await app.press("Clone");
  await app.until("it to be chosen", () => chosen("pasted").length === 1);
  expect(cloned("pasted")).toMatchObject([{ name: "lighthouse", remote: `${GITHUB}/keeper/lighthouse.git` }]);
});

it("stays and says how far it is", async () => {
  ends = [{ _tag: "Works", what: "Receiving objects", percent: 45 }];
  await toClone("works");
  pick("acme/boats");
  await goesTo("~/work/boats");
  await app.press("Clone");
  await app.until("how far it is", () => says("Receiving objects · 45%"));
  expect(box()?.querySelector("form [type=submit]")?.getAttribute("aria-busy")).toBe("true");
  expect(chosen("works")).toEqual([]);
});

it("says why it failed, chooses nothing, and can be tried again", async () => {
  ends = new CloneProblem({ reason: "Failed", detail: "Could not resolve host: github.com" });
  await toClone("failed");
  pick("acme/boats");
  await goesTo("~/work/boats");
  await app.press("Clone");
  await app.until("the reason", () => says("Could not resolve host: github.com"));
  expect(button("Clone")?.disabled).toBe(false);
  expect(button("Use this folder")).toBeUndefined();
  expect(chosen("failed")).toEqual([]);
});

it("offers the folder that is there already, if it is of the same repository", async () => {
  ends = new CloneProblem({
    reason: "Same",
    detail: "boats is there already, as a clone of this repository. Its branch stays as it is.",
  });
  await toClone("same");
  pick("acme/boats");
  await goesTo("~/work/boats");
  await app.press("Clone");
  await app.until("what becomes of its branch", () => says("Its branch stays as it is"));
  await app.press("Use this folder");
  await app.until("it to be chosen", () => chosen("same").length === 1);
  expect(chosen("same")).toMatchObject([{ path: `${HOME}/work/boats` }]);
});

it("has one way back, to the folders where the person was", async () => {
  await toClone("back");
  expect(waysBack()).toEqual(["Back to the folders"]);
  await app.press("Back to the folders");
  await app.until("the folders", () => box()?.querySelector("[aria-label=Folders]") !== null);
  expect(says("Clone a repository")).toBe(false);
  expect(says("work")).toBe(true);
  expect(waysBack()).toEqual([expect.stringMatching(/^Back from: /)]);
});

it("clones the branch that is chosen, and takes the main one of another repository", async () => {
  ends = [{ _tag: "Cloned", path: `${HOME}/work/boats` }];
  await toClone("branch");
  pick("acme/boats");
  await app.press("Branch: trunk");
  await app.until("the branches", () => optionOf("summer/timetable") !== undefined);
  optionOf("summer/timetable")?.click();
  await app.button("Branch: summer/timetable");
  pick("acme/tides");
  await app.button("Branch: trunk");
  pick("acme/boats");
  await app.button("Branch: summer/timetable");
  await goesTo("~/work/boats");
  await app.press("Clone");
  await app.until("it to be chosen", () => chosen("branch").length === 1);
  expect(cloned("branch")).toMatchObject([{ name: "boats", branch: "summer/timetable" }]);
});

it("needs nobody to wait for the branches, nor that they can be read", async () => {
  branches = new CloneProblem({ reason: "Failed", detail: "The host did not answer in 45 seconds" });
  ends = [{ _tag: "Cloned", path: `${HOME}/work/boats` }];
  await toClone("unread");
  pick("acme/boats");
  await goesTo("~/work/boats");
  await app.press("Clone");
  await app.until("it to be chosen", () => chosen("unread").length === 1);
  expect(cloned("unread").map(({ branch }) => branch)).toEqual([undefined]);
  expect(says("did not answer")).toBe(false);
});

const SSH_REMOTE = "git@github.com:keeper/lighthouse.git";

it("takes the only key of the zones by itself where one is needed, and the last one for that host from then on", async () => {
  right = "loft/pier";
  there = { canBeGiven: true, keys: [keyOf("pier")] };
  ends = [{ _tag: "Cloned", path: `${HOME}/work/lighthouse` }];
  await toClone("key");
  await app.fill("Repository", SSH_REMOTE);
  await app.until("what is wrong", () => says("github.com lets in none of the SSH keys at studio."));
  await app.until("the key", () => says("pier"));
  await goesTo("~/work/lighthouse");
  await app.press("Clone");
  await app.until("it to be chosen", () => chosen("key").length === 1);
  expect(cloned("key")).toMatchObject([{ remote: SSH_REMOTE, key: "loft/pier" }]);
  await toClone("again");
  await app.fill("Repository", "git@github.com:keeper/harbour.git");
  await app.button("Branch: trunk");
  expect(says("lets in none")).toBe(false);
});

it("has the person choose one of several keys", async () => {
  right = "loft/quay";
  there = { canBeGiven: true, keys: [keyOf("pier"), keyOf("quay")] };
  await toClone("keys");
  await app.fill("Repository", "git@git.example:keeper/lighthouse.git");
  await app.until("the choice", () => box()?.querySelector("[aria-label='SSH key']") !== null);
  expect(button("Clone")?.disabled).toBe(true);
  await app.press("SSH key");
  await app.until("the keys", () => optionOf("quay") !== undefined);
  optionOf("quay")?.click();
  await app.button("Branch: trunk");
  await app.until("no word of keys", () => !says("lets in none"));
  expect(button("Clone")?.disabled).toBe(false);
});

it("says where no key can be given, and leads to the address at which the account signs in", async () => {
  // Not even with the one that was taken last for this host.
  right = "loft/none";
  there = { canBeGiven: false, keys: [] };
  await toClone("made");
  await app.fill("Repository", SSH_REMOTE);
  await app.until("the limit", () => says("Loft can't provide an SSH key there. With https, your account is used."));
  right = undefined;
  await app.press("Use https");
  await app.until("the other address", () => says("github.com/keeper/lighthouse"));
  await app.button("Branch: trunk");
  expect(box()?.querySelector<HTMLInputElement>("[aria-label=Repository]")?.value).toBe(
    `${GITHUB}/keeper/lighthouse.git`,
  );
});

it("says that there is no key to choose from", async () => {
  right = "loft/none";
  there = { canBeGiven: true, keys: [] };
  await toClone("none");
  await app.fill("Repository", "git@git.example:keeper/lighthouse.git");
  await app.until("the reason", () => says("The keychain has no key for its zones either."));
  expect(button("Keychain")).toBeDefined();
});

it("takes any path, offers the folders on the way, and lets typing change the name in them only", async () => {
  ends = [{ _tag: "Cloned", path: `${HOME}/work/sea/north/new/buoys` }];
  await toClone("deep", "~/");
  pick("acme/boats");
  await goesTo("~/boats");
  await app.fill("Clone to", "~/wo");
  await app.until("the folder", () => optionOf("work") !== undefined);
  press("Tab");
  await goesTo("~/work/boats");
  expect(marked()).toBe("boats");
  await app.until("what is in there", () => optionOf("sea") !== undefined);
  pick("sea");
  await goesTo("~/work/sea/boats");
  // A clone is put into no checkout.
  await app.until("what is in there", () => optionOf("north") !== undefined);
  expect(allHere("form [role=option]").map(({ textContent }) => textContent)).toEqual(["north"]);
  await app.fill("Clone to", "~/work/sea/north/new/buoys");
  await app.until("what is made", () => says("Creates ~/work/sea/north/new"));
  press("Enter");
  await app.until("it to be chosen", () => chosen("deep").length === 1);
  expect(cloned("deep")).toMatchObject([{ folder: `${HOME}/work/sea/north/new`, name: "buoys" }]);
});

it("changes the name with the repository, until the person has written another one", async () => {
  await toClone("other");
  pick("acme/boats");
  await goesTo("~/work/boats");
  await app.fill("Clone to", "~/work/sea/boats");
  pick("acme/tides");
  await goesTo("~/work/sea/tides");
  await app.fill("Clone to", "~/work/sea/mine");
  pick("acme/boats");
  await app.until("the other one", () => optionOf("acme/boats")?.getAttribute("aria-current") === "true");
  expect(whereTo()?.value).toBe("~/work/sea/mine");
});

it("begins in the folder that was cloned into last, for who has gone into none", async () => {
  ends = [{ _tag: "Cloned", path: `${HOME}/work/sea/boats` }];
  await toClone("last", "~/");
  pick("acme/boats");
  await app.fill("Clone to", "~/work/sea/boats");
  await app.press("Clone");
  await app.until("it to be chosen", () => chosen("last").length === 1);
  await toClone("later", "~/");
  expect(whereTo()?.value).toBe("~/work/sea/");
  await toClone("gone into one", "~/work/");
  expect(whereTo()?.value).toBe("~/work/");
  // It is of that environment alone.
  await toClone("home", "~/");
  expect(whereTo()?.value).toBe("~/");
});

it("says at once that the host has no such repository, and clones nothing", async () => {
  const detail = "github.com has no keeper/lihgthouse, or does not show it to studio.";
  branches = new CloneProblem({ reason: "NotFound", detail });
  await toClone("missing");
  await app.fill("Repository", `${GITHUB}/keeper/lihgthouse`);
  await app.until("the reason", () => says(detail));
  expect(button("Clone")?.disabled).toBe(true);
  branches = { main: "trunk", branches: ["trunk"], tags: [] };
  await app.fill("Repository", `${GITHUB}/keeper/lighthouse`);
  await app.button("Branch: trunk");
  expect([says(detail), button("Clone")?.disabled]).toEqual([false, false]);
});
