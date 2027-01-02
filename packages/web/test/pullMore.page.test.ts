import { agent, allHere, openApp, user } from "./app.ts";
import { coding } from "./runningPlugin.ts";
import { Refused } from "./standInServer.ts";

import { ServiceId } from "@loft/domain/Connection";
import { CredentialRef } from "@loft/domain/Credential";
import { CodingRpcs } from "@loft/plugin-coding/CodingRpcs";
import { AccountId, ForgeKind, ForgeProblem } from "@loft/plugin-coding/contract/Forge";
import type { Comment, Pull, PullFile, PullTerms, ShownForge } from "@loft/plugin-coding/contract/Forge";
import { beforeAll, beforeEach, expect, it } from "vite-plus/test";

// What a person does with the branch, the comments and the files of a pull request on its page.

const HOST = "https://forge.example";
const personOf = (login: string) => ({ login, name: null, avatarUrl: null, isBot: false });
const account = {
  id: AccountId.make("ann"),
  kind: ForgeKind.make("fake"),
  address: HOST,
  credential: CredentialRef.make("loft/forge"),
  name: "ann",
  person: personOf("ann"),
  opens: [],
  problem: null,
};
const pullOf = (number: number, more: Partial<Pull> = {}): Pull => ({
  ref: { accountId: account.id, repository: "acme/app", kind: "pull", number },
  url: `${HOST}/acme/app/pull/${number}`,
  title: `Change ${number}`,
  author: personOf("ann"),
  labels: [],
  createdAt: 0,
  updatedAt: 0,
  state: "open",
  head: "tides",
  base: "main",
  body: "High and low",
  commit: "c0ffee1",
  commits: 1,
  files: 2,
  added: 1,
  removed: 1,
  reviewed: null,
  reviewers: [],
  assignees: [],
  merging: "possible",
  methods: ["squash"],
  checks: [],
  entries: [],
  ...more,
});
const forge: ShownForge = {
  kind: account.kind,
  name: "Fake",
  logo: "",
  address: HOST,
  pull: { name: "pull request", short: "PR", sign: "#" },
  updatesBy: ["merge", "rebase"],
  pages: [],
  service: ServiceId.make("fake"),
  can: ["code", "issues"],
  has: ["seen", "forkRuns", "reactions"],
  issuesIn: "repository",
};

const fileOf = (path: string, line: string): PullFile => ({
  path,
  from: null,
  kind: "Modified",
  added: 1,
  removed: 1,
  patch: `@@ -1 +1 @@\n-ebb\n+${line}\n`,
});

