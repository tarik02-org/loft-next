// @module-tag database
import type { ThreadId } from "@loft/domain/Thread";
import { mentionHref } from "@loft/domain/Mention";
import { PluginId } from "@loft/domain/Plugin";
import { Approvers } from "@loft/plugin/server/Approvers";
import type { ToApprove } from "@loft/plugin/server/Approvers";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import { codingPlugin } from "@loft/plugin-coding/server/plugin";
import { stays } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { afterEach, expect, layer } from "@effect/vitest";

import { Plugins } from "../src/plugins/Plugins.ts";
import { Threads } from "../src/threads/Threads.ts";
import { Waiting } from "../src/threads/Waiting.ts";
import { Projects } from "../src/projects/Projects.ts";
import {
  aPull,
  anIssue,
  comment,
  fakeForgePlugin,
  fakeTrackerPlugin,
  issues,
  FORGE_ADDRESS,
  merged,
  pulls,
  resetForge,
  stackOn,
} from "@loft/plugin-coding/testing/fakeForge";
import { hastenedTo } from "./support/hastened.ts";
import { environment, quiet, say, settled, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, resultOf, texts } from "./support/plain.ts";
import { codingApp, checkedOut, shell, working, wakes, lookingAnew, untilSome } from "./support/kits/forgeKit.ts";
import { useAnd, YES } from "./support/kits/memoryKit.ts";
import { itemsOf, linkTo, startedBy } from "./support/threads.ts";
import { ask } from "./support/tools.ts";
import { ofTool, ofTools, zoneSays } from "./support/policies.ts";

// Links are looked at every ten seconds, and for new ones two seconds after an agent worked. Tests wait for both.
const clock = hastenedTo(0.03, "10 seconds", "2 seconds");
afterEach(resetForge);

const linked = Effect.fnUntraced(function* (id: ThreadId) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{ number: number; by: string; hidden: boolean }>`
    SELECT number, by, hidden FROM plugin_coding.links WHERE thread_id = ${id} ORDER BY number
  `;
});

const places: Array<ToApprove["repository"]> = [];
const judge = ServerPlugin.make({
  id: "judge",
  name: "Judge",
  description: "",
  layer: Approvers.add({
    title: "The judge",
    decide: ({ repository }) =>
      Effect.sync(() => {
        places.push(repository);
        return { _tag: "Ask" };
      }),
  }),
});

