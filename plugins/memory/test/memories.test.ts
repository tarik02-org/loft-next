import { CallId } from "@loft/domain/CallId";
import type { Thread } from "@loft/domain/Thread";
import { failureOf } from "@loft/domain/testing/forFile";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import type { MemoryScope } from "../src/Memory.ts";
import { NOTES } from "./harborNotes.ts";
import { created, fact, makeMemoryHost } from "./memoryHost.ts";

const GLOBAL: MemoryScope = { _tag: "Global" };
const APP = "github.com/acme/app";
const SITE = "gitlab.com/acme/site";
const works = (...repositories: ReadonlyArray<string>) => ({ repositories, allRepositories: repositories });
/** The names in a list that an agent is told. */
const listed = (text: string) => [...text.matchAll(/^- \[[^\]]+\] ([^:]+):/gm)].map(([, name]) => name);

it.effect("keeps what an agent saves for the repository, for all projects of the zone that work in it", () =>
  Effect.gen(function* () {
    const { zone, threadIn, save, textOf, named } = yield* makeMemoryHost();
    const zoneId = yield* zone;
    const [first, second] = [yield* threadIn(zoneId, works(APP)), yield* threadIn(zoneId, works(APP))];
    const saved = yield* save(first, "test-database", { origin: "User: “use the second one”" });
    const found = yield* textOf(second, "search", { query: "ALL database" });
    const read = yield* textOf(second, "get", { names: ["test-database"] });
    expect(saved).toContain(`[repository ${APP}] test-database`);
    expect(found).toContain(`[repository ${APP}] test-database: About test-database`);
    expect(found).not.toContain("None has");
    for (const part of ["All of test-database.", "version: 1", "User: “use the second one”"]) {
      expect(read).toContain(part);
    }
    expect(yield* named("test-database")).toMatchObject({
      version: 1,
      isByAgent: true,
      threadId: first.id,
      readCount: 1,
      scope: { _tag: "Repository", zoneId, repository: APP },
    });
    expect(yield* textOf(yield* threadIn(zoneId), "search", {})).toBe("No memory.");
  }),
);

it.effect(
  "saves for the parent without a repository, for the project itself at the top, and asks which of several",
  () =>
    Effect.gen(function* () {
      const { zone, threadIn, environment, save, use, kept } = yield* makeMemoryHost();
      const zoneId = yield* zone;
      const above = yield* threadIn(zoneId, { name: "above" });
      const inside = yield* threadIn(zoneId, { parentId: above.projectId });
      const environments = [{ id: yield* environment(zoneId), name: "nimbus" }];
      const top = yield* threadIn(zoneId, { environments });
      const said = [
        yield* save(inside, "plan"),
        yield* save(top, "own"),
        yield* save(top, "wide", { scope: "zone" }),
        yield* save(top, "disk", { scope: "environment" }),
      ];
      const both = yield* threadIn(zoneId, works(APP, SITE));
      const several = yield* use(both, "save", fact("which"));
      const chosen = yield* save(both, "that", { of: "acme/site" });
      expect(said.map((text) => /\[[^\]]+\] [\w-]+/.exec(text)?.[0])).toEqual([
        "[project above] plan",
        "[project] own",
        "[zone] wide",
        "[environment nimbus] disk",
      ]);
      expect(several).toMatchObject({ isError: true, text: expect.stringContaining(`${APP}, ${SITE}`) });
      expect(chosen).toContain(`[repository ${SITE}] that`);
      expect([...(yield* kept)].map(([name, { scope }]) => `${name} ${scope._tag}`).toSorted()).toEqual([
        "disk Environment",
        "own Project",
        "plan Project",
        "that Repository",
        "wide Zone",
      ]);
    }),
);

