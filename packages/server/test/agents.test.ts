// @module-tag database
import { ask } from "@loft/database/Store";
import { changeOf } from "@loft/domain/SettingsChange";
import type { AgentSettings, AgentUse, SaveAgent } from "@loft/domain/Agent";
import type { AgentId } from "@loft/domain/AgentId";
import { TokenId } from "@loft/domain/Auth";
import { InstanceRef, refOf } from "@loft/domain/Equipment";
import { mentionHref } from "@loft/domain/Mention";
import { ModelId } from "@loft/domain/Model";
import type { LevelId } from "@loft/domain/LevelId";
import { PluginId } from "@loft/domain/Plugin";
import type { Settings } from "@loft/domain/Settings";
import { SkillName } from "@loft/domain/Skill";
import type * as Thread from "@loft/domain/Thread";
import type { ZoneId } from "@loft/domain/Zone";
import { onlyIn } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { AgentStore } from "../src/agents/AgentStore.ts";
import { Equipment } from "../src/equipment/Equipment.ts";
import type { Party } from "../src/history/Mark.ts";
import { Projects } from "../src/projects/Projects.ts";
import { Skills } from "../src/skills/Skills.ts";
import { Ceilings } from "../src/threads/Ceilings.ts";
import { ThreadEvents } from "../src/threads/ThreadEvents.ts";
import { Threads } from "../src/threads/Threads.ts";
import { makeGateway } from "./support/kits/modelKit.ts";
import { askedFor, environment, quiet, say, settled, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, linesIn, make as makeFile, reportsIn, resultOf, untilMade } from "./support/plain.ts";
import { ofOwn, projectSays } from "./support/policies.ts";
import { childrenOf, lastPosition, linkTo, projectIn, startedBy } from "./support/threads.ts";

// What an agent that a person has set up does for a thread, and above all that nobody gets more by one.

const REFUSED = "does not allow this";
const BOTH: ReadonlyArray<AgentUse> = ["thread", "subagent"];

let made = 0;
const agent = Effect.fnUntraced(function* (
  zoneId: ZoneId,
  settings: AgentSettings,
  more: Partial<Omit<SaveAgent, "settings">> = {},
) {
  const saved = { name: `Agent ${(made += 1)}`, uses: BOTH, zones: onlyIn(zoneId), ...more, settings };
  const id = yield* ask((yield* AgentStore).add(saved));
  return { id, ...saved };
});
type Made = Effect.Success<ReturnType<typeof agent>>;

/** As the person changes one. */
const change = Effect.fnUntraced(function* ({ id, settings: before }: Made, settings: AgentSettings) {
  yield* ask((yield* AgentStore).configure(id, changeOf(before, settings)));
  yield* (yield* Threads).holdLevels({ _tag: "Agent", id });
});
const remove = (id: AgentId) => Effect.flatMap(AgentStore, (store) => ask(store.remove(id)));

/** A project in a zone of its own, and threads there. */
const place = Effect.fnUntraced(function* (settings: Settings = {}) {
  const { id: zoneId } = yield* zone;
  const project = yield* projectIn(zoneId, { settings });
  yield* projectSays(project.id, ofOwn("projects", "allow"));
  const thread = Effect.fnUntraced(function* (agentId?: AgentId, level?: LevelId) {
    const started = yield* (yield* Threads).start("user", {
      place: { projectId: project.id },
      model: ModelId.make("demo/echo"),
      effort: null,
      ...(agentId === undefined ? {} : { agentId }),
      ...(level === undefined ? {} : { level }),
      message: { text: "hello", attachmentIds: [] },
    });
    yield* say(started.id, "Begin");
    return started;
  });
  return { zoneId, project, thread };
});
const levelsOf = (threadId: Thread.ThreadId) =>
  Effect.flatMap(Ceilings, ({ levels }) => Effect.map(levels({ threadId }), (all) => all.map(({ id }) => id)));