// The rest of what links promise is in `plugins/coding/test/links.test.ts`, without a server. Here is what needs git, an
// agent that is woken, a person who is asked, and rules.
layer(LoftTest({ plugins: [codingPlugin, fakeForgePlugin, fakeTrackerPlugin, codingApp.plugin, judge], clock }), {
  excludeTestServices: true,
  timeout: "1 minute",
})((it) => {
  it.effect("finds it also where git takes longer to answer than the agent worked", () =>
    Effect.gen(function* () {
      pulls.set(41, aPull(41, { head: "slow" }));
      const { id, cwd } = yield* working();
      yield* checkedOut(cwd, { branch: "slow" });
      const settings = `${cwd}/app/.git`;
      // Git reads its settings to the end, which does not come before somebody has written to the pipe.
      yield* shell(settings, "mkfifo gate && git config include.path gate");
      yield* say(id, call("bash", { cwd: `${cwd}/app`, command: "ls" }));
      const before = yield* linked(id).pipe(stays(({ length }) => length === 0));
      // It opens once git reads, and is a plain file for whoever comes next.
      yield* shell(settings, "exec 3>gate; : >plain; mv plain gate; exec 3>&-");
      const seen = { before, after: yield* untilSome("links", linked(id)) };
      expect(seen).toEqual({ before: [], after: [{ number: 41, by: "branch", hidden: false }] });
    }),
  );

  it.effect("finds the pull request of the branch an agent worked on, and wakes it with what happens there", () =>
    Effect.gen(function* () {
      pulls.set(8, aPull(8, { head: "other" }));
      pulls.set(100, aPull(100, { head: "feature", title: "Feature" }));
      const { id } = yield* working({ branch: "feature" });
      const links = yield* untilSome("links", linked(id));
      const before = yield* (yield* Waiting).of(id);
      yield* ask(id, "pulls__watch", { note: "Fix what fails" });
      const waits = yield* (yield* Waiting).of(id);
      expect([before, waits]).toMatchObject([[], [{ _tag: "OfPlugin", kind: "watch", name: "acme/app#100" }]]);
      expect(Date.now() - (waits[0]?.since ?? 0)).toBeLessThan(60_000);
      yield* ask(id, "pulls__watch", { note: "Fix what fails", passive: true });
      expect(yield* (yield* Waiting).of(id)).toMatchObject([{ kind: "notify" }]);
      const number = 100;
      yield* ask(id, "pulls__comment", { pull: `#${number}`, text: "I am on it" });
      const now = pulls.get(number) ?? aPull(number);
      pulls.set(number, {
        ...now,
        checks: [{ id: "1", name: "test", state: "failure", description: null, url: null, took: null, hasLog: true }],
        entries: [...now.entries, { _tag: "Said", comment: comment("from-bob", "Please hurry") }],
      });
      const told = yield* untilSome("wakes", wakes(id).pipe(lookingAnew(id)));
      const woken = yield* untilSome(
        "messages of what woke it",
        Effect.map(itemsOf(id), (items) => texts(items).filter((text) => text.startsWith("This woke me"))),
      );
      yield* quiet(id, 0);
      const seen = { wakes: told, woken, read: texts(yield* say(id, "?")).at(-1) };
      expect(links).toEqual([{ number: 100, by: "branch", hidden: false }]);
      expect(seen.wakes).toHaveLength(1);
      const [wake] = seen.wakes;
      const news = {
        happened: ["checks failing", "a new comment"],
        failed: [{ check: "1", name: "test" }],
        comments: [{ by: "bob", text: "Please hurry" }],
      };
      expect(wake).toMatchObject({
        kind: "coding/notice",
        data: { name: "acme/app#100", url: `${FORGE_ADDRESS}/acme/app/pull/100`, note: "Fix what fails", news },
      });
      expect(wake?.text.split("\n").slice(0, 2)).toEqual(["acme/app#100 Feature", "checks failing, a new comment"]);
      // The agent was woken by it, and read the same.
      const { read } = seen;
      expect(seen.woken).toEqual(["This woke me: Item of coding/notice"]);
      expect(read).toContain("which strangers may have written");
      expect(JSON.parse(read?.split("\n").find((line) => line.startsWith("{")) ?? "")).toMatchObject({
        kind: "coding/notice",
        notes: ["Fix what fails"],
        data: { about: "acme/app#100", url: `${FORGE_ADDRESS}/acme/app/pull/100`, ...news },
      });
    }),
  );

  it.effect("waits for checks instead of asking the agent to finish when it renews a watch for a new task", () =>
    Effect.gen(function* () {
      pulls.set(12, aPull(12));
      const { id } = yield* working();
      const watch = call("pulls__watch", { pull: "acme/app#12", note: "Check the tests" });
      yield* say(id, call("start_thread", { title: "Tests", task: watch, wait: false }));
      const [started] = yield* startedBy(id);
      const other = yield* Effect.fromNullishOr(started);
      const first = yield* settled(other.id, 0);
      const threads = yield* Threads;
      expect(yield* (yield* Waiting).of(other.id)).toMatchObject([{ kind: "watch", name: "acme/app#12" }]);
      const resting = yield* threads.get(other.id);
      expect(resting).toMatchObject({ state: "idle", unread: true });
      expect(resting.result).toBeUndefined();

      yield* say(id, call("tell_thread", { thread: linkTo(other.id), message: watch }));
      const next = yield* settled(other.id, first.at(-1)?.position ?? 0);
      expect(next.findLast(({ content }) => content._tag === "ToolResult")?.content).toMatchObject({
        name: "finish",
        isError: true,
        text: expect.stringContaining("acme/app#12"),
      });
      expect(next.filter(({ content }) => content._tag === "User" && content.note !== undefined)).toHaveLength(0);

      const notify = call("pulls__watch", { pull: "acme/app#12", note: "After merge", passive: true });
      yield* say(other.id, notify);
      expect((yield* threads.get(other.id)).result).toBe("done");
      expect(yield* (yield* Waiting).of(other.id)).toMatchObject([{ kind: "notify" }]);
      yield* threads.enqueue(other.id, { source: "user", text: "Continue" });
      expect((yield* threads.get(other.id)).result).toBeUndefined();
    }),
  );

  it.effect("reads a pull request that a message speaks of, as far as rules, zones and the plugin allow", () =>
    Effect.gen(function* () {
      pulls.set(9, aPull(9, { title: "Nine" }));
      const {
        id,
        accounts: [own],
      } = yield* working({ branch: "main" });
      const link = mentionHref({ plugin: PluginId.make("coding"), kind: "pull", id: `${own?.id ?? ""}/acme/app/9` });
      const readBy = (reader: ThreadId) =>
        Effect.map(say(reader, call("read_mention", { link })), (items) => resultOf(items));
      const byTool = yield* ask(id, "pulls__read", { pull: "acme/app#9" });
      const read = yield* readBy(id);

      const { id: elsewhere } = yield* zone;
      const stranger = yield* readBy((yield* thread([yield* environment(elsewhere)])).id);

      const { projectId } = yield* (yield* Threads).get(id);
      const { zoneId } = yield* (yield* Projects).get(projectId);
      yield* zoneSays(zoneId, ofTool("pulls/read", "never"));
      const denied = yield* readBy(id);

      const plugins = yield* Plugins;
      yield* plugins.turn(PluginId.make("coding"), false);
      const off = yield* readBy(id);
      yield* plugins.turn(PluginId.make("coding"), true);
      const seen = { byTool, read, stranger, denied, off };
      expect(seen.read).toMatchObject({ isError: false, text: seen.byTool });
      expect(JSON.parse(seen.byTool)).toMatchObject({ title: "Nine" });
      for (const refused of [seen.stranger, seen.denied, seen.off]) {
        expect(refused).toMatchObject({ isError: true });
        expect(refused?.text).not.toContain("Nine");
      }
      expect(seen.denied?.text).toContain("tool.call on pulls/read");
      expect(seen.off?.text).toContain("does not run now");
    }),
  );

  it.effect("says how the pull request of a thread stands to an agent that looks at the thread", () =>
    Effect.gen(function* () {
      pulls.set(61, aPull(61, { head: "tide", title: "Read the tide" }));
      const { id, projectId } = yield* working({ branch: "tide" });
      yield* untilSome(
        "links that were looked at",
        codingApp.services.pipe(
          Effect.flatMap(({ links }) => links.ofThread(id)),
          Effect.map((all) => all.filter(({ glance }) => glance !== null)),
        ),
      );
      const reader = yield* thread([], projectId);
      const link = mentionHref({ kind: "thread", id });
      const read = resultOf(yield* say(reader.id, call("read_mention", { link })));
      expect(read?.text).toMatch(/\nPull request acme\/app#61 "Read the tide": open.* \(.*\)\.\nSaid last: /);
    }),
  );

  it.effect("asks with what else is merged, and merges nothing if that is something else once the person agrees", () =>
    Effect.gen(function* () {
      for (const [number, below] of [
        [51, []],
        [52, [51]],
        [53, [51, 52]],
      ] as const) {
        pulls.set(number, aPull(number, below.length === 0 ? {} : { stack: stackOn(number, below) }));
      }
      const { id } = yield* working({ branch: "main", lines: [] });
      const merge = (meanwhile: Effect.Effect<void> = Effect.void) =>
        useAnd({ id }, "pulls__merge", { pull: "acme/app#53" }, YES, meanwhile);
      // One of them went into the main branch while the person thought.
      const late = yield* merge(
        Effect.sync(() => {
          pulls.set(53, aPull(53, { stack: stackOn(53, [52]) }));
        }),
      );
      const before = [...merged];
      pulls.set(53, aPull(53, { stack: stackOn(53, [51, 52]) }));
      const whole = yield* merge();
      expect(late.text).toContain("something else by now");
      expect(before).toEqual([]);
      expect(whole).toMatchObject({
        request: { ask: { about: "Change 53 (branch-53 → main)", doubt: "Merges acme/app#51 and acme/app#52 too" } },
        text: "Merged",
      });
    }),
  );

  it.effect("tells an approver whether the project has the repository checked out that something is done in", () =>
    Effect.gen(function* () {
      pulls.set(54, aPull(54));
      const { id } = yield* working({ branch: "main", lines: [ofTools("write", "ask")] });
      const no = { _tag: "Declined" } as const;
      places.length = 0;
      yield* useAnd({ id }, "pulls__merge", { pull: "#54" }, no);
      yield* ask(id, "pulls__watch", { pull: "#54", note: "Fix what fails" });
      yield* useAnd({ id }, "pulls__merge", { pull: "#54" }, no);
      yield* useAnd({ id }, "pulls__merge", { pull: "tide/app#54" }, no);
      yield* useAnd({ id }, "pulls__comment", { pull: "tide/app#54", text: "Look" }, no);

      const another = { name: "tide/app", number: 54, isOfProject: false, isOfThread: false, others: ["acme/app"] };
      const own = { name: "acme/app", number: 54, isOfProject: true, isOfThread: false, others: [] };
      expect(places).toEqual([own, { ...own, isOfThread: true }, another, another]);
    }),
  );

  it.effect("asks about a change of an issue as about a write, and lets reading be", () =>
    Effect.gen(function* () {
      issues.set(12, anIssue(12));
      const { id } = yield* working({ kinds: ["tracker"], lines: [ofTools("write", "never")] });
      const read = yield* ask(id, "issues__read", { issue: "ABC-12" });
      for (const [tool, input] of [
        ["issues__move", { issue: "ABC-12", to: "Done" }],
        ["issues__create", { repository: "ABC", title: "x", body: "" }],
        ["issues__assign", { issue: "ABC-12", to: "me" }],
        ["issues__update", { issue: "ABC-12", title: "Other" }],
      ] as const) {
        expect(yield* ask(id, tool, input)).toContain("do not allow this");
      }
      expect(JSON.parse(read)).toMatchObject({ issue: "ABC-12", title: "Task 12" });
      expect([...issues.values()]).toEqual([anIssue(12)]);
    }),
  );
});