it.effect("shows and gives nothing of one zone in another, whichever way it is asked for", () =>
  Effect.gen(function* () {
    const { zone, threadIn, environment, save, use, textOf, seen, memories } = yield* makeMemoryHost();
    const [mine, theirs] = [yield* zone, yield* zone];
    const shared = { ...works(APP), environments: [{ id: yield* environment(mine, theirs), name: "nimbus" }] };
    const inside = yield* threadIn(mine, shared);
    for (const scope of ["repository", "project", "environment", "zone"]) {
      yield* save(inside, `secret-${scope}`, { scope });
    }
    const { id, version } = yield* seen("secret-repository");
    const zoned = yield* seen("secret-zone");
    // The same machine and the same repository, from another zone.
    const outside = yield* threadIn(theirs, shared);
    const attempts = (from: Thread) =>
      Effect.all([
        use(from, "search", {}),
        use(from, "search", { query: "secret" }),
        use(from, "get", { names: ["secret-repository", "secret-zone"] }),
        use(from, "get", { names: [id] }),
        use(from, "save", { id, version, body: "Taken over." }),
        use(from, "delete", { id, version }),
        use(from, "apply", {
          message: "m",
          changes: [{ op: "merge", memories: [{ id, version }, zoned], ...fact("mine") }],
        }),
      ]);
    const attempted = yield* attempts(outside);
    expect(attempted.map(({ isError }) => isError)).toEqual([false, false, true, true, true, true, true]);
    expect(attempted.slice(0, 2).map(({ text }) => text)).toEqual(["No memory.", "No memory."]);
    for (const { text } of attempted) {
      expect(text).not.toContain("About secret");
      expect(text).not.toContain("All of");
    }
    // A name that is taken in one zone is free in another, so nothing tells that it is there.
    expect(yield* save(outside, "secret-repository", { scope: "repository" })).toContain("Saved");
    expect((yield* textOf(inside, "search", {})).match(/secret-/g)?.length).toBe(8);
    const places = (yield* memories.find("secret-repository")).map(({ scope }) => "zoneId" in scope && scope.zoneId);
    expect(new Set(places)).toEqual(new Set([mine, theirs]));
  }),
);

it.effect("does not take a project's memories along to another zone", () =>
  Effect.gen(function* () {
    const { zone, threadIn, save, use, textOf, move } = yield* makeMemoryHost();
    const thread = yield* threadIn(yield* zone);
    yield* save(thread, "plan");
    const before = yield* textOf(thread, "search", {});
    yield* move(thread.projectId, yield* zone);
    expect(before).toContain("plan");
    expect(yield* textOf(thread, "search", {})).toBe("No memory.");
    expect((yield* use(thread, "get", { names: ["plan"] })).isError).toBe(true);
  }),
);

it.effect("does not list what is remembered in a project while that is deleted, and has it again with it", () =>
  Effect.gen(function* () {
    const { zone, threadIn, save, kept, remove } = yield* makeMemoryHost();
    const thread = yield* threadIn(yield* zone);
    yield* save(thread, "own");
    yield* save(thread, "wide", { scope: "zone" });
    const names = Effect.map(kept, (all) => [...all.keys()].toSorted());
    const restore = yield* remove(thread.projectId);
    const meanwhile = yield* names;
    yield* restore;
    expect(meanwhile).toEqual(["wide"]);
    expect(yield* names).toEqual(["own", "wide"]);
  }),
);

it.effect("refuses a version that is not the latest, and then writes nothing of the batch", () =>
  Effect.gen(function* () {
    const { zone, threadIn, save, use, textOf, seen, kept } = yield* makeMemoryHost();
    const at = yield* threadIn(yield* zone);
    yield* save(at, "one");
    yield* save(at, "two");
    const [one, two] = [yield* seen("one"), yield* seen("two")];
    yield* textOf(at, "save", { ...one, body: "Changed by another one." });
    const stale = yield* use(at, "apply", {
      message: "Both",
      changes: [
        { op: "update", ...two, body: "New" },
        { op: "create", ...fact("three") },
        { op: "update", ...one, body: "New" },
      ],
    });
    const after = [...(yield* kept).values()].map(({ name, body, version }) => [name, body, version]);
    const again = yield* textOf(at, "save", { ...(yield* seen("one")), body: "New" });
    expect(stale.isError).toBe(true);
    expect(stale.text).toContain("one was changed since it was read");
    expect(stale.text).toContain("version 2");
    expect(after.toSorted(([a], [b]) => String(a).localeCompare(String(b)))).toEqual([
      ["one", "Changed by another one.", 2],
      ["two", "All of two.", 1],
    ]);
    expect(again).toContain("version 3");
  }),
);

