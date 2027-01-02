// @module-tag database
import { OwnTool } from "@loft/domain/OwnTool";
import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";

import { Contexts } from "../src/context/Contexts.ts";
import { DeveloperMode } from "../src/updates/DeveloperMode.ts";
import { provide } from "./support/kits/modelKit.ts";
import { quiet, say, thread } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, resultOf } from "./support/plain.ts";
import { childrenOf, startedBy } from "./support/threads.ts";

const decodeOffered = Schema.decodeEffect(Schema.fromJsonString(Schema.Array(Schema.Struct({ name: Schema.String }))));

/** Those of Loft's own that an agent is offered, beside what only a script has. */
const offeredTo = Effect.fnUntraced(function* (id: ThreadId) {
  const contexts = yield* Contexts;
  const { parts } = yield* contexts.thread(id);
  const texts = yield* Effect.forEach(
    parts.filter(({ place, source }) => place === "tools" && source.kind === "loft"),
    (part) => contexts.text({ threadId: id, place: "tools", id: part.id }),
  );
  return (yield* Effect.forEach(texts, (text) => decodeOffered(text))).flat().map(({ name }) => name);
});
/** The names of tools that are in no request, Loft's own and those of plugins, by the parts that have them. */
const waitingOf = Effect.fnUntraced(function* (id: ThreadId) {
  const contexts = yield* Contexts;
  const { parts } = yield* contexts.thread(id);
  return yield* Effect.forEach(
    parts.filter(({ place, state }) => place === "tools" && state === "deferred"),
    (part) =>
      Effect.map(
        Effect.flatMap(contexts.text({ threadId: id, place: "tools", id: part.id }), (text) => decodeOffered(text)),
        (tools) => tools.map(({ name }) => name),
      ),
  );
});
/** All that an agent reads before the first message. */
const instructionsOf = Effect.fnUntraced(function* (id: ThreadId) {
  const contexts = yield* Contexts;
  const { parts } = yield* contexts.thread(id);
  const texts = yield* Effect.forEach(
    parts.filter(({ place }) => place === "instructions"),
    (part) => contexts.text({ threadId: id, place: "instructions", id: part.id }),
  );
  return texts.join("\n");
});
/** What an agent is told that it is there for. */
const roleOf = (id: ThreadId) =>
  Effect.flatMap(Contexts, (contexts) => contexts.text({ threadId: id, place: "instructions", id: "loft/role" }));

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("has a tool for each name of loft's own tools", () =>
    Effect.gen(function* () {
      yield* provide({ "gpt-image-2": {} });
      const { id } = yield* thread();
      // Only a script has this one.
      const code = "try { await tools.wait_for_threads({ threads: [] }); } catch (error) { return String(error); }";
      const found = resultOf(yield* say(id, call("codemode", { code })));
      yield* say(id, call("delegate", { title: "Part", task: "hello" }));
      yield* quiet(id, 1);
      const [subagent] = yield* childrenOf(id);
      const names = [
        ...(yield* offeredTo(id)),
        // This one is only for those that another agent gave work.
        ...(yield* offeredTo((yield* Effect.fromNullishOr(subagent)).id)),
        ...(found?.text.includes("Invalid arguments") === true ? ["wait_for_threads"] : []),
      ];
      expect(new Set(names)).toEqual(new Set(OwnTool.literals));
    }),
  );

  it.effect("names each tool that waits, and a script finds each by its name at the first try", () =>
    Effect.gen(function* () {
      const { id } = yield* thread();
      const waiting = (yield* waitingOf(id)).flat();
      expect(waiting).toEqual(
        expect.arrayContaining(["sign_in", "start_project", "subscribe_to_event", "schedule", "memory_apply"]),
      );
      // These are for what an agent does all the time, or would not think of looking for.
      for (const name of ["bash", "ask_person", "equip", "delegate", "left_call", "memory_save", "read_mention"]) {
        expect(waiting).not.toContain(name);
      }
      const told = yield* instructionsOf(id);
      expect(waiting.filter((name) => !told.includes(`\`${name}\``))).toEqual([]);
      const code = `// Look all of them up
        const missing = [];
        for (const name of ${JSON.stringify(waiting)}) {
          const found = await api(name);
          if (typeof tools[name] !== "function" || !String(found).includes(name + "(")) missing.push(name + ": " + found);
        }
        return missing.length === 0 ? "all found" : missing.join("\\n");`;
      expect(resultOf(yield* say(id, call("codemode", { code })))?.text).toBe("all found");
    }),
  );

  it.effect("runs one that waits from a script, and where the agent has found it", () =>
    Effect.gen(function* () {
      const { id } = yield* thread();
      const code = "return await tools.list_subscriptions({});";
      const fromScript = resultOf(yield* say(id, call("codemode", { code })));
      const found = resultOf(yield* say(id, call("list_subscriptions", {})));
      expect(fromScript?.isError).toBe(false);
      expect(found).toMatchObject({ isError: false, text: fromScript?.text });
    }),
  );

  it.effect("has a build of Loft run only in developer mode, which an open session follows", () =>
    Effect.gen(function* () {
      const { turn } = yield* DeveloperMode;
      // It is said beside the password.
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO owner_password (hash) VALUES ('none') ON CONFLICT DO NOTHING`;
      const { id } = yield* thread();
      const isOffered = Effect.map(offeredTo(id), (names) => names.includes("run_build"));
      yield* say(id, "hello");
      expect(yield* isOffered).toBe(true);
      yield* turn(false);
      yield* say(id, "hello");
      expect(yield* isOffered).toBe(false);
      yield* turn(true);
      yield* say(id, "hello");
      expect(yield* isOffered).toBe(true);
    }),
  );

  it.effect("gives an agent the tools for what it is there for, and tells it of no other", () =>
    Effect.gen(function* () {
      const { id } = yield* thread();
      yield* say(id, call("delegate", { title: "Part", task: "hello" }));
      yield* quiet(id, 1);
      yield* say(id, call("start_thread", { title: "Beside", task: "hello" }));
      yield* quiet(id, 2);
      const [subagent] = yield* childrenOf(id);
      const [beside] = yield* startedBy(id);
      const all = yield* offeredTo(id);
      expect(all).not.toContain("status");
      const lacking = Effect.fnUntraced(function* (other: typeof subagent) {
        const there = yield* Effect.fromNullishOr(other);
        const names = new Set(yield* offeredTo(there.id));
        return { lacks: all.filter((name) => !names.has(name)).toSorted(), told: yield* roleOf(there.id) };
      });
      const seen = { told: yield* roleOf(id), subagent: yield* lacking(subagent), beside: yield* lacking(beside) };
      expect(seen.told).toContain("start_project");
      // It was asked for one thing, and starts nothing itself.
      expect(seen.beside.lacks).toEqual(["start_project", "start_thread"]);
      expect(seen.beside.told).not.toContain("start_project");
      // It asks the agent that it works for, and is done with its answer: nothing could wake it later.
      expect(seen.subagent.lacks).toEqual([
        "add_plugin",
        "ask_person",
        "change_subscription",
        "delegate",
        "end_subscription",
        "list_events",
        "list_subscriptions",
        "propose_setting",
        "run_build",
        "show_credentials",
        "start_options",
        "start_project",
        "start_thread",
        "stop_thread",
        "subscribe_to_event",
      ]);
      expect(seen.subagent.told).toContain("You are a subagent");
      expect(seen.subagent.told).not.toContain("start_project");
    }),
  );
});
