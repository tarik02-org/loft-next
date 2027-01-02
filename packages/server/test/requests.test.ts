// @module-tag database
import { ENV, refOf } from "@loft/domain/Equipment";
import { CallId } from "@loft/domain/CallId";
import { makeMoment } from "@loft/database/Moment";
import { waitFor, waitUntil } from "@loft/domain/testing/waiting";
import type { Answer, Ask, QuestionsAsk, Request } from "@loft/domain/Request";
import type { Thread } from "@loft/domain/Thread";
import { namedIn } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Access } from "../src/access/Access.ts";
import { Requests } from "../src/access/Requests.ts";
import { Catalog } from "../src/catalog/Catalog.ts";
import { Changes } from "../src/changes/Changes.ts";
import { Projects } from "../src/projects/Projects.ts";
import { environment, outcomeIn, quiet, removeProject, say, start, thread, zone } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart, runOutside, stopServer } from "./support/loft/loftTest.ts";
import { call, linesIn, make, resultOf, untilMade } from "./support/plain.ts";
import { projectIn } from "./support/threads.ts";
import { ofTool, projectSays } from "./support/policies.ts";

const attach = (name: string) => call("equip", { what: `env/${name}`, why: "To run the tests" });
const once = { _tag: "Approved" } as const;
/** Waits until so many of a thread and its subagents are open. */
const asked = Effect.fnUntraced(function* ({ id }: Pick<Thread, "id">, count = 1) {
  const requests = yield* Requests;
  return yield* requests.ofThread(id).pipe(
    Effect.map((all) => all.filter(({ answer }) => answer === null)),
    waitUntil(`${count} open requests of thread ${id}`, (open) => open.length === count),
  );
});
const answer = Effect.fnUntraced(function* (request: Request | undefined, given: Answer) {
  if (request !== undefined) {
    yield* (yield* Requests).answer(request.id, given);
  }
});
const attachedTo = Effect.fnUntraced(function* ({ id, projectId }: Thread) {
  return (yield* (yield* Projects).equipped(projectId, id)).environments.map(({ name }) => name);
});
/** A chat in a zone with a machine that is not attached. */
const chat = Effect.gen(function* () {
  const { id: zoneId } = yield* zone;
  const project = yield* projectIn(zoneId, { name: "p" });
  return { env: yield* environment(zoneId), project, started: yield* thread([], project.id) };
});
const FORM: Exclude<Ask, QuestionsAsk> = {
  _tag: "Form",
  from: "github",
  message: "Where?",
  fields: [
    { name: "repository", label: "Repository", required: true, type: { _tag: "Text" } },
    { name: "count", label: "Count", required: false, type: { _tag: "Number", integer: true } },
  ],
};

const SEARCH = "loft/search_threads";

