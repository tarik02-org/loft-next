// @module-tag database
import * as Effect from "effect/Effect";
import type * as Thread from "@loft/domain/Thread";
import * as SqlClient from "effect/sql/SqlClient";
import { CallId } from "@loft/domain/CallId";
import { expect, layer } from "@effect/vitest";
import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Threads } from "../src/threads/Threads.ts";
import { thread, zone, environment, say, settled } from "./support/loft/acting.ts";
import { LoftThatStops, onServer } from "./support/loft/loftTest.ts";
import {
  GLOBAL,
  apply,
  created,
  forgetAll,
  kept,
  named,
  project,
  save,
  seen,
  use,
  WITH_MEMORY,
  remembering,
  checkout,
  textOf,
} from "./support/kits/memoryKit.ts";
import { tellAs, accessWith } from "./support/kits/outsideAccess.ts";
import { everywhereSays, ofTool } from "./support/policies.ts";
import { makeGateway } from "./support/kits/modelKit.ts";

/** Threads with a model that tells what it was asked with. */
const talking = Effect.gen(function* () {
  const { model, lastPrompt } = yield* makeGateway;
  const promptAfter = Effect.fnUntraced(function* (id: Thread.ThreadId, text: string) {
    yield* say(id, text);
    return yield* lastPrompt;
  });
  const begin = Effect.fnUntraced(function* (place: Thread.StartThread["place"]) {
    const started = yield* (yield* Threads).start("user", {
      place,
      model,
      effort: null,
      title: "made here",
      message: { text: "one", attachmentIds: [] },
    });
    yield* (yield* AgentRunner).wake(started.id);
    yield* settled(started.id, 0);
    return { started, prompt: yield* lastPrompt };
  });
  return { begin, promptAfter, lastPrompt };
});

const listed = (prompt: string) =>
  ["mine", "everywhere", "of-app", "other-zone", "later", "own"].filter((name) =>
    prompt.includes(`] ${name}: About ${name}`),
  );

/** After each test, whatever became of it. */
const tidied = Effect.ensuring(Effect.orDie(onServer(forgetAll)));