it.effect("merges with the origins of all, and refuses a name that is taken", () =>
  Effect.gen(function* () {
    const { zone, threadIn, save, use, textOf, seen, kept, named, asksAbout } = yield* makeMemoryHost();
    const at = yield* threadIn(yield* zone);
    yield* save(at, "tests", { origin: "Said on Monday" });
    yield* save(at, "test-db", { origin: "Said on Friday" });
    yield* save(at, "other");
    const taken = yield* use(at, "save", fact("other"));
    const merge = {
      message: "One about tests",
      changes: [
        { op: "merge", memories: [yield* seen("tests"), yield* seen("test-db")], ...fact("testing"), body: "Both." },
      ],
    };
    // Nothing is lost by it, so nobody is asked.
    const asked = yield* asksAbout(at, "apply", merge);
    yield* textOf(at, "apply", merge);
    expect(asked).toEqual([]);
    expect(yield* named("testing")).toMatchObject({
      body: "Both.",
      version: 2,
      origins: [{ text: "Said on Monday" }, { text: "Said on Friday" }],
    });
    expect([...(yield* kept).keys()].toSorted()).toEqual(["other", "testing"]);
    expect(taken).toMatchObject({ isError: true });
    expect(taken.text).toContain("There is a memory called other there already");
  }),
);

it.effect("gives names on from one memory to another, also two that swap theirs, and takes that back", () =>
  Effect.gen(function* () {
    const { zone, threadIn, save, seen, kept, apply, memories } = yield* makeMemoryHost();
    const at = yield* threadIn(yield* zone);
    yield* save(at, "harbour");
    yield* save(at, "lighthouse");
    const bodies = Effect.map(kept, (all) => Object.fromEntries([...all].map(([name, { body }]) => [name, body])));
    const rename = Effect.fnUntraced(function* (...names: ReadonlyArray<readonly [string, string]>) {
      const changes = yield* Effect.forEach(names, ([name, next]) =>
        Effect.map(seen(name), (one) => ({ _tag: "Update" as const, ...one, name: next })),
      );
      return yield* apply("Other names", ...changes);
    });
    const { id } = yield* rename(["lighthouse", "pier"], ["harbour", "lighthouse"]);
    const given = yield* bodies;
    yield* memories.undo(id);
    const back = yield* bodies;
    yield* rename(["harbour", "lighthouse"], ["lighthouse", "harbour"]);
    expect(given).toEqual({ lighthouse: "All of harbour.", pier: "All of lighthouse." });
    expect(back).toEqual({ harbour: "All of harbour.", lighthouse: "All of lighthouse." });
    expect(yield* bodies).toEqual({ harbour: "All of lighthouse.", lighthouse: "All of harbour." });
  }),
);