const pulls = new Map<number, Pull>();
const change = (number: number, more: Partial<Pull>) => {
  pulls.set(number, { ...(pulls.get(number) ?? pullOf(number)), ...more });
};
let files: ReadonlyArray<PullFile> = [];
let head: string | null = "c0ffee1";
let terms: PullTerms = { _tag: "CanWait" };
/** What the host was told, in its order. */
const told: Array<readonly [string, unknown]> = [];
let waiting: ReadonlyArray<{ readonly id: number; readonly name: string; readonly url: string }> = [];

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["behind", "wait", "off", "branch", "comment", "files", "fork", "versions", "find"], (server) => {
    server.answer("plugins.watch", () => [[coding]]);
    server.answerFor("coding", CodingRpcs, {
      hosts: () => [[forge]],
      accounts: () => ({ accounts: [account], sites: [] }),
      links: () => [],
      speakers: () => [],
      opened: () => undefined,
      spoken: () => [],
      checkouts: () => [],
      mine: () => ({ accounts: [] }),
      access: () => "write" as const,
      files: () => files,
      labels: () => [],
      terms: () => terms,
      pull: ({ number }) => pulls.get(number) ?? pullOf(number),
      updateBranch: ({ ref, ...how }) => {
        if (how.commit !== pulls.get(ref.number)?.commit) {
          throw new Refused(new ForgeProblem({ reason: { _tag: "Changed" }, detail: "There are new commits" }));
        }
        told.push(["updateBranch", how]);
        change(ref.number, { commit: "c0ffee2", isBehind: false, merging: "possible" });
        return undefined;
      },
      mergeLater: ({ ref, how }) => {
        told.push(["mergeLater", how]);
        const { mergesBy: _was, ...rest } = pulls.get(ref.number) ?? pullOf(ref.number);
        pulls.set(ref.number, how === null ? rest : { ...rest, mergesBy: how.method });
        return undefined;
      },
      headBranch: () => ({ commit: head }),
      deleteBranch: ({ name, commit }) => {
        told.push(["deleteBranch", { name, commit }]);
        head = null;
        return undefined;
      },
      restoreBranch: ({ name, commit }) => {
        told.push(["restoreBranch", { name, commit }]);
        head = commit;
        return undefined;
      },
      seenFiles: () => [],
      waitingRuns: () => waiting,
      approveRuns: ({ ids }) => {
        told.push(["approveRuns", ids]);
        waiting = [];
        return undefined;
      },
      editComment: ({ ref, comment, ...text }) => {
        told.push(["editComment", { comment, ...text }]);
        change(ref.number, { entries: [{ _tag: "Said", comment: { ...mine, body: text.body } }] });
        return undefined;
      },
      deleteComment: ({ ref, comment }) => {
        told.push(["deleteComment", comment]);
        change(ref.number, { entries: [] });
        return undefined;
      },
      reactors: () => [{ feeling: "up" as const, people: ["bob"], isMine: false }],
      react: ({ comment, feeling, isOn }) => {
        told.push(["react", { comment, feeling, isOn }]);
        return undefined;
      },
    });
  });
});
beforeEach(() => {
  told.length = 0;
  files = [];
});

const mine: Comment = {
  id: "comment:1",
  author: personOf("ann"),
  body: "Spring tide",
  at: 0,
  url: null,
  reactions: [{ feeling: "up", count: 1 }],
};

const labelOf = (one: Element) => one.getAttribute("aria-label") ?? one.textContent.trim();
const buttons = () => allHere("main button").map(labelOf);
const everywhere = () => allHere("button").map(labelOf);
const rows = () => allHere("[role=menu][data-open] [role=menuitem]").map(labelOf);
const has = (words: string) => document.body.textContent.includes(words);
/** Shows a pull request beside a thread of its own. */
const show = async (thread: string, pull: Pull) => {
  const { number } = pull.ref;
  pulls.set(number, pull);
  app.say(thread, "idle", [user("What is open?"), agent(`See [@it](loft:coding/pull/ann/acme/app/${number}).`)]);
  await app.open(thread);
  await app.press("it");
  await app.until("the pull request", () => buttons().includes("More"));
};
const undo = () => {
  allHere("button")
    .find((one) => one.textContent === "Undo")
    ?.click();
};
const canUndo = () => everywhere().includes("Undo");

it("merges the base into a branch that is behind, for the commit that was seen", async () => {
  await show("behind", pullOf(1, { isBehind: true, merging: "blocked" }));
  await app.until("what is in the way", () => has("Behind main"));
  await app.press("More");
  await app.until("the menu", () => rows().length > 0);
  // A rebase replaces commits, so it says so.
  expect(rows().find((row) => row.startsWith("Rebase"))).toContain("Replaces its commits");
  app.key("Escape");
  await app.press("Merge main into it");
  await app.until("the update", () => !has("Behind main"));
  expect(told).toEqual([["updateBranch", { way: "merge", commit: "c0ffee1" }]]);
});

it("has it merged once it is ready, says so, and takes that back", async () => {
  const check = { id: "1", name: "unit", description: null, url: null, took: null, hasLog: false };
  await show("wait", pullOf(2, { checks: [{ ...check, state: "pending" }] }));
  await app.until("the running check", () => has("1 of 1 check"));
  await app.press("More");
  await app.until("the row", () => rows().includes("Merge when ready"));
  await app.press("Merge when ready");
  await app.until("what it waits for", () => buttons().includes("Don't merge"));
  expect(told).toEqual([["mergeLater", { method: "squash", commit: "c0ffee1" }]]);
  await app.press("Don't merge");
  await app.until("the end of it", () => !buttons().includes("Don't merge"));
  expect(told.at(-1)).toEqual(["mergeLater", null]);
});