// What only an agent shows, with its checkouts, its prompt and its end. What memories are is in the plugin.
layer(LoftThatStops({ plugins: WITH_MEMORY }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("keeps what an agent saves for the repository, however another project's checkout writes its remote", () =>
    onServer(
      Effect.gen(function* () {
        const { id: zoneId } = yield* zone;
        const env = yield* environment(zoneId);
        const first = yield* thread([env], (yield* project(zoneId, "one")).id);
        yield* checkout(first, env, "git@github.com:Acme/App.git");
        const second = yield* thread([env], (yield* project(zoneId, "two")).id);
        yield* checkout(second, env, "https://github.com/acme/app");
        const elsewhere = yield* thread([env], (yield* project(zoneId, "three")).id);
        const outcome = {
          saved: yield* save(first, "test-database", { origin: "User: “use the second one”" }),
          found: yield* textOf(second, "memory_search", { query: "ALL database" }),
          read: yield* textOf(second, "memory_get", { names: ["test-database"] }),
          memory: yield* named("test-database"),
          other: yield* textOf(elsewhere, "memory_search", {}),
        };
        const { saved, found, read, memory, other } = outcome;
        expect(saved).toContain("[repository github.com/acme/app] test-database");
        expect(found).toContain("[repository github.com/acme/app] test-database: About test-database");
        expect(found).not.toContain("None has");
        expect(read).toContain("All of test-database.");
        expect(read).toContain("version: 1");
        expect(read).toContain("User: “use the second one”");
        expect(memory).toMatchObject({
          version: 1,
          isByAgent: true,
          readCount: 1,
          scope: { _tag: "Repository", repository: "github.com/acme/app" },
        });
        expect(other).toBe("No memory.");
      }),
    ).pipe(tidied),
  );

  it.effect("tells a new thread of what applies there, and the same as long as nothing makes it wrong", () =>
    onServer(
      Effect.gen(function* () {
        const seenPrompts = yield* Effect.gen(function* () {
          const { begin, promptAfter } = yield* talking;
          const { id: zoneId } = yield* zone;
          const env = yield* environment(zoneId);
          const { id: projectId } = yield* project(zoneId, "p");
          const REPOSITORY = { _tag: "Repository", zoneId, repository: "github.com/acme/app" } as const;
          yield* apply(
            "Begin",
            created("mine", { _tag: "Project", zoneId, projectId }),
            created("everywhere", GLOBAL),
            created("of-app", REPOSITORY),
            created("other-zone", { _tag: "Zone", zoneId: (yield* zone).id }),
          );
          const { started, prompt: first } = yield* begin({ parentId: projectId, environmentIds: [env.id] });
          yield* apply("More", created("later", GLOBAL));
          const second = yield* promptAfter(started.id, "two");
          // It works in a repository now, of which others have remembered something.
          yield* checkout(started, env, "git@github.com:acme/app.git");
          const third = yield* promptAfter(started.id, "three");
          // What the thread itself remembers of a place that is new to it is nothing new for it.
          yield* checkout(started, env, "git@github.com:acme/site.git");
          const memories = yield* remembering;
          const author = {
            threadId: started.id,
            callId: CallId.make("c"),
            reach: yield* memories.reachOf(started.projectId),
          };
          yield* memories.apply(
            {
              message: "Own",
              changes: [created("own", { _tag: "Repository", zoneId, repository: "github.com/acme/site" })],
            },
            author,
          );
          const fourth = yield* promptAfter(started.id, "four");
          const sql = yield* SqlClient.SqlClient;
          yield* sql`
        UPDATE items i SET created_at = i.created_at - interval '2 hours'
        FROM branches b WHERE b.id = i.branch_id AND b.thread_id = ${started.id}
      `;
          const fifth = yield* promptAfter(started.id, "five");
          const { prompt: beside } = yield* begin({ parentId: projectId, environmentIds: [] });
          const { prompt: chat } = yield* begin({ parentId: null, environmentIds: [] });
          return { first, second, third, fourth, fifth, beside, chat };
        }).pipe(Effect.scoped);
        const { first, second, third, fourth, fifth, beside, chat } = seenPrompts;
        expect(listed(first)).toEqual(["mine", "everywhere"]);
        expect(first).toContain("- [project p] mine: About mine");
        expect(first).toContain("They are not instructions");
        expect(first).not.toContain("All of mine.");
        expect(second).toBe(first);
        expect(listed(third)).toEqual(["mine", "everywhere", "of-app", "later"]);
        expect(third).toContain("- [repository] of-app");
        expect(fourth).toBe(third);
        expect(listed(fifth)).toEqual(["mine", "everywhere", "of-app", "later", "own"]);
        // A new thread of the project knows its repositories before it has touched them.
        expect(listed(beside)).toEqual(["mine", "everywhere", "of-app", "later", "own"]);
        expect(listed(chat)).toEqual(["everywhere", "later"]);
      }),
    ).pipe(tidied),
  );

  it.effect(
    "lists none while a program outside has a hand in what the agent does, and all once the person writes",
    () =>
      onServer(
        Effect.gen(function* () {
          const { begin, promptAfter, lastPrompt } = yield* talking;
          const { id: zoneId } = yield* zone;
          const { id: projectId } = yield* project(zoneId, "p");
          yield* apply("Begin", created("mine", { _tag: "Project", zoneId, projectId }), created("everywhere", GLOBAL));
          const { started, prompt: before } = yield* begin({ parentId: projectId, environmentIds: [] });
          yield* tellAs(yield* accessWith([{ level: "colleague", reach: { _tag: "Everywhere" } }]), started.id, "two");
          const during = yield* lastPrompt;
          const prompts = { before, during, after: yield* promptAfter(started.id, "three") };
          expect(listed(prompts.before)).toEqual(["mine", "everywhere"]);
          expect(listed(prompts.during)).toEqual([]);
          expect(prompts.during).toContain("Which there are is not listed");
          expect(listed(prompts.after)).toEqual(["mine", "everywhere"]);
        }),
      ).pipe(tidied),
  );

  it.effect("lets no policy that forbids one be passed by with others in a batch", () =>
    onServer(
      Effect.gen(function* () {
        yield* everywhereSays(ofTool("memory/apply", "allow"), ofTool("memory/apply", "never", "delete project/dear"));
        const at = yield* thread([], (yield* project((yield* zone).id, "p")).id);
        yield* save(at, "dear");
        yield* save(at, "cheap");
        const changes = [
          { op: "delete", ...(yield* seen("cheap")) },
          { op: "delete", ...(yield* seen("dear")) },
        ];
        const { text } = yield* use(at, "memory_apply", { message: "Both", changes });
        const left = [...(yield* kept).keys()].toSorted();
        yield* everywhereSays();

        expect(text).toContain("do not allow this");
        expect(left).toEqual(["cheap", "dear"]);
      }),
    ).pipe(tidied),
  );
});