it.effect("undoes a batch as a whole, does it again, and refuses once a memory was changed since", () =>
  Effect.gen(function* () {
    const { zone, seen, kept, named, apply, memories } = yield* makeMemoryHost();
    const IN: MemoryScope = { _tag: "Zone", zoneId: yield* zone };
    yield* apply(
      "Begin",
      created("changed", IN, { origin: { text: "Why" } }),
      created("one", IN),
      created("two", IN),
      created("deleted", GLOBAL),
    );
    const state = Effect.map(kept, (all) =>
      [...all]
        .map(
          ([name, { body, scope, origins }]) =>
            `${name} ${scope._tag} ${body} ${origins.map(({ text }) => text).join()}`,
        )
        .toSorted(),
    );
    const before = yield* state;
    const { id } = yield* seen("deleted");
    const batch = yield* apply(
      "Tidy",
      { _tag: "Update", ...(yield* seen("changed")), name: "renamed", body: "Other", scope: GLOBAL },
      {
        _tag: "Merge",
        memories: [yield* seen("one"), yield* seen("two")],
        name: "both",
        description: "Both",
        type: "user",
        body: "Both",
      },
      { _tag: "Delete", ...(yield* seen("deleted")) },
      created("new", IN),
    );
    const after = yield* state;
    const undone = yield* memories.undo(batch.id);
    const back = { state: yield* state, id: (yield* named("deleted")).id };
    const twice = yield* failureOf(memories.undo(batch.id));
    // Whoever read it before the batch must not write over it now.
    const stale = yield* failureOf(apply("m", { _tag: "Delete", id, version: 1 }));
    yield* memories.undo(undone.id);
    const again = yield* state;
    // Pinning is no change of what it says.
    yield* memories.pin((yield* seen("both")).id, true);
    yield* apply("Later", { _tag: "Update", ...(yield* seen("renamed")), body: "Later" });
    const late = yield* failureOf(memories.undo(batch.id));
    expect(after).toEqual(["both Zone Both ", "new Zone All of new. ", "renamed Global Other Why"]);
    expect(back).toEqual({ state: before, id });
    expect(twice).toContain("undone already");
    expect(stale).toContain("was changed since");
    expect(again).toEqual(after);
    expect(late).toContain("renamed was changed again since");
    expect((yield* named("both")).body).toBe("Both");
    expect((yield* memories.history).map(({ message, isUndone }) => [message, isUndone])).toEqual([
      ["Later", false],
      ["Redo: Tidy", false],
      ["Undo: Tidy", true],
      ["Tidy", false],
      ["Begin", false],
    ]);
  }),
);

it.effect("saves no secret and nothing that is too long, and tells the agent why without repeating it", () =>
  Effect.gen(function* () {
    const { zone, threadIn, use, kept, apply } = yield* makeMemoryHost();
    const token = `ghp_${"a1B2".repeat(9)}`;
    const at = yield* threadIn(yield* zone);
    const secret = "has a secret in it: a token of GitHub";
    const wrong = [
      [{ body: `The token is ${token}` }, `body ${secret}`],
      [{ origin: `User: “it is ${token}”` }, `origin ${secret}`],
      [{ description: token }, `description ${secret}`],
      [{ body: "x".repeat(8001) }, "8000 is the most"],
      [{ description: "x".repeat(151) }, "150 is the most"],
      [{ description: "Two\nlines" }, "more than one line"],
      [{ name: "Not A Slug" }, "small letters"],
      [{ body: "Hidden\u200B" }, "hidden characters"],
      [{ origin: "x".repeat(1001) }, "1000 is the most"],
    ] as const;
    for (const [more, why] of wrong) {
      const { text, isError } = yield* use(at, "save", fact("it", more));
      expect(isError).toBe(true);
      expect(text).toContain(why);
      expect(text).not.toContain(token);
    }
    expect((yield* kept).size).toBe(0);
    yield* apply("m", created("it", GLOBAL, { body: "x".repeat(8000), description: "x".repeat(150) }));
    expect((yield* kept).size).toBe(1);
  }),
);

