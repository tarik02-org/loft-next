// @module-tag database
import { TokenId } from "@loft/domain/Auth";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import { AccessLimits } from "../src/auth/AccessLimits.ts";
import { makeSshVisits } from "../src/ssh/SshVisitsLive.ts";
import { BroughtProgram } from "../src/environments/BroughtProgram.ts";
import { EnvironmentTerminals } from "../src/environments/EnvironmentTerminals.ts";
import { MachineRecords } from "../src/environments/MachineRecords.ts";
import { TerminalStoreLive } from "../src/terminals/TerminalStoreLive.ts";
import { makePluginEnvironments } from "../src/plugins/environments.ts";
import { CallId } from "@loft/domain/CallId";
import { OWN_STORE } from "@loft/domain/Credential";
import type { Environment } from "@loft/domain/Environment";
import { stays, waitUntil } from "@loft/domain/testing/waiting";
import { onlyIn } from "@loft/domain/Zones";
import { expect, layer } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { ModelId } from "@loft/domain/Model";
import { Requests } from "../src/access/Requests.ts";
import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Catalog } from "../src/catalog/Catalog.ts";
import { EnvironmentConnections } from "../src/environments/EnvironmentConnections.ts";
import { makeKeychain } from "../src/keychain/keychain.ts";
import { Machines } from "../src/machines/Machines.ts";
import { MachineTemplates } from "../src/machines/MachineTemplates.ts";
import { Projects } from "../src/projects/Projects.ts";
import { Threads } from "../src/threads/Threads.ts";
import { Terminals } from "../src/terminals/Terminals.ts";
import {
  endMachines,
  arrived,
  awake,
  bringProvider,
  folders,
  later,
  laterArrived,
  machine,
  made,
  template,
} from "./support/kits/machinery.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import type { Folders } from "./support/kits/machinery.ts";
import { askedFor, removeProject, say, settled, thread, unasked, zone } from "./support/loft/acting.ts";
import { call, resultOf } from "./support/plain.ts";
import { FREE_CREDENTIALS, ofOwn, ofTools, projectSays, zoneSays } from "./support/policies.ts";

endMachines();

const change = (input: object) => call("change_environment", { ...input, reason: "The build runs out of memory" });

