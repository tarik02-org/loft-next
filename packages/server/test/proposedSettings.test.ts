// @module-tag database
import { EngineId } from "@loft/domain/Engine";
import { ModelId } from "@loft/domain/Model";
import type { ProjectId } from "@loft/domain/Project";
import type { LevelId } from "@loft/domain/LevelId";
import { waitUntil } from "@loft/domain/testing/waiting";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { forFile } from "./support/forFile.ts";
import { makeOutside, message } from "./support/kits/outsideKit.ts";
import { call, resultOf } from "./support/plain.ts";

// An agent proposes a change to settings. Only the person who is signed in makes it, and just as the card had it.

const { owner, server, token } = await forFile(makeOutside);
const SETTLE = "loft:settings/general/part:settle";
const WHY = "Your threads settle while you are away";
const NEW_THREADS = "loft:settings/general/part:newThreads";
const CALM = {
  name: "Slow and careful",
  engine: EngineId.make("pi"),
  model: ModelId.make("demo/echo"),
  effort: null,
  compactAt: null,
  maxSteps: null,
  options: {},
};
const proposal = { setting: SETTLE, value: 14, place: "project", why: WHY };

const asAgent = Effect.fnUntraced(function* (
  tool: string,
  input: object,
  level: LevelId = "full",
  parentId: ProjectId | null = null,
) {
  const { id: threadId, projectId } = yield* owner["threads.start"]({
    place: { parentId, environmentIds: [] },
    model: ModelId.make("demo/echo"),
    effort: null,
    level,
    message: message(call("codemode", { code: `return await tools.${tool}(${JSON.stringify(input)})` })),
  });
  const heard = owner["threads.turns"]({ threadId, before: 1000 }).pipe(
    // Turns have the agent's work in brief.
    Effect.flatMap(({ turns }) =>
      owner["threads.heads"]({
        threadId,
        positions: turns.flatMap(({ items }) => items.map(({ position }) => position)),
      }),
    ),
    Effect.map((items) => resultOf(items)?.text ?? ""),
    waitUntil("what the agent hears", (said) => said !== ""),
  );
  return { threadId, projectId, heard };
});

const proposing = Effect.fnUntraced(function* (input: object = proposal, level?: LevelId) {
  const agent = yield* asAgent("propose_setting", input, level);
  const all = owner["requests.ofThread"]({ threadId: agent.threadId });
  const [request] = yield* all.pipe(waitUntil("a card", (found) => found.length > 0));
  const { id: requestId, ask } = yield* Effect.fromNullishOr(request);
  if (ask._tag !== "Change") {
    return yield* Effect.die(new Error("Another card"));
  }
  const at = { _tag: "Project", projectId: agent.projectId } as const;
  return {
    ...agent,
    at,
    ask,
    requestId,
    accept: (where: (typeof ask.places)[number]["at"] = at) =>
      owner["requests.answer"]({ requestId, answer: { _tag: "Changed", at: where } }),
    answer: Effect.map(all, ([one]) => one?.answer),
    said: Effect.map(
      owner["projects.list"](),
      (projects) => projects.find(({ id }) => id === agent.projectId)?.settings,
    ),
  };
});

it.live("asks the person at every level, writes what the card showed, and takes it back", () =>
  Effect.gen(function* () {
    const { ask, accept, heard, said, answer, requestId, at } = yield* proposing();
    expect(ask).toMatchObject({
      of: { title: "Settle automatically", value: "14 days", change: { settleAfterDays: 14 } },
      why: WHY,
    });
    expect(ask.places.map((place) => [place.at._tag, place.value, place.source])).toEqual([
      ["Project", "7 days", null],
      ["Zone", "7 days", null],
      ["Everywhere", "7 days", null],
    ]);
    expect(yield* said).toEqual({});

    yield* accept();
    expect(yield* said).toEqual({ settleAfterDays: 14 });
    expect(yield* heard).toContain("is now 14 days");
    // The answer to the first may have been lost on its way.
    yield* accept();

    yield* owner["requests.undo"]({ requestId });
    yield* owner["requests.undo"]({ requestId });
    expect(yield* said).toEqual({});
    expect(yield* answer).toEqual({ _tag: "Changed", at, isUndone: true });
  }),
);