it("says why its host would not merge it once it is ready, and leads to where that is changed", async () => {
  terms = { _tag: "TurnedOff", settings: `${HOST}/acme/app/settings` };
  await show("off", pullOf(8, { reviewed: "required", merging: "blocked" }));
  await app.press("More");
  await app.until("the reason", () => rows().some((row) => row.includes("The repository doesn't allow it")));
  const off = allHere("[role=menu][data-open] [aria-disabled=true]").map(labelOf);
  expect(off).toEqual([expect.stringContaining("Merge when ready")]);
  expect(rows()).toContain("Allow it in the settings on Fake");
  app.key("Escape");
});

it("deletes the branch of a merged one, and restores it at the same commit", async () => {
  await show("branch", pullOf(3, { state: "merged" }));
  await app.until("the branch", () => buttons().includes("Delete branch"));
  await app.press("Delete branch");
  await app.until("its end", () => buttons().includes("Restore branch") && canUndo());
  undo();
  await app.until("the branch again", () => buttons().includes("Delete branch"));
  const branch = { name: "tides", commit: "c0ffee1" };
  expect(told).toEqual([
    ["deleteBranch", branch],
    ["restoreBranch", branch],
  ]);
});

const menuOf = ({ id }: Comment) =>
  allHere(`main [data-anchor="comment ${id}"] button`).find((one) => labelOf(one) === "More for the comment");

it("edits, reacts to and deletes a comment of one's own, and asks before it is gone", async () => {
  const theirs = { ...mine, id: "comment:2", author: personOf("bob"), body: "Neap tide", reactions: [] };
  await show(
    "comment",
    pullOf(4, {
      entries: [
        { _tag: "Said", comment: mine },
        { _tag: "Said", comment: theirs },
      ],
    }),
  );
  await app.until("the comments", () => has("Neap tide"));
  menuOf(theirs)?.click();
  await app.until("the menu of another's", () => rows().length > 0);
  expect(rows()).not.toContain("Edit");
  app.key("Escape");
  await app.until("no menu", () => rows().length === 0);

  await app.press("Thumbs up: 1");
  await app.until("the reaction", () => buttons().includes("Thumbs up: 2"));
  expect(told).toEqual([["react", { comment: "comment:1", feeling: "up", isOn: true }]]);

  menuOf(mine)?.click();
  await app.until("the menu", () => rows().includes("Edit"));
  await app.press("Edit");
  await app.fill("Comment", "High tide");
  await app.press("Save");
  await app.until("the new words", () => has("High tide") && !buttons().includes("Save"));
  expect(told.at(-1)).toEqual(["editComment", { comment: "comment:1", body: "High tide", was: "Spring tide" }]);

  menuOf(mine)?.click();
  await app.until("the menu", () => rows().includes("Delete…"));
  await app.press("Delete…");
  await app.until("the question", () => has("can't be brought back"));
  expect(told).toHaveLength(2);
  await app.press("Delete");
  await app.until("its end", () => told.length === 3);
  expect(told.at(-1)).toEqual(["deleteComment", "comment:1"]);
});