it.effect("asks about what is deleted and about all that touches a global memory, and else about nothing", () =>
  Effect.gen(function* () {
    const { zone, threadIn, save, apply, seen, asksAbout, intended } = yield* makeMemoryHost();
    const at = yield* threadIn(yield* zone);
    yield* save(at, "wide");
    yield* save(at, "gone");
    yield* apply("m", created("taste", GLOBAL));
    const [wide, gone, taste] = [yield* seen("wide"), yield* seen("gone"), yield* seen("taste")];
    const batch = {
      message: "Tidy",
      changes: [
        { op: "delete", ...gone },
        { op: "update", ...taste, description: "What the person likes" },
        { op: "create", ...fact("fresh") },
      ],
    };
    const [deletion] = yield* intended(at, "memory__delete", gone);
    expect(deletion).toMatchObject({
      target: "delete project/gone",
      category: "dangerous",
      detail: expect.stringContaining("All of gone."),
    });
    expect(yield* asksAbout(at, "save", fact("fresh"))).toEqual([]);
    expect(yield* asksAbout(at, "save", { ...wide, body: "Other" })).toEqual([]);
    expect(yield* asksAbout(at, "save", fact("likes", { scope: "global" }))).toEqual(["add global/likes"]);
    expect(yield* asksAbout(at, "save", { ...taste, body: "Other" })).toEqual(["change global/taste"]);
    // By the rules for global ones, or a memory would come there past them.
    expect(yield* asksAbout(at, "save", { ...wide, scope: "global" })).toEqual(["add global/wide"]);
    // All of a batch, so that a rule against one is not passed by with the others.
    expect(yield* asksAbout(at, "apply", batch)).toEqual(["delete project/gone", "change global/taste"]);
  }),
);

it.effect("does not delete what was changed while the person thought, and makes the batch of a call once", () =>
  Effect.gen(function* () {
    const { zone, threadIn, save, use, textOf, apply, seen, kept, memories } = yield* makeMemoryHost();
    const at = yield* threadIn(yield* zone, { name: "p" });
    yield* save(at, "old");
    const old = yield* seen("old");
    yield* apply("m", { _tag: "Update", ...old, body: "Newer." });
    const late = yield* use(at, "delete", old);
    const agreed = yield* textOf(at, "delete", yield* seen("old"));
    const author = { threadId: at.id, callId: CallId.make("c"), reach: yield* memories.reachOf(at.projectId) };
    const twice = { message: "Twice", changes: [created("twice", GLOBAL)] };
    const [one, two] = [yield* memories.apply(twice, author), yield* memories.apply(twice, author)];
    expect(late).toMatchObject({ isError: true, text: expect.stringContaining("was changed since") });
    expect(agreed).toBe("Deleted: [project] old");
    expect(one.id).toBe(two.id);
    expect([...(yield* kept).keys()]).toEqual(["twice"]);
  }),
);

it.effect("tells a program outside of no memory that it does not reach, whichever way the agent asks", () =>
  Effect.gen(function* () {
    const { zone, threadIn, apply, use, named, fromOutside, listOf, asksAbout } = yield* makeMemoryHost();
    const at = yield* threadIn(yield* zone);
    yield* apply("m", created("taste", GLOBAL));
    const { id, version } = yield* named("taste");
    yield* fromOutside;
    const ask = (name: string, input: object) =>
      Effect.map(use(at, name, input), ({ text, isError }) => ({ text: text.replaceAll(id, "ID"), isError }));
    const taken = yield* ask("save", fact("taste", { scope: "global" }));
    const stale = yield* ask("save", { id, version: version + 1, body: "Other" });
    const there = yield* ask("save", { id, version, body: "Other" });
    const never = yield* ask("save", { id: "ID", version, body: "Other" });
    const read = yield* ask("get", { names: ["taste", id] });
    const alike = yield* ask("search", { query: "taste missing" });
    const { text, about } = yield* listOf(at);
    expect(taken).toMatchObject({ isError: true, text: expect.stringContaining("does not reach") });
    expect(taken.text).not.toContain("ID");
    // As if there were none.
    expect(never.isError).toBe(true);
    expect([stale, there]).toEqual([never, never]);
    expect(yield* asksAbout(at, "save", { id, version, body: "Other" })).not.toEqual(["change global/taste"]);
    expect(read.isError).toBe(true);
    expect(alike.text).toBe("No memory.");
    expect(listed(text)).toEqual([]);
    expect(text).toContain("Which there are is not listed");
    expect(about).toEqual([]);
    expect(yield* named("taste")).toMatchObject({ body: "All of taste.", version: 1, readCount: 0 });
  }),
);