const folderOf = Effect.fnUntraced(function* (of: Folders, { id }: Pick<Environment, "id">) {
  return (yield* made(of)).find(({ label }) => label === id)?.folder ?? "";
});

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })("an agent in a machine", (it) => {
  /** A thread with a machine that is awake. */
  const workplace = Effect.fnUntraced(function* (of: Folders, said: Parameters<typeof template>[2] = {}) {
    const { id: zoneId } = yield* zone;
    const { id: templateId } = yield* template(of, [zoneId], said);
    const created = yield* thread([], null, zoneId);
    const box = yield* (yield* Machines).create({ templateId, projectId: created.projectId });
    yield* arrived(box.id, "hot");
    const output = (command: string, credentials = {}) =>
      Effect.map(say(created.id, call("bash", { command, credentials })), resultOf);
    return { thread: created, box, zoneId, output };
  });

  const serve = Effect.fnUntraced(function* (isSilent: boolean) {
    const of = yield* folders();
    yield* bringProvider(of);
    const { thread: here, box, zoneId } = yield* workplace(of);
    yield* zoneSays(zoneId, ofTools("dangerous", "allow"));
    yield* say(here.id, call("bash", { command: "echo serving; sleep 300", background: true, silent: isSilent }));
    const terminals = yield* Terminals;
    const running = terminals.runningIn(box.id);
    const [server] = yield* running.pipe(waitUntil("the server to start", (all) => all.length === 1));
    const { terminalId } = yield* Effect.fromNullishOr(server);
    yield* terminals.text(terminalId).pipe(waitUntil("the server to print", (text) => text.includes("serving")));
    const runner = yield* AgentRunner;
    yield* Effect.addFinalizer(() => runner.stop(here.id));
    return { here, box, running };
  });

  it.effect("stops a background command before sleeping on thread settlement", () =>
    Effect.gen(function* () {
      const { here, box, running } = yield* serve(false);
      yield* later("16 minutes");
      expect(yield* machine(box.id)).toMatchObject({ wanted: "hot" });
      const threads = yield* Threads;
      yield* threads.update(here.id, { settled: true });
      yield* running.pipe(waitUntil("the background command to stop", (all) => all.length === 0));
      expect(yield* arrived(box.id, "cold")).toMatchObject({ state: "cold" });
      expect((yield* threads.get(here.id)).closedAt).not.toBeNull();
    }),
  );

  it.effect("counts traffic on ports used by Aperture and portals", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      yield* bringProvider(of, (provider) => ({
        ...provider,
        connect: () => Effect.succeed({ input: Sink.drain, output: Stream.succeed(new Uint8Array([1])) }),
      }));
      const { box } = yield* workplace(of);
      const read = (yield* MachineRecords).get(box.id);
      const before = yield* read;
      const port = yield* (yield* makePluginEnvironments().pipe(Effect.provide(TerminalStoreLive))).connect(box, 3000);
      yield* Stream.runDrain(port.output);
      expect((yield* read)?.lastActiveAt).toBeGreaterThan(before?.lastActiveAt ?? 0);
    }),
  );

  it.effect("keeps a silent server awake during a turn only up to the command limit", () =>
    Effect.gen(function* () {
      const { here, box } = yield* serve(true);
      yield* askedFor(here.id, call("ask_person", { questions: [{ name: "Color", question: "Which color?" }] }));
      yield* later("16 minutes");
      expect(yield* machine(box.id)).toMatchObject({ wanted: "hot" });
      expect(yield* laterArrived("5 hours", box.id, "cold")).toMatchObject({ state: "cold" });
    }),
  );

  it.effect.each([
    { what: "one that counts as work, once its hours are over", isSilent: false, after: "5 hours" },
    { what: "a silent one", isSilent: true, after: "16 minutes" },
  ] as const)("has a server go on for who opens its page after it slept by itself: $what", ({ isSilent, after }) =>
    Effect.gen(function* () {
      const { box, running } = yield* serve(isSilent);
      expect(yield* laterArrived(after, box.id, "cold")).toMatchObject({ state: "cold" });
      expect(yield* (yield* Machines).wake(box)).toEqual({ _tag: "Awake" });
      // By what its daemon says, and not only our row.
      expect((yield* (yield* EnvironmentTerminals).running(box)).size).toBe(1);
      expect(yield* running).toHaveLength(1);
    }),
  );

  it.effect("sleeps an idle silent server, resumes it on use and stops it on project settlement", () =>
    Effect.gen(function* () {
      const { here, box, running } = yield* serve(true);
      expect(yield* laterArrived("16 minutes", box.id, "cold")).toMatchObject({ state: "cold" });
      yield* Effect.scoped((yield* Machines).use(box));
      expect(yield* running).toHaveLength(1);
      yield* laterArrived("16 minutes", box.id, "cold");
      yield* (yield* Projects).update(here.projectId, { settled: true });
      yield* running.pipe(waitUntil("the silent server to stop", (all) => all.length === 0));
      yield* (yield* Machines).use(box);
      yield* (yield* EnvironmentTerminals)
        .running(box)
        .pipe(waitUntil("the suspended server to stop", (all) => all.size === 0));
    }),
  );

  it.effect("archives a sandbox on settling a project without threads if its provider keeps nothing", () =>
    Effect.gen(function* () {
      const of = yield* folders({ suspend: false, keepsDisk: false });
      yield* bringProvider(of);
      const { projectId, box } = yield* awake(of);
      yield* (yield* Projects).update(projectId, { settled: true });
      expect(yield* arrived(box.id, "archived")).toMatchObject({ state: "archived" });
    }),
  );

  it.effect("sleeps a sandbox attached to the settled thread and wakes it on use after reopening", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      yield* bringProvider(of);
      const { id: zoneId } = yield* zone;
      const { id: templateId } = yield* template(of, [zoneId]);
      const { id, projectId } = yield* thread([], null, zoneId);
      const machines = yield* Machines;
      const box = yield* machines.create({ templateId, projectId, threadId: id });
      yield* arrived(box.id, "hot");
      const threads = yield* Threads;
      yield* threads.update(id, { settled: true });
      expect(yield* arrived(box.id, "cold")).toMatchObject({ state: "cold" });
      yield* threads.update(id, { settled: false });
      yield* machines.use(box);
      expect(yield* machine(box.id)).toMatchObject({ state: "hot", wanted: "hot" });
    }),
  );

  it.effect("leaves a project sandbox awake until the last thread settles", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      yield* bringProvider(of);
      const { thread: first, box } = yield* workplace(of);
      const threads = yield* Threads;
      const other = yield* threads.start("user", {
        place: { projectId: first.projectId },
        model: ModelId.make("demo/echo"),
        effort: null,
        message: { text: "test", attachmentIds: [] },
      });
      yield* (yield* AgentRunner).wake(other.id);
      yield* settled(other.id, 0);
      yield* threads.update(first.id, { settled: true });
      expect(yield* machine(box.id).pipe(stays((one) => one?.wanted === "hot"))).toMatchObject({ wanted: "hot" });
      yield* threads.update(other.id, { settled: true });
      expect(yield* arrived(box.id, "cold")).toMatchObject({ state: "cold" });
    }),
  );

  it.effect("sleeps only the unheld sandboxes of a settled project that no other project needs", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      yield* bringProvider(of);
      const { thread: first, box, zoneId } = yield* workplace(of);
      const { projectId } = first;
      const machines = yield* Machines;
      const { id: templateId } = yield* template(of, [zoneId]);
      const make = Effect.tap(machines.create({ templateId, projectId }), ({ id }) => arrived(id, "hot"));
      const shared = yield* make;
      yield* machines.update(shared.id, { kept: true });
      const other = yield* thread([shared]);
      const held = yield* make;
      yield* machines.update(held.id, { heldUntil: (yield* Clock.currentTimeMillis) + 60_000 });
      yield* machines.use(box);
      const ssh = yield* make;
      const visits = yield* makeSshVisits().pipe(
        Effect.provideService(AccessLimits, { of: () => Effect.succeed([null]) }),
        Effect.provideService(BroughtProgram, { in: () => Effect.never }),
      );
      const who = {
        _tag: "Token",
        id: TokenId.make("one"),
        name: "ssh",
        isLimited: false,
        isOff: false,
        resource: null,
        until: null,
      } as const;
      yield* visits
        .visit(who, ssh.name, { came: Stream.never, send: () => Effect.void, say: () => Effect.void })
        .pipe(Effect.scoped, Effect.forkScoped);
      yield* visits.list.pipe(waitUntil("ssh to begin", (all) => all.length === 1));
      const free = yield* make;
      const projects = yield* Projects;
      yield* projects.update(projectId, { settled: true });
      expect(yield* arrived(free.id, "cold")).toMatchObject({ state: "cold" });
      for (const { id } of [shared, held, box, ssh]) {
        expect(yield* machine(id)).toMatchObject({ wanted: "hot" });
      }
      yield* projects.update(other.projectId, { settled: true });
      expect(yield* arrived(shared.id, "cold")).toMatchObject({ state: "cold" });
    }),
  );

  it.effect("hears once that a folder of its project is not one that is kept, and hears nothing of others", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      yield* bringProvider(of);
      const { thread: here, box, output } = yield* workplace(of, { folders: ["~/work", "~/linked"] });
      yield* output("mkdir -p ~/work/site ~/data/site ~/data/tides; rmdir ~/linked; ln -s ~/data/tides ~/linked");
      const says = Effect.fnUntraced(function* (name: string, input: Record<string, unknown>) {
        return resultOf(yield* say(here.id, call(name, input)))?.text ?? "";
      });
      const hint = `It is not kept once ${box.name} is archived: only what is in \`~/work\` and \`~/linked\` is.`;
      expect(yield* says("folder", { do: "add", path: "~/work/site" })).not.toContain("archived");
      expect(yield* says("folder", { do: "add", path: "~/data/tides" })).not.toContain("archived");
      expect(yield* says("folder", { do: "add", path: "~/data/site" })).toContain(hint);
      expect(yield* says("folder", { do: "main", path: "~/data/site" })).not.toContain("archived");
      yield* output("mkdir ~/data/piers");
      expect(yield* says("equip", { what: `env/${box.name}`, folder: "~/data/piers", why: "To work there" })).toContain(
        hint,
      );
      // Only such a one can be handed over.
      yield* (yield* Machines).update(box.id, { kept: true });
      yield* projectSays(here.projectId, ofOwn("projects", "allow"));
      const begin = (path: string) =>
        says("codemode", {
          code: `return await tools.start_project(${JSON.stringify({ name: "Tides", task: "hello", folders: [{ at: box.name, path }], wait: false })});`,
        });
      expect(yield* begin("~/data/site")).toContain(`\`~/data/site\` is not kept once ${box.name} is archived`);
      expect(yield* begin("~/work/site")).not.toContain("archived");
    }),
  );

  it.effect("works there as anywhere, and wakes it for a command but not for a look", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      yield* bringProvider(of);
      const { thread: created, box, output } = yield* workplace(of, { setup: "echo ready > ~/work/setup" });
      expect(box.name).toMatch(/^box\d+-[0-9a-f]{4}$/);
      const home = yield* (yield* FileSystem.FileSystem).realPath(`${yield* folderOf(of, box)}/home`);
      const before = yield* output("cat ~/work/setup; echo $HOME; echo kept > ~/file");
      expect(before).toMatchObject({ isError: false, text: expect.stringContaining("ready") });
      expect(before?.text).toContain(home.replace(/^\/private/, ""));

      yield* later("14 minutes");
      expect(yield* machine(box.id)).toMatchObject({ state: "hot", wanted: "hot" });
      const asleep = yield* laterArrived("16 minutes", box.id, "cold");
      expect(asleep).toMatchObject({ state: "cold", problem: null, next: { state: "archived" } });

      const look = yield* Effect.flip((yield* EnvironmentConnections).status(box));
      expect(look.reason._tag).toBe("Asleep");
      yield* Effect.exit((yield* Terminals).shells(created.projectId));
      expect(yield* made(of)).toMatchObject([{ asleep: true }]);

      expect((yield* output("cat ~/file"))?.text).toBe("kept");
      expect(yield* made(of)).toMatchObject([{ asleep: false }]);
    }),
  );

  it.effect("gives a command there a token, and begins none with an SSH key that it could not sign with", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      yield* bringProvider(of);
      const { zoneId, output } = yield* workplace(of);
      yield* zoneSays(zoneId, ...FREE_CREDENTIALS);
      const keychain = yield* makeKeychain();
      const input = { store: OWN_STORE, description: "", zones: onlyIn(zoneId) } as const;
      yield* keychain.create({ ...input, name: "box-token", value: { _tag: "Secret", value: "s3cret-value" } });
      yield* keychain.create({ ...input, name: "box-key", value: { _tag: "NewSsh" } });
      const lengthOf = (name: string) => output("echo ${#KEY} > ~/length; cat ~/length", { KEY: `loft/${name}` });
      expect(yield* lengthOf("box-token")).toMatchObject({ isError: false, text: "12" });
      expect(yield* lengthOf("box-key")).toMatchObject({
        isError: true,
        text: expect.stringMatching(/this needs the program loft there, and this Loft was built without it/),
      });
    }),
  );
});

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })("an agent that needs more of a machine", (it) => {
  const workplace = Effect.fnUntraced(function* (said: Parameters<typeof template>[2] = {}) {
    const of = yield* folders({ suspend: true, keepsDisk: true, resize: ["cpus", "memoryMb", "diskGb"] });
    // More CPUs cost a restart.
    yield* bringProvider(of, (provider) => ({
      ...provider,
      resize: (_ref, { cpus }) => Effect.succeed(cpus === undefined ? "live" : "restart"),
    }));
    const { id: zoneId } = yield* zone;
    const { id: templateId } = yield* template(of, [zoneId], said);
    const created = yield* thread([], null, zoneId);
    const box = yield* (yield* Machines).create({ templateId, projectId: created.projectId });
    yield* arrived(box.id, "hot");
    return { created, box, zoneId, templateId };
  });

  it.effect("asks the person with the numbers, and gets it once they agree", () =>
    Effect.gen(function* () {
      const { created, box } = yield* workplace();
      const asked = yield* askedFor(created.id, change({ memory_gb: 2 }));
      expect(asked.ask).toMatchObject({
        action: { detail: `The build runs out of memory\n\n${box.name}: memory 0.5 → 2 GB, while it runs` },
      });
      expect(yield* machine(box.id)).toMatchObject({ spec: { memoryMb: 512 } });
      yield* (yield* Requests).answer(asked.id, { _tag: "Approved" });
      yield* machine(box.id).pipe(waitUntil("its new size", (now) => now?.spec.memoryMb === 2048));
    }),
  );

  it.effect("grows unasked as far as its template says by now, unless that costs a restart", () =>
    Effect.gen(function* () {
      const { created, box, templateId } = yield* workplace({ growsTo: { cpus: 4, memoryMb: 2048 } });
      const grown = resultOf(yield* say(created.id, change({ memory_gb: 2 })));
      expect(grown).toMatchObject({ isError: false, text: expect.stringContaining("memory 0.5 → 2 GB") });
      expect(yield* machine(box.id)).toMatchObject({ spec: { memoryMb: 2048 } });

      const templates = yield* MachineTemplates;
      const { id: _id, ...said } = yield* templates.get(templateId);
      yield* templates.update(templateId, { ...said, growsTo: { cpus: 4, memoryMb: 4096 } });
      expect(resultOf(yield* say(created.id, change({ to_template: true })))).toMatchObject({
        text: `${box.name} is as its template says already.`,
      });
      expect(resultOf(yield* say(created.id, change({ memory_gb: 4 })))).toMatchObject({ isError: false });

      const declined = Effect.fnUntraced(function* (input: object) {
        const asked = yield* askedFor(created.id, change(input));
        yield* (yield* Requests).answer(asked.id, { _tag: "Declined" });
        yield* settled(created.id, 0);
        return asked.ask._tag === "Approval" ? asked.ask.action.detail : undefined;
      });
      expect(yield* declined({ memory_gb: 5 })).toContain("memory 4 → 5 GB");
      expect(yield* declined({ memory_gb: 2 })).toContain("memory 4 → 2 GB");
      expect(yield* declined({ memory_gb: 3, disk_gb: 64 })).toContain("disk 32 → 64 GB");
      expect(yield* declined({ cpus: 2 })).toContain("with a restart");
      yield* templates.update(templateId, { ...said, folders: ["~/data"], growsTo: { cpus: 4, memoryMb: 4096 } });
      expect(yield* declined({ to_template: true })).toContain("folders to archive: ~/data");
      yield* templates.remove(templateId);
      expect(yield* declined({ memory_gb: 3 })).toContain("memory 4 → 3 GB");
      expect(yield* machine(box.id)).toMatchObject({ spec: { cpus: 1, memoryMb: 4096 } });
    }),
  );

  it.effect("is told who else works there before a restart, which it can force", () =>
    Effect.gen(function* () {
      const { created, box, zoneId } = yield* workplace();
      yield* zoneSays(zoneId, ofTools("dangerous", "allow"));
      const { id: otherId } = yield* (yield* Threads).start("user", {
        place: { projectId: created.projectId },
        model: ModelId.make("demo/echo"),
        effort: null,
        message: { text: call("bash", { command: "sleep 300", at: box.name }), attachmentIds: [] },
      });
      yield* (yield* AgentRunner).wake(otherId);
      yield* (yield* Terminals)
        .runningIn(box.id)
        .pipe(waitUntil("the command of the other thread", (running) => running.length > 0));
      expect(resultOf(yield* say(created.id, change({ cpus: 2 })))).toMatchObject({
        isError: true,
        text: expect.stringMatching(/stops what others run there: 1 other thread \(“.+”\).*`force: true`/),
      });
      expect(yield* machine(box.id)).toMatchObject({ spec: { cpus: 1 } });
      // What costs nothing stops nobody.
      expect(resultOf(yield* say(created.id, change({ disk_gb: 64 })))).toMatchObject({ isError: false });
      const forced = resultOf(yield* say(created.id, change({ cpus: 2, force: true })));
      expect(forced).toMatchObject({ isError: false, text: expect.stringContaining("CPUs 1 → 2, with a restart") });
      expect(yield* machine(box.id)).toMatchObject({ state: "hot", spec: { cpus: 2, diskGb: 64 } });
    }),
  );

  it.effect("gets what the template says by now", () =>
    Effect.gen(function* () {
      const { created, box, zoneId, templateId } = yield* workplace();
      yield* zoneSays(zoneId, ofTools("dangerous", "allow"));
      expect(resultOf(yield* say(created.id, change({ to_template: true })))).toMatchObject({
        isError: true,
        text: `${box.name} is as its template says already.`,
      });
      const templates = yield* MachineTemplates;
      const { id: _id, ...said } = yield* templates.get(templateId);
      yield* templates.update(templateId, { ...said, image: "debian:14", folders: ["~/data"] });
      expect(resultOf(yield* say(created.id, change({ to_template: true })))).toMatchObject({
        isError: false,
        text: expect.stringMatching(/folders to archive: ~\/data, .*only ~\/work, ~\/data stays/),
      });
      expect(yield* machine(box.id)).toMatchObject({ state: "hot", spec: { image: "debian:14" } });
    }),
  );
});

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })("machines", (it) => {
  it.effect("makes one for a call that runs again, and says who brought it: a person, or an agent", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      yield* bringProvider(of);
      const { projectId, box, templateId } = yield* awake(of);
      const { id: threadId } = yield* unasked([], projectId);
      const by = { threadId, callId: CallId.make("made by its agent") };
      const machines = yield* Machines;
      const byAgent = yield* machines.create({ templateId, projectId }, by);
      expect((yield* machines.create({ templateId, projectId }, by)).id).toBe(byAgent.id);
      const ofProject = (yield* (yield* Projects).get(projectId)).equipment;
      const ofThread = (yield* (yield* Threads).get(threadId)).equipment ?? [];
      const said = [ofProject, ofThread].map((all) => all.map(({ ref, by: who }) => [ref, who]));
      // The agent made it for its task, so it is its thread's alone.
      expect(said).toEqual([[[`env/${box.name}`, "person"]], [[`env/${byAgent.name}`, "agent"]]]);
    }),
  );

  it.effect("deletes those of a project with it, also while they sleep, but not those that are kept", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      yield* bringProvider(of);
      const machines = yield* Machines;
      const { projectId, templateId, box } = yield* awake(of);
      const other = yield* machines.create({ templateId, projectId });
      yield* arrived(other.id, "hot");
      yield* machines.update(other.id, { kept: true });
      yield* machines.update(box.id, { wanted: "cold" });
      yield* arrived(box.id, "cold");
      yield* removeProject(projectId);
      yield* later(0);
      yield* arrived(box.id, "deleted");
      expect(yield* made(of)).toMatchObject([{ label: other.id, asleep: false }]);
      const left = (yield* (yield* Catalog).environments).map(({ id }) => id);
      expect(left.filter((id) => [box.id, other.id].includes(id))).toEqual([other.id]);
    }),
  );
});