it("finds words in the description and the comments, and unfolds those that were folded", async () => {
  const resolved = { ...mine, id: "comment:3", body: "The **neap** tide" };
  await show(
    "find",
    pullOf(9, {
      title: "Know the neap tide",
      entries: [
        { _tag: "Said", comment: { ...mine, body: "Neither a neap nor a spring tide" } },
        {
          _tag: "Discussion",
          id: "discussion",
          path: "tides.ts",
          line: 1,
          side: "new",
          isResolved: true,
          isOutdated: false,
          comments: [resolved],
        },
      ],
    }),
  );
  await app.button("1 resolved thread");
  app.key("f", { ctrlKey: true });
  const field = await app.fill("Find in the overview", "neap tide");
  await app.sees("1/2");
  app.key("Enter", { on: field });
  await app.sees("2/2");
  await app.until("the folded one", () => menuOf(resolved)?.closest("[hidden]") === null);
  expect(app.marked("current")).toEqual(["neap tide"]);

  // It has two files, and its host told one.
  files = [fileOf("tides.ts", "neap tide")];
  await app.press("Code 2");
  await app.until("the search of the changes", () => {
    app.key("f", { ctrlKey: true });
    return allHere("[role=search]").some((one) => labelOf(one) === "Find in the changes");
  });
  await app.fill("Find in the changes", "neap tide");
  await app.sees("1/1+");
});

it("says that there are new commits, and shows them only once the person wants to", async () => {
  // Lines are laid out only by a real page, so this one has none.
  await show("files", pullOf(5));
  await app.press("Code 2");
  await app.until("the changes", () => has("No files are changed"));
  expect(has("Show new commits")).toBe(false);
  pulls.set(5, pullOf(5, { commit: "c0ffee2", files: 3 }));
  await app.press("More");
  await app.until("the menu", () => rows().length > 0);
  await app.press("Refresh");
  await app.until("the news", () => has("Show new commits"));
  app.key("Escape");
  await app.press("Show new commits");
  await app.until("the new ones", () => !has("Show new commits"));
});

it("lets the workflows of a fork run that wait for a person", async () => {
  waiting = [{ id: 5, name: "CI", url: "" }];
  await show("fork", pullOf(6, { author: personOf("bob"), isFromFork: true, merging: "blocked" }));
  await app.until("what waits", () => has("CI waits for you"));
  await app.press("Let it run");
  await app.until("the run", () => told.length > 0);
  expect(told).toEqual([["approveRuns", [5]]]);
});

it("compares the previous visit, one push, or two heads without confusing their files", async () => {
  const ref = pullOf(7).ref;
  const asked: Array<unknown> = [];
  app.server.answerFor("coding", CodingRpcs, {
    pushes: () => [
      { before: "aaaaaaa", after: "c0ffee1", title: "First", at: 1 },
      { before: "c0ffee1", after: "bbbbbbb", title: "Force push", at: 2 },
      { before: "bbbbbbb", after: "c0ffee3", title: "Last", at: 3 },
    ],
    compare: (request) => {
      asked.push(request);
      return { files: [], isCut: true };
    },
  });
  await show("versions", pullOf(7));
  await app.press("Code 2");
  await app.sees("No files are changed");
  await app.press("Overview");
  change(7, { commit: "c0ffee3", files: 3 });
  files = ["a.ts", "b.ts", "c.ts"].map((path) => fileOf(path, "flow"));
  await app.press("More");
  await app.press("Refresh");
  await app.until("the next version", () => buttons().includes("Code 3"));
  app.key("Escape");
  await app.press("Code 3");
  await app.press("Changes from All changes");
  await app.press("Since I last looked");
  await app.sees("There are more files");
  expect(asked.at(-1)).toEqual({ ref, range: { before: "c0ffee1", after: "c0ffee3" } });

  await app.press("Changes from Since I last looked");
  await app.touch("Force push");
  await app.until("the force push", () => asked.length === 2);
  expect(asked.at(-1)).toEqual({ ref, range: { before: "c0ffee1", after: "bbbbbbb" } });

  await app.touch("Changes from");
  await app.press("Compare two pushes");
  await app.touch("Last");
  await app.touch("Force push");
  await app.until("the two heads in push order", () => asked.length === 3);
  expect(asked.at(-1)).toEqual({ ref, range: { before: "bbbbbbb", after: "c0ffee3" } });
  await app.touch("Changes from");
  await app.press("All changes");
  await app.misses("There are more files");
});