it.live("changes it where the person chose, and leaves what was changed since", () =>
  Effect.gen(function* () {
    const { ask, accept, said, requestId } = yield* proposing();
    const zone = yield* Effect.fromNullishOr(ask.places.find(({ at }) => at._tag === "Zone"));
    const ofZone = Effect.map(owner["zones.list"](), ([one]) => one);
    yield* accept(zone.at);
    expect(yield* said).toEqual({});
    const { id, settings } = yield* Effect.flatMap(ofZone, Effect.fromNullishOr);
    expect(settings).toEqual({ settleAfterDays: 14 });

    yield* owner["zones.update"]({ zoneId: id, settings: { settleAfterDays: 3 } });
    expect(yield* Effect.flip(owner["requests.undo"]({ requestId }))).toMatchObject({ _tag: "Rejected" });
    expect((yield* ofZone)?.settings).toEqual({ settleAfterDays: 3 });
    yield* owner["zones.update"]({ zoneId: id, settings: { settleAfterDays: null } });
  }),
);

it.live("writes nothing once the place, or one above it, says something else", () =>
  Effect.gen(function* () {
    for (const change of ["own", "above"] as const) {
      const { projectId, accept, said, heard, answer, at } = yield* proposing();
      yield* change === "own"
        ? owner["projects.configure"]({ projectId, settings: { settleAfterDays: 2 } })
        : owner["settings.change"]({ settleAfterDays: 2 });
      yield* accept();
      expect(yield* said).toEqual(change === "own" ? { settleAfterDays: 2 } : {});
      expect(yield* answer).toEqual({ _tag: "Outdated", at });
      expect(yield* heard).toContain("nothing was written");
    }
    yield* owner["settings.change"]({ settleAfterDays: null });
  }),
);

it.live("writes nothing where it would not count any more", () =>
  Effect.gen(function* () {
    const preset = yield* owner["presets.create"]({
      name: "Loud",
      description: "",
      mode: "default",
      priority: 0,
      holds: [{ _tag: "Everywhere" }],
      settings: { isQuiet: true },
    });
    const muted = yield* proposing({ ...proposal, setting: "loft:settings/general/part:quiet", value: false });
    const { id: presetId, ...same } = preset;
    yield* owner["presets.update"]({ ...same, presetId, mode: "enforced" });
    yield* muted.accept();
    expect([yield* muted.said, (yield* muted.answer)?._tag]).toEqual([{}, "Outdated"]);
    yield* owner["presets.remove"]({ presetId });

    const profile = yield* owner["profiles.create"]({ profile: CALM });
    const chosen = yield* proposing({ ...proposal, setting: NEW_THREADS, value: undefined, profile: CALM.name });
    yield* owner["profiles.remove"]({ profileId: profile.id });
    yield* chosen.accept();
    expect([yield* chosen.said, (yield* chosen.answer)?._tag]).toEqual([{}, "Outdated"]);
  }),
);

it.live("keeps a profile, and what it is called, where it can be chosen", () =>
  Effect.gen(function* () {
    const [zone] = yield* owner["zones.list"]();
    const { id: zoneId } = yield* Effect.fromNullishOr(zone);
    const profile = yield* owner["profiles.create"]({
      profile: { ...CALM, zones: { _tag: "Only", zoneIds: [zoneId] } },
    });
    const { ask } = yield* proposing({ ...proposal, setting: NEW_THREADS, value: undefined, profile: CALM.name });
    expect(ask.places.map(({ at }) => at._tag)).toEqual(["Project", "Zone"]);

    const other = yield* owner["zones.create"]({ name: "Quay", settings: {} });
    const { id: parentId } = yield* owner["projects.create"]({
      parentId: null,
      name: "Pier",
      zoneId: other.id,
      settings: {},
    });
    yield* owner["settings.change"]({ model: { profile: profile.id } });
    const { heard } = yield* asAgent("find_settings", { words: "new threads" }, "full", parentId);
    expect(yield* heard).toContain("loft:settings/general/part:newThreads");
    expect(yield* heard).not.toContain(CALM.name);
    yield* owner["settings.change"]({ model: null });
    yield* owner["profiles.remove"]({ profileId: profile.id });
  }),
);