// What requests promise is in `requestsAsked.test.ts`, and who may do what in `access.test.ts`, both without a server. Here
// is what an agent, its scripts and a restart do with them.
layer(LoftThatStops(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("works on a machine in the same script once the person allowed it, who may write meanwhile", () =>
    onServer(
      Effect.gen(function* () {
        const { env: machine, started } = yield* chat;
        const code = `
        await tools.equip({ what: "env/${machine.name}", why: "To run the tests" });
        return (await tools.bash({ at: "${machine.name}", command: "echo on it" })).output.trim();
      `;
        yield* start(started.id, call("codemode", { code }));
        const [open] = yield* asked(started);
        yield* start(started.id, "hello");
        const items = yield* quiet(started.id, 0);
        yield* answer(open, once);
        const request = open;
        const env = machine;
        const result = yield* outcomeIn(started.id);
        const sent = items.some(({ content }) => content._tag === "User" && content.text === "hello");
        expect(request?.ask).toMatchObject({
          _tag: "Approval",
          action: { kind: "environment.attach", target: env.name, detail: "To run the tests" },
        });
        expect(result).toMatchObject({ state: "done", text: "on it" });
        expect(sent).toBe(true);
      }),
    ),
  );

  it.effect("withdraws what a stopped agent asked, and what one in a removed project did", () =>
    onServer(
      Effect.gen(function* () {
        const requests = yield* Requests;
        const { env, started } = yield* chat;
        yield* start(started.id, attach(env.name));
        const [request] = yield* asked(started);
        yield* (yield* AgentRunner).stop(started.id);
        yield* quiet(started.id, 0);
        const stopped = yield* requests.ofThread(started.id);

        const other = yield* chat;
        yield* start(other.started.id, attach(other.env.name));
        yield* asked(other.started);
        yield* removeProject(other.started.projectId);
        const open = yield* requests.open;
        const removed = open.filter(({ threadId }) => threadId === other.started.id);
        const late = yield* Effect.flip(answer(request, once));
        expect({ stopped, removed }).toEqual({ stopped: [], removed: [] });
        expect(late).toMatchObject({ _tag: "NotFound", entity: "Request" });
      }),
    ),
  );

  it.effect("withdraws a request whose call does not come back to it after a restart", () =>
    Effect.gen(function* () {
      const { started, env, project } = yield* onServer(
        Effect.gen(function* () {
          const all = yield* chat;
          yield* start(all.started.id, attach(all.env.name));
          yield* asked(all.started);
          return all;
        }),
      );
      yield* stopServer;
      yield* runOutside(
        Effect.flatMap(
          SqlClient.SqlClient,
          (sql) => sql`
        WITH free AS (
          INSERT INTO policies (name, is_level, lines)
          VALUES ('free', false, '[{"thing":{"_tag":"Own","what":"bring"},"word":"allow"}]') RETURNING id
        ) INSERT INTO policy_places (policy_id, project_id) SELECT id, ${project.id} FROM free
      `,
        ),
      );
      yield* restart();
      const { left, environments } = yield* onServer(
        Effect.gen(function* () {
          yield* quiet(started.id, 0);
          return { left: yield* (yield* Requests).ofThread(started.id), environments: yield* attachedTo(started) };
        }),
      );
      expect(environments).toEqual([env.name]);
      expect(left).toEqual([]);
    }),
  );

  it.effect("asks two things at once for one script, each answered by itself, also after a restart", () =>
    Effect.gen(function* () {
      const { started, names, before } = yield* onServer(
        Effect.gen(function* () {
          const { env, started: created } = yield* chat;
          const [zoneId] = namedIn(env.zones);
          const other = zoneId === undefined ? env : yield* environment(zoneId);
          const code = `
        const all = await Promise.allSettled(["${env.name}", "${other.name}"].map((name) =>
          tools.equip({ what: "env/" + name, why: "Both" })));
        return all.map(({ status }) => status).join(" ");
      `;
          yield* start(created.id, call("codemode", { code }));
          return { started: created, names: [env.name, other.name], before: yield* asked(created, 2) };
        }),
      );
      yield* restart();
      const { result, environments, after } = yield* onServer(
        Effect.gen(function* () {
          const open = yield* asked(started, 2);
          const of = (name: string | undefined) =>
            open.find(({ ask }) => ask._tag === "Approval" && ask.action.target === name);
          yield* answer(of(names[1]), { _tag: "Declined" });
          yield* answer(of(names[0]), once);
          const items = yield* quiet(started.id, 0);
          return { result: resultOf(items), environments: yield* attachedTo(started), after: open };
        }),
      );
      expect(after).toEqual(before);
      expect(before.every(({ callId }) => callId.includes("/"))).toBe(true);
      expect(result?.text).toContain("fulfilled rejected");
      expect(environments).toEqual([names[0]]);
    }),
  );

  it.effect("attaches both machines when two calls are allowed at once", () =>
    onServer(
      Effect.gen(function* () {
        const { env, started } = yield* chat;
        const [zoneId] = namedIn(env.zones);
        const other = zoneId === undefined ? env : yield* environment(zoneId);
        const projects = yield* Projects;
        yield* Effect.forEach(
          [env, other],
          ({ id }) => projects.bring(started.projectId, { environmentIds: [id], by: "agent" }),
          { concurrency: "unbounded" },
        );
        const names = [env.name, other.name];
        const environments = yield* attachedTo(started);
        expect(new Set(environments)).toEqual(new Set(names));
      }),
    ),
  );

  it.effect("lets an agent ask only for machines of its zone", () =>
    onServer(
      Effect.gen(function* () {
        const { env, project, started } = yield* chat;
        const theirs = yield* environment((yield* zone).id);
        const refused = resultOf(yield* say(started.id, attach(theirs.name)));
        const missing = resultOf(yield* say(started.id, attach("nowhere")));
        const offered = Effect.map(say(started.id, attach("anything")), (items) =>
          [env, theirs].map(({ name }) => resultOf(items)?.text.includes(name)),
        );
        const told = yield* offered;
        yield* projectSays(project.id, { thing: { _tag: "Equipment", ref: refOf(ENV, env.name) }, word: "never" });
        const foreign = refused?.text.replaceAll(theirs.name, "X").replaceAll(env.name, "mine");
        const unknown = missing?.text.replaceAll("nowhere", "X").replaceAll(env.name, "mine");
        const open = yield* (yield* Requests).ofThread(started.id);
        const denied = yield* offered;
        // Not told apart, as even the name of another zone's machine is none of its business.
        expect(foreign).toBe(unknown);
        expect(foreign).toContain("mine");
        expect(open).toEqual([]);
        expect(told).toEqual([true, false]);
        expect(denied).toEqual([false, false]);
      }),
    ),
  );

  const ask = Effect.fnUntraced(function* ({ id }: Thread, key: string, what: Exclude<Ask, QuestionsAsk>) {
    const requests = yield* Requests;
    return yield* Effect.forkChild(requests.ask({ threadId: id, callId: CallId.make("a-call"), key, ask: what }));
  });

  it.effect("tells open pages of every change", () =>
    onServer(
      Effect.gen(function* () {
        const asking = yield* thread();
        const told = yield* Queue.unbounded<void>();
        yield* (yield* Changes).topics.pipe(
          Stream.filter((topics) => topics.includes("requests")),
          Stream.runForEach(() => Queue.offer(told, undefined)),
          Effect.forkChild,
        );
        const next = Queue.take(told).pipe(waitFor("news of requests"));
        // The first has all topics, for what was before.
        yield* next;
        yield* ask(asking, "form", FORM);
        const [request] = yield* asked(asking);
        yield* next;
        yield* answer(request, { _tag: "Declined" });
        yield* next;
        const seen = true;
        expect(seen).toBe(true);
      }),
    ),
  );

  it.effect("holds the next call to a policy that came during the turn", () =>
    onServer(
      Effect.gen(function* () {
        const { env, project } = yield* chat;
        const started = yield* thread([env], project.id);
        const [began, go] = [`${env.cwd}/began`, `${env.cwd}/go`];
        const code = `
        await tools.search_threads({ words: "test" });
        await tools.bash({ at: "${env.name}", command: "echo began >> ${began}; ${untilMade(go)}" });
        return await tools.search_threads({ words: "test" });
      `;
        yield* start(started.id, call("codemode", { code }));
        // The first search was allowed, or it would not get here.
        yield* linesIn(began, 1);
        yield* projectSays(project.id, ofTool(SEARCH, "never"));
        yield* make(go);
        const result = resultOf(yield* quiet(started.id, 0));
        expect(result).toMatchObject({ isError: true });
        expect(result?.text).toContain("do not allow this");
      }),
    ),
  );

  it.effect("holds a call to a policy that came while a message is prepared", () =>
    onServer(
      Effect.gen(function* () {
        const { project, started } = yield* chat;
        const asking = Effect.gen(function* () {
          yield* (yield* Projects).equipped(started.projectId);
          yield* projectSays(project.id, ofTool(SEARCH, "never"));
          return yield* Effect.flip(
            (yield* Access).check(
              { threadId: started.id, callId: CallId.make("c") },
              { kind: "tool.call", target: SEARCH, detail: "" },
            ),
          );
        });
        const refused = yield* makeMoment().within(asking);
        expect(refused.message).toContain("do not allow this");
      }),
    ),
  );

  it.effect("holds a call to what its zone says since a message is prepared", () =>
    onServer(
      Effect.gen(function* () {
        const { started, project } = yield* chat;
        const catalog = yield* Catalog;
        const { id: level } = yield* catalog.createLevel({
          name: "No search",
          lines: [ofTool(SEARCH, "never")],
          makeDefault: false,
        });
        const search = Effect.flatMap(Access, (access) =>
          access.check(
            { threadId: started.id, callId: CallId.make("c") },
            { kind: "tool.call", target: SEARCH, detail: "" },
          ),
        );
        const asking = Effect.gen(function* () {
          yield* (yield* Projects).equipped(started.projectId);
          yield* search;
          yield* catalog.updateZone(project.zoneId, { settings: { level } });
          const kept = (yield* catalog.zones).find(({ id }) => id === project.zoneId);
          return { kept, refused: yield* Effect.flip(search) };
        });
        const { kept, refused } = yield* makeMoment().within(asking);
        expect(kept?.settings).toEqual({});
        expect(refused.message).toContain("No search");
      }),
    ),
  );
});