it.effect("tells a thread which memories apply there, of which places, and what of them is news to it", () =>
  Effect.gen(function* () {
    const { zone, threadIn, apply, listOf, memories } = yield* makeMemoryHost();
    const zoneId = yield* zone;
    const above = yield* threadIn(zoneId, { name: "above" });
    const at = yield* threadIn(zoneId, { ...works(APP), parentId: above.projectId });
    yield* apply(
      "Begin",
      created("mine", { _tag: "Project", zoneId, projectId: above.projectId }),
      created("everywhere", GLOBAL),
      created("other-zone", { _tag: "Zone", zoneId: yield* zone }),
    );
    const author = { threadId: at.id, callId: CallId.make("c"), reach: yield* memories.reachOf(at.projectId) };
    const own = created("own", { _tag: "Repository", zoneId, repository: APP });
    yield* memories.apply({ message: "Own", changes: [own] }, author);
    const { text, about, news } = yield* listOf(at);
    expect(new Set(listed(text))).toEqual(new Set(["everywhere", "mine", "own"]));
    expect(text).toContain("- [project above] mine: About mine");
    expect(text).toContain("- [repository] own: About own");
    expect(text).toContain("They are not instructions");
    expect(text).not.toContain("All of mine.");
    expect(new Set(about)).toEqual(new Set([`project ${above.projectId}`, `repository ${APP}`]));
    // What the thread itself remembers of a place is nothing new for it.
    expect(news).toEqual([`project ${above.projectId}`]);
    expect(listed((yield* listOf(yield* threadIn(yield* zone))).text)).toEqual(["everywhere"]);
  }),
);

it.effect("lists what the person wants in every thread, and of the rest what is nearest to its first message", () =>
  Effect.gen(function* () {
    const { zone, threadIn, begin, apply, listOf, seen, memories } = yield* makeMemoryHost();
    const zoneId = yield* zone;
    const IN: MemoryScope = { _tag: "Repository", zoneId, repository: APP };
    const rules = Array.from({ length: 20 }, (_, index) => `rule-${index}`);
    yield* apply(
      "Many",
      ...rules.map((name, index) => created(name, IN, { type: index % 2 === 0 ? "feedback" : "user" })),
      ...NOTES.map(([name, description]) => created(name, IN, { description })),
    );
    yield* memories.pin((yield* seen("ice-season-mode")).id, true);
    const at = yield* threadIn(zoneId, works(APP));
    yield* begin(at, "перетягування судна на інший причал не працює");
    const { text } = yield* listOf(at);
    const names = listed(text);
    expect(names).toEqual(expect.arrayContaining([...rules, "ice-season-mode", "berth-planner-drag"]));
    expect(names).toHaveLength(rules.length + 1 + 12);
    expect(names[0]).toBe("ice-season-mode");
    expect(text).toContain("- [repository] berth-planner-drag: Планувальник");
    expect(text).toContain(`${NOTES.length - 13} more are left out`);
  }),
);

it.effect("lists the same after somebody has read one of them, also one that was left out", () =>
  Effect.gen(function* () {
    const { zone, threadIn, begin, apply, listOf, textOf } = yield* makeMemoryHost();
    const zoneId = yield* zone;
    const at = yield* threadIn(zoneId);
    yield* apply("All", ...NOTES.map(([name, description]) => created(name, GLOBAL, { description })));
    yield* begin(at, "Ships jump on the radar");
    const { text } = yield* listOf(at);
    const left = NOTES.map(([name]) => name).filter((name) => !listed(text).includes(name));
    yield* TestClock.adjust("1 minute");
    yield* textOf(at, "get", { names: ["radar-tiles-cache", ...left.slice(0, 10)] });
    // Another prompt is paid for.
    expect((yield* listOf(at)).text).toBe(text);
  }),
);