it.live("takes a yes from nobody but who is signed in", () =>
  Effect.gen(function* () {
    const program = yield* server.loft((yield* token(null)).bearer);
    const { requestId, said, at, answer, heard } = yield* proposing();
    for (const given of [{ _tag: "Changed", at }, { _tag: "Approved" }, { _tag: "Declined" }] as const) {
      yield* Effect.flip(program["requests.answer"]({ requestId, answer: given }));
    }
    for (const given of [{ _tag: "Approved" }, { _tag: "Outdated", at }] as const) {
      yield* Effect.flip(owner["requests.answer"]({ requestId, answer: given }));
    }
    expect([yield* said, yield* answer]).toEqual([{}, null]);

    yield* owner["requests.answer"]({ requestId, answer: { _tag: "Declined", note: "Ask me in May" } });
    expect(yield* heard).toContain("Ask me in May");
    expect(yield* said).toEqual({});

    const other = yield* proposing();
    yield* other.accept();
    yield* Effect.flip(program["requests.undo"]({ requestId: other.requestId }));
    expect(yield* other.said).toEqual({ settleAfterDays: 14 });
  }),
);

it.live("proposes nothing that only the person changes, that is so already, or that could not count", () =>
  Effect.gen(function* () {
    const preset = yield* owner["presets.create"]({
      name: "Calm",
      description: "",
      mode: "enforced",
      priority: 0,
      holds: [{ _tag: "Everywhere" }],
      settings: { isQuiet: true },
    });
    for (const [input, why] of [
      [{ setting: "loft:settings/permissions/part:level", value: "full" }, "You can't propose a change to this"],
      [{ value: 7 }, "already"],
      [{ value: 7.5 }, "takes a whole number of days"],
      [{ setting: "loft:settings/general/part:quiet", value: false }, "decides it"],
    ] as const) {
      const { threadId, heard } = yield* asAgent("propose_setting", { ...proposal, ...input });
      expect(yield* heard).toContain(why);
      expect(yield* owner["requests.ofThread"]({ threadId })).toEqual([]);
    }
    yield* owner["presets.remove"]({ presetId: preset.id });
  }),
);

it.live("finds a setting by words, and reads what a link leads to as far as the agent reaches", () =>
  Effect.gen(function* () {
    yield* owner["settings.change"]({ settleAfterDays: 30 });
    const found = yield* asAgent("find_settings", { words: "settle automatically" });
    expect((yield* found.heard).split("\n")[0]).toContain(`[@Settle automatically](${SETTLE})`);
    expect(yield* found.heard).toContain("Now: 30 days, from Everywhere.");

    const other = yield* owner["zones.create"]({ name: "Elsewhere", settings: {} });
    for (const [link, says] of [
      [SETTLE, "Now: 30 days, from Everywhere."],
      [`loft:settings/zone/${other.id}/general/part:settle`, "gone, or in a zone"],
    ] as const) {
      expect(yield* (yield* asAgent("read_mention", { link })).heard).toContain(says);
    }
    yield* owner["settings.change"]({ settleAfterDays: null });
  }),
);

it.live("links to where the value is that it tells, and to pages by their names", () =>
  Effect.gen(function* () {
    const [zone] = yield* owner["zones.list"]();
    const { id: zoneId } = yield* Effect.fromNullishOr(zone);
    const preset = yield* owner["presets.create"]({
      name: "Long",
      description: "",
      mode: "default",
      priority: 0,
      holds: [{ _tag: "Zone", zoneId }],
      settings: { settleAfterDays: 30 },
    });
    const found = yield* asAgent("find_settings", { words: "settle automatically" });
    const [line = ""] = (yield* found.heard).split("\n");
    expect(line).toContain(`loft:settings/project/${found.projectId}/general/part:settle`);
    expect(line).toContain("Now: 30 days");
    yield* owner["presets.remove"]({ presetId: preset.id });

    for (const [words, link] of [
      ["Keychain", "[@Keychain](loft:settings/keychain)"],
      ["permission level", "(loft:settings/permissions/part:level)"],
    ] as const) {
      expect(yield* (yield* asAgent("find_settings", { words })).heard).toContain(link);
    }
  }),
);