const calls = Effect.fnUntraced(function* (id: Thread.ThreadId, name: string, input: Record<string, unknown>) {
  const { isError, text = "" } = resultOf(yield* say(id, call(name, input))) ?? {};
  return { isError, text };
});
const STARTS = { title: "More", task: "hello", wait: false };
const meta = (id: Thread.ThreadId) => Effect.flatMap(Threads, (threads) => threads.meta(id));
/** What another server finds in the row that knows nothing of agents. */
const decodeLevels = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ level: Schema.NullOr(Schema.String) })));
const levelInRow = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT level FROM threads WHERE id = ${id}::uuid`.pipe(Effect.flatMap(decodeLevels));
  return rows[0]?.level;
});
const delegated = Effect.fnUntraced(function* (from: Thread.ThreadId, input: Record<string, unknown> = {}) {
  const before = new Set((yield* childrenOf(from)).map(({ id }) => id));
  const answer = yield* calls(from, "delegate", { title: "Part", task: "hello", ...input });
  yield* quiet(from, 0);
  const child = (yield* childrenOf(from)).find(({ id }) => !before.has(id));
  return { ...answer, child };
});
const child = (from: Thread.ThreadId, input?: Record<string, unknown>) =>
  Effect.flatMap(delegated(from, input), (found) => Effect.fromNullishOr(found.child));
const skill = Effect.gen(function* () {
  const name = SkillName.make(`skill-${(made += 1)}`);
  yield* (yield* Skills).write({ name, description: "Use for weeds.", instructions: "Pull them." });
  return `skill/${name}`;
});
const standing = Effect.fnUntraced(function* (ref: string, { id, projectId }: Pick<Thread.Thread, "id" | "projectId">) {
  const all = yield* (yield* Equipment).of(projectId, id);
  return all.find(({ instance }) => instance.ref === ref)?.standing;
});

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })("an agent", (it) => {
  it.effect("holds a thread to its level, whatever the thread and its project say", () =>
    Effect.gen(function* () {
      const { zoneId, project, thread } = yield* place({ level: "full" });
      const reader = yield* agent(zoneId, { level: "read" });
      const { id } = yield* thread(reader.id, "full");

      expect(yield* levelsOf(id)).toEqual(["full", "read"]);
      expect((yield* calls(id, "start_thread", STARTS)).text).toContain(REFUSED);

      const threads = yield* Threads;
      yield* threads.update(id, { level: "full" });
      expect((yield* calls(id, "start_thread", STARTS)).text).toContain(REFUSED);

      yield* threads.update(id, { agentId: null });
      expect((yield* calls(id, "start_thread", STARTS)).isError).toBe(false);
      expect(yield* startedBy(id)).toMatchObject([{ projectId: project.id }]);
    }),
  );

  it.effect("gives no more than there is without it", () =>
    Effect.gen(function* () {
      const { zoneId, thread } = yield* place({ level: "read" });
      const all = yield* agent(zoneId, { level: "full" });
      const { id } = yield* thread(all.id);

      expect(yield* levelsOf(id)).toEqual(["read", "full"]);
      expect((yield* calls(id, "start_thread", STARTS)).text).toContain(REFUSED);
    }),
  );

  it.effect("holds its subagents by every agent above them, whichever they are given to", () =>
    Effect.gen(function* () {
      const { zoneId, thread } = yield* place({ level: "full" });
      const [reader, all] = [yield* agent(zoneId, { level: "read" }), yield* agent(zoneId, { level: "full" })];
      const { id } = yield* thread(reader.id);

      const given = yield* child(id, { agent: all.name });
      const plain = yield* child(id);

      expect(given.agent).toMatchObject({ id: all.id, name: all.name });
      expect(plain.agent).toBeUndefined();
      for (const one of [given, plain]) {
        expect(yield* levelsOf(one.id)).toContain("read");
        expect((yield* calls(one.id, "write", { path: "/workspace/note", content: "x" })).isError).toBe(true);
      }
    }),
  );

  it.effect("counts as it is now, at once, for its threads and their subagents", () =>
    Effect.gen(function* () {
      const { zoneId, thread } = yield* place({ level: "full" });
      const worker = yield* agent(zoneId, {});
      const { id } = yield* thread(worker.id);
      const part = yield* child(id);
      expect([yield* levelsOf(id), yield* levelsOf(part.id)]).toEqual([["full"], ["full"]]);

      yield* change(worker, { level: "read" });
      expect([yield* levelsOf(id), yield* levelsOf(part.id)]).toEqual([
        ["full", "read"],
        ["full", "read"],
      ]);
      expect((yield* calls(id, "start_thread", STARTS)).text).toContain(REFUSED);
    }),
  );

  it.effect("goes on for its threads and their forks once it is removed, and nobody can choose it", () =>
    Effect.gen(function* () {
      const { zoneId, thread } = yield* place({ level: "full" });
      const reader = yield* agent(zoneId, { level: "read" });
      const [mine, asker] = [yield* thread(reader.id), yield* thread()];
      const part = yield* child(asker.id, { agent: reader.name });
      yield* remove(reader.id);

      const threads = yield* Threads;
      const forks = [yield* threads.fork(mine.id), yield* threads.fork(part.id)];
      for (const { id } of [mine, part, ...forks]) {
        expect(yield* levelsOf(id)).toContain("read");
        expect(yield* levelInRow(id)).toBe("read");
        expect((yield* meta(id)).agent).toMatchObject({ name: reader.name, isRemoved: true });
      }

      expect(yield* Effect.flip(thread(reader.id))).toMatchObject({ _tag: "Rejected" });
      expect(yield* Effect.flip(threads.update(asker.id, { agentId: reader.id }))).toMatchObject({ _tag: "Rejected" });
      expect(yield* delegated(asker.id, { agent: reader.name })).toMatchObject({ isError: true, child: undefined });
      // One of the same name is another one.
      const next = yield* agent(zoneId, {}, { name: reader.name });
      expect((yield* child(asker.id, { agent: reader.name })).agent?.id).toBe(next.id);
      expect(yield* levelsOf(mine.id)).toEqual(["full", "read"]);
    }),
  );

  it.effect("holds the fork of a subagent by what held that", () =>
    Effect.gen(function* () {
      const { zoneId, thread } = yield* place({ level: "full" });
      const reader = yield* agent(zoneId, { level: "read" });
      const part = yield* child((yield* thread(reader.id)).id);

      const fork = yield* (yield* Threads).fork(part.id);
      expect(yield* levelsOf(fork.id)).toEqual(["read"]);
    }),
  );

  it.effect("holds a thread whose project went where the agent can't be chosen", () =>
    Effect.gen(function* () {
      const { project, zoneId, thread } = yield* place({ level: "full" });
      const reader = yield* agent(zoneId, { level: "read" });
      const { id } = yield* thread(reader.id);
      const { id: other } = yield* zone;
      yield* (yield* Projects).enter(project.id, other);

      expect(yield* levelsOf(id)).toContain("read");
      expect((yield* calls(id, "start_thread", STARTS)).text).toContain(REFUSED);
      expect(yield* Effect.flip(thread(reader.id))).toMatchObject({ _tag: "Rejected" });
      const asker = yield* thread();
      expect((yield* delegated(asker.id, { agent: reader.name })).isError).toBe(true);
    }),
  );

  it.effect("is found only where it is, and only for what it is for", () =>
    Effect.gen(function* () {
      const { zoneId, thread } = yield* place();
      const { id: other } = yield* zone;
      const [far, own] = [yield* agent(other, {}), yield* agent(zoneId, {}, { uses: ["thread"] })];
      const near = yield* agent(zoneId, {}, { uses: ["subagent"], description: "Finds things." });
      const { id } = yield* thread(own.id);

      for (const { name } of [far, own]) {
        const { isError, text } = yield* delegated(id, { agent: name });
        expect(isError).toBe(true);
        expect(text).toContain(near.name);
        expect(text).not.toContain(`: ${name}`);
      }
      const options = yield* calls(id, "start_options", {});
      expect(options.text).toContain(`- ${near.name}: Finds things.`);
      expect(options.text).not.toContain(own.name);
      const reader = yield* agent(zoneId, { level: "read" });
      const held = yield* thread(reader.id, "full");
      expect((yield* calls(held.id, "start_options", {})).text).toMatch(/^This thread: .*, level Read only$/m);
      expect(yield* Effect.flip(thread(near.id))).toMatchObject({ _tag: "Rejected" });
    }),
  );

  it.effect("can't be given to a thread, or taken from it, by an agent", () =>
    Effect.gen(function* () {
      const { zoneId, thread } = yield* place({ level: "full" });
      const [reader, all] = [yield* agent(zoneId, { level: "read" }), yield* agent(zoneId, {})];
      const { id } = yield* thread(reader.id);
      const asker = yield* thread();

      const told = yield* calls(asker.id, "tell_thread", { thread: linkTo(id), message: "hello", agent: all.name });
      expect(told.isError).toBe(true);
      expect((yield* meta(id)).agent?.id).toBe(reader.id);
      const part = yield* child(id);
      expect(yield* Effect.flip((yield* Threads).update(part.id, { agentId: all.id }))).toMatchObject({
        _tag: "Rejected",
      });
    }),
  );

  it.effect("holds what its thread begins, and has the person asked before that writes to one that may do more", () =>
    Effect.gen(function* () {
      const { zoneId, thread } = yield* place({ level: "full" });
      const careful = yield* agent(zoneId, { level: "work" });
      const [from, to] = [yield* thread(careful.id), yield* thread()];
      expect((yield* calls(from.id, "start_thread", STARTS)).isError).toBe(false);
      const begun = yield* Effect.fromNullishOr((yield* startedBy(from.id))[0]);
      yield* settled(begun.id, 0);
      expect(yield* levelsOf(begun.id)).toEqual(["full", "work"]);

      const told = call("tell_thread", { thread: linkTo(to.id), message: "hello", wait: false });
      expect((yield* askedFor(from.id, told)).ask).toMatchObject({ action: { kind: "thread.escalate" } });
    }),
  );

  it.effect("holds a thread that somebody else writes to, whatever these may do", () =>
    Effect.gen(function* () {
      const { project, zoneId, thread } = yield* place({ level: "full" });
      const reader = yield* agent(zoneId, { level: "read" });
      const { id } = yield* thread(reader.id);
      const anna = { service: "quay", place: "harbour", id: "7", name: "Anna Kovalenko" };
      const party: Party = {
        id: TokenId.make("person:anna"),
        name: "Anna Kovalenko (harbour)",
        person: {
          who: anna,
          limits: [{ level: "full", reach: { _tag: "Projects", projectIds: [project.id] } }],
          limitsAt: { page: PluginId.make("quay"), row: "quay:harbour" },
        },
      };
      const before = yield* lastPosition(id);
      const text = call("start_thread", STARTS);
      yield* (yield* Threads).enqueue(id, { source: "automation", text, writer: anna, ceiling: [party] });
      yield* (yield* AgentRunner).wake(id);
      yield* (yield* ThreadEvents).publish({ _tag: "Wakes" });

      const items = yield* settled(id, before);
      expect(resultOf(items)?.text).toContain(REFUSED);
      expect(yield* startedBy(id)).toEqual([]);
    }),
  );

  it.effect("does not let what waits for its turn begin once it is gone, and holds the rest as it is then", () =>
    Effect.gen(function* () {
      const { zoneId, thread, project } = yield* place({ level: "full", startedAtOnce: 1 });
      const env = yield* environment(zoneId);
      yield* (yield* Equipment).bring(project.id, refOf("env", env.name), "person");
      const [worker, gone] = [yield* agent(zoneId, {}), yield* agent(zoneId, {})];
      const asker = yield* thread();
      const starts = (title: string, name: string, task: string) =>
        calls(asker.id, "start_thread", { title, task, agent: name });
      yield* starts("one", worker.name, `$ echo one >> ${env.cwd}/log; ${untilMade(`${env.cwd}/go`)}`);
      yield* linesIn(`${env.cwd}/log`, 1);
      yield* starts("two", worker.name, "hello");
      yield* starts("three", gone.name, "hello");

      yield* change(worker, { level: "read" });
      yield* remove(gone.id);
      yield* makeFile(`${env.cwd}/go`);
      const reports = reportsIn(yield* quiet(asker.id, 3));
      const stateOf = (title: string) => reports.find((one) => one.title === title)?.state;
      expect([stateOf("two"), stateOf("three")]).toEqual(["done", "failed"]);
      const two = (yield* startedBy(asker.id)).find(({ title }) => title === "two");
      expect(yield* levelsOf((yield* Effect.fromNullishOr(two)).id)).toEqual(["full", "read"]);
    }),
  );

  it.effect("is obeyed by a server that knows no agents, which neither loses nor widens a level", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { zoneId, thread } = yield* place();
      const reader = yield* agent(zoneId, { level: "ask" });
      const { id } = yield* thread(reader.id, "full");
      const part = yield* child(id);
      expect([yield* levelInRow(id), yield* levelInRow(part.id)]).toEqual(["ask", "ask"]);
      expect((yield* meta(id)).level).toBe("full");

      yield* change(reader, { level: "read" });
      expect([yield* levelInRow(id), yield* levelInRow(part.id)]).toEqual(["read", "read"]);

      // Such a server lets the person choose one, which is the thread's own from then on.
      yield* sql`UPDATE threads SET level = 'work' WHERE id = ${id}::uuid`;
      expect((yield* meta(id)).level).toBe("work");
      expect(yield* levelsOf(id)).toEqual(["work", "read"]);
      yield* (yield* Threads).holdLevels({ _tag: "All" });
      expect([yield* levelInRow(id), (yield* meta(id)).level]).toEqual(["read", "work"]);

      yield* (yield* Threads).update(id, { agentId: null });
      expect([yield* levelInRow(id), (yield* meta(id)).level]).toEqual(["work", "work"]);
      expect(yield* levelInRow(part.id)).toBe("full");
    }),
  );

  it.effect("has On in full what its project has On or lets anybody add, and nothing that is Off or asked about", () =>
    Effect.gen(function* () {
      const [free, asked, off, here] = [yield* skill, yield* skill, yield* skill, yield* skill];
      const { zoneId, project, thread } = yield* place({ equipment: { [off]: "off", [here]: "on" } });
      yield* projectSays(
        project.id,
        { thing: { _tag: "Equipment", ref: InstanceRef.make(asked) }, word: "ask" },
        ofOwn("projects", "allow"),
      );
      const keen = yield* agent(zoneId, { equipment: { [free]: "on", [asked]: "on", [off]: "on", [here]: "off" } });
      const asker = yield* thread();

      const part = yield* child(asker.id, { agent: keen.name });
      yield* calls(asker.id, "start_thread", { ...STARTS, agent: keen.name });
      const beside = yield* Effect.fromNullishOr((yield* startedBy(asker.id))[0]);

      for (const one of [part, beside]) {
        const seen = yield* Effect.forEach([free, asked, off, here], (ref) => standing(ref, one));
        expect(seen).toEqual(["here", "demand", "off", "off"]);
      }
      // What counts is the place that it is to work in.
      const strict = yield* projectIn(zoneId, { parentId: project.id });
      yield* projectSays(strict.id, { thing: { _tag: "Equipment", ref: InstanceRef.make(free) }, word: "ask" });
      const link = mentionHref({ kind: "project", id: strict.id });
      yield* calls(asker.id, "start_thread", { ...STARTS, agent: keen.name, project: link });
      const there = (yield* startedBy(asker.id)).find(({ projectId }) => projectId === strict.id);
      expect(yield* standing(free, yield* Effect.fromNullishOr(there))).toBe("demand");

      // What is asked about is settled where the person chooses it. What is Off there stays so.
      const mine = yield* thread(keen.id);
      expect(yield* Effect.forEach([free, asked, off, here], (ref) => standing(ref, mine))).toEqual([
        "here",
        "here",
        "off",
        "off",
      ]);
    }),
  );

  it.effect("has nothing On in a project whose level lets nobody add it", () =>
    Effect.gen(function* () {
      const free = yield* skill;
      const { zoneId, project, thread } = yield* place();
      const keen = yield* agent(zoneId, { equipment: { [free]: "on" } });
      const { id } = yield* thread(undefined, "full");
      const strict = yield* projectIn(zoneId, { parentId: project.id, settings: { level: "read" } });

      const link = mentionHref({ kind: "project", id: strict.id });
      expect(yield* calls(id, "start_thread", { ...STARTS, agent: keen.name, project: link })).toMatchObject({
        isError: false,
      });

      const [there] = yield* startedBy(id);
      expect(yield* standing(free, yield* Effect.fromNullishOr(there))).toBe("demand");
    }),
  );

  it.effect("has an environment Off for those it gives work to, also where the project has it Off and attached", () =>
    Effect.gen(function* () {
      const { zoneId, project, thread } = yield* place();
      const env = yield* environment(zoneId);
      const ref = refOf("env", env.name);
      yield* (yield* Equipment).bring(project.id, ref, "person");
      yield* (yield* Projects).configure(project.id, { equipment: { [ref]: "off" } });
      const parent = yield* agent(zoneId, { equipment: { [ref]: "off" } });
      const other = yield* agent(zoneId, {});
      const { id } = yield* thread(parent.id);

      for (const one of [yield* child(id), yield* child(id, { agent: other.name })]) {
        const { environments } = yield* (yield* Projects).equipped(project.id, one.id);
        expect(environments).toEqual([]);
      }
    }),
  );

  it.effect("gives its subagents what it has, and nothing that it has Off", () =>
    Effect.gen(function* () {
      const [mine, off] = [yield* skill, yield* skill];
      const { zoneId, thread } = yield* place();
      const parent = yield* agent(zoneId, { equipment: { [mine]: "on", [off]: "off" } });
      const keen = yield* agent(zoneId, { equipment: { [mine]: "on", [off]: "on" } });
      const { id } = yield* thread(parent.id);

      const [given, plain] = [yield* child(id, { agent: keen.name }), yield* child(id)];
      for (const one of [given, plain]) {
        expect([yield* standing(mine, one), yield* standing(off, one)]).toEqual(["here", "off"]);
      }
      const taken = yield* calls(given.id, "equip", { what: off, why: "To see" });
      expect(taken.isError).toBe(true);
    }),
  );

  it.effect("works by its own model, before the one for subagents and after the one that the call says", () =>
    Effect.gen(function* () {
      const { zoneId, thread } = yield* place({
        subagentModel: ModelId.make("demo/echo"),
        providers: { off: false },
      });
      const quick = yield* agent(zoneId, { model: ModelId.make("demo/small") });
      const stale = yield* agent(zoneId, { model: ModelId.make("off/one") });
      const { id } = yield* thread();

      const own = yield* child(id, { agent: quick.name });
      expect([own.model, own.agent?.name]).toEqual(["demo/small", quick.name]);
      expect(yield* child(id, { agent: quick.name, model: "demo/echo" })).toMatchObject({ model: "demo/echo" });
      const instead = yield* child(id, { agent: stale.name });
      expect([instead.model, instead.agent?.name]).toEqual(["demo/echo", stale.name]);
      expect(yield* child(id)).toMatchObject({ model: "demo/echo" });
    }),
  );

  it.effect("is no harness, and says so where one is given for it", () =>
    Effect.gen(function* () {
      const { zoneId, thread } = yield* place();
      yield* agent(zoneId, {}, { name: "Pilot" });
      const { id } = yield* thread();
      const { isError, text } = yield* delegated(id, { agent: "pi" });
      expect(isError).toBe(true);
      expect(text).toContain("Say it as `harness`");
    }),
  );

  it.effect("has a whole project that another agent starts for it", () =>
    Effect.gen(function* () {
      const { zoneId, thread } = yield* place();
      const reader = yield* agent(zoneId, { level: "read" });
      const { id } = yield* thread();
      const started = yield* calls(id, "start_project", {
        name: "Chart",
        task: "hello",
        agent: reader.name,
        wait: false,
      });
      expect(started).toMatchObject({ isError: false });
      const [inside] = yield* startedBy(id);
      expect(inside?.agent?.name).toBe(reader.name);
      expect(yield* levelsOf((yield* Effect.fromNullishOr(inside)).id)).toContain("read");
    }),
  );

  it.effect("tells only its own threads how to work", () =>
    Effect.gen(function* () {
      const { zoneId, project } = yield* place();
      const { model, lastPrompt } = yield* makeGateway;
      const careful = yield* agent(zoneId, { instructions: "Answer in rhymes." }, { description: "For poems." });
      const threads = yield* Threads;
      const begin = Effect.fnUntraced(function* (agentId?: AgentId) {
        const { id } = yield* threads.start("user", {
          place: { projectId: project.id },
          model,
          effort: null,
          ...(agentId === undefined ? {} : { agentId }),
          message: { text: "hello", attachmentIds: [] },
        });
        yield* say(id, "Begin");
        return yield* lastPrompt;
      });

      expect(yield* begin(careful.id)).toContain("Answer in rhymes.");
      const plain = yield* begin();
      expect(plain).not.toContain("Answer in rhymes.");
      expect(plain).toContain(`${careful.name}: For poems.`);

      for (let more = 0; more < 12; more += 1) {
        yield* agent(zoneId, {}, { description: "For poems." });
      }
      const crowded = yield* begin();
      expect(crowded).not.toContain("For poems.");
      expect(crowded).toContain("There are 13: `start_options` lists them.");
    }),
  );
});