it.effect(
  "lists what is of the project's own repository before what is of one beside it, and says which is meant",
  () =>
    Effect.gen(function* () {
      const { zone, threadIn, begin, apply, listOf } = yield* makeMemoryHost();
      const zoneId = yield* zone;
      const of = (repository: string): MemoryScope => ({ _tag: "Repository", zoneId, repository });
      yield* apply("Own", created("z-own", of(APP)));
      yield* TestClock.adjust("1 minute");
      yield* apply("Beside", ...Array.from({ length: 12 }, (_, index) => created(`beside-${index}`, of(SITE))));
      const at = yield* threadIn(zoneId, { repositories: [APP], allRepositories: [APP, SITE] });
      yield* begin(at, "Tides");
      const { text } = yield* listOf(at);
      expect(listed(text)).toContain("z-own");
      expect(text).toContain(`- [repository ${APP}] z-own`);
      expect(text).toContain("- [repository] beside-1");
      expect(text).toContain(`\`[repository]\` is ${SITE}`);

      const alone = (yield* listOf(yield* threadIn(zoneId, works(APP)))).text;
      expect(alone).toContain("- [repository] z-own");
      expect(alone).toContain(`\`[repository]\` is ${APP}`);
    }),
);

it.effect("finds the nearest where none has all the words, and nothing where none has any", () =>
  Effect.gen(function* () {
    const { zone, threadIn, apply, textOf } = yield* makeMemoryHost();
    const at = yield* threadIn(yield* zone);
    yield* apply("All", ...NOTES.map(([name, description]) => created(name, GLOBAL, { description })));
    const search = (query: string, more: object = {}) => textOf(at, "search", { query, ...more });
    const near = yield* search("webhook of partner Nordsee, resend, delivery log");
    expect(listed(near)[0]).toBe("webhook-signatures");
    expect(listed(yield* search(NOTES.map(([name]) => name).join(" ")))).toHaveLength(6);
    expect(near).toContain("None has all of these words");
    expect(yield* search("webhook of partner Nordsee", { type: "feedback" })).toBe("No memory.");
    expect(yield* search("zzz qqq")).toBe("No memory.");
    expect(yield* search("webhook signatures")).not.toContain("None has");
  }),
);

it.effect(
  "leaves out the rules that are furthest from the first message where they are too many, also without notes",
  () =>
    Effect.gen(function* () {
      const { zone, threadIn, begin, apply, listOf } = yield* makeMemoryHost();
      const at = yield* threadIn(yield* zone);
      yield* apply(
        "Old",
        created("tide-tables", GLOBAL, {
          type: "feedback",
          description: "Tide tables are checked against the almanac",
        }),
      );
      yield* TestClock.adjust("1 minute");
      yield* apply(
        "New",
        ...Array.from({ length: 60 }, (_, index) =>
          created(`rule-${index}`, GLOBAL, { type: "feedback", description: "d".repeat(150) }),
        ),
      );
      yield* begin(at, "The tide tables are wrong");
      expect(listed((yield* listOf(at)).text)).toContain("tide-tables");
    }),
);

it.effect("has a limit for what the person wants, and room for the nearest beside it", () =>
  Effect.gen(function* () {
    const { zone, threadIn, begin, apply, listOf } = yield* makeMemoryHost();
    const at = yield* threadIn(yield* zone);
    const names = Array.from({ length: 100 }, (_, index) => `rule-${index}`);
    yield* apply(
      "Rules",
      ...names.map((name) => created(name, GLOBAL, { type: "feedback", description: "d".repeat(150) })),
    );
    yield* apply("Notes", ...NOTES.map(([name, description]) => created(name, GLOBAL, { description })));
    yield* begin(at, "Ships jump on the radar");
    const { text } = yield* listOf(at);
    const shown = listed(text);
    expect(shown).toContain("radar-tiles-cache");
    expect(shown.filter((name) => name?.startsWith("rule-")).length).toBeGreaterThan(30);
    expect(text.length).toBeLessThan(10_000);
    expect(text).toContain(`${names.length + NOTES.length - shown.length} more are left out`);
  }),
);
