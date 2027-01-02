import type { Grant, Limits } from "@loft/domain/Auth";
import { TokenId } from "@loft/domain/Auth";
import { CredentialRef } from "@loft/domain/Credential";
import { levelNamed } from "@loft/domain/Level";
import type { LevelId } from "@loft/domain/LevelId";
import { MayAskId } from "@loft/domain/MayAsk";
import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";

import type { Intended } from "../src/access/Access.ts";
import { wentOn } from "../src/access/unanswered.ts";
import { levelParties, REPORTED, withLimitOf } from "../src/history/Mark.ts";
import type { Party } from "../src/history/Mark.ts";
import { asking, comesTo, makeAccessHere, outcome } from "./support/kits/accessHere.ts";
import type { AccessHere } from "./support/kits/accessHere.ts";
import { approved, inProject } from "./support/longer.ts";
import { ofCredential, ofOwn, ofTool } from "./support/policies.ts";

// What an agent may do while somebody outside has a hand in it. Which level holds where is in `grants.test.ts`.

const KEY = CredentialRef.make("loft/deploy-key");
const USE: Intended = { kind: "credential.use", target: KEY, detail: "make deploy" };
const RUN: Intended = { kind: "command.run", target: "nimbus", detail: "ls", place: { isWholeComputer: false } };
const START: Intended = { kind: "thread.start", target: "Harbour", detail: "More" };
const PROJECT: Intended = { kind: "project.start", target: "Pier", detail: "Go" };
const BOIL: Intended = {
  kind: "tool.call",
  target: "kettle/boil",
  detail: "Tea",
  of: { tool: "kettle/boil", category: "dangerous" },
};

const SANDBOX: Intended = { kind: "environment.create", target: "node", detail: "To run the tests" };
const EQUIP: Intended = { kind: "environment.attach", target: "nimbus", detail: "To look" };

const inProjects = (level: LevelId, ...projectIds: ReadonlyArray<ProjectId>): Grant => ({
  level,
  reach: { _tag: "Projects", projectIds },
});
const everywhere = (level: LevelId): Grant => ({ level, reach: { _tag: "Everywhere" } });

/** Two projects in a zone, and a thread in the first one. */
const harbour = Effect.gen(function* () {
  const here = yield* makeAccessHere();
  const zoneId = yield* here.zone;
  const [projectId, pier] = [yield* here.project({ zoneId }), yield* here.project({ zoneId })];
  return { here, zoneId, projectId, pier, id: yield* here.thread(projectId, { isAtWork: true }) };
});
/** Has an access with these limits write to a thread. */
const writtenTo = Effect.fnUntraced(function* (here: AccessHere, id: ThreadId, limits: Limits | null) {
  const who = yield* here.outsider(limits);
  yield* here.isWrittenTo(id, who);
  return who;
});
const levelsOf = ({ ceilings }: AccessHere, threadId: ThreadId) =>
  Effect.map(ceilings.levels({ threadId }), (levels) => levels.map(({ name }) => name));
/** What is in reach, and where of that it does more than read. */
const reachOf = Effect.fnUntraced(function* ({ ceilings }: AccessHere, threadId: ThreadId) {
  const ceiling = yield* Effect.flatMap(ceilings.of({ threadId }), Effect.fromNullishOr);
  return {
    reads: (yield* ceiling.projects).map(({ id }) => id),
    acts: (yield* ceiling.acting).map(({ id }) => id),
    programs: ceiling.programs,
  };
});

it.effect("goes no further than the access that wrote, and as before once the person writes again", () =>
  Effect.gen(function* () {
    const { here, projectId, id } = yield* harbour;
    yield* writtenTo(here, id, [inProjects("read", projectId)]);
    expect(yield* levelsOf(here, id)).toEqual(["Standard", "Read only"]);
    for (const action of [START, PROJECT]) {
      expect(yield* comesTo(here, id, action)).toContain("(Read only) does not allow this");
    }
    expect(yield* here.access.check({ threadId: id, callId: yield* here.call }, RUN)).toEqual({ inSandbox: true });
    yield* here.isWrittenTo(id);
    expect(yield* here.ceilings.of({ threadId: id })).toBeUndefined();
    expect(yield* comesTo(here, id, START)).toBe("may");
  }),
);

it.effect("goes no further than its own thread does, whatever the access may", () =>
  Effect.gen(function* () {
    const { here, projectId, id } = yield* harbour;
    yield* writtenTo(here, id, [inProjects("full", projectId)]);
    yield* here.setLevel(levelNamed([], "read"), id);
    expect(yield* comesTo(here, id, START)).toContain("(Read only) does not allow this");
  }),
);

it.effect("goes by the limits that an access has now, and by none of its own once it is gone", () =>
  Effect.gen(function* () {
    const { here, projectId, id } = yield* harbour;
    const who = yield* writtenTo(here, id, [inProjects("work", projectId)]);
    expect(yield* comesTo(here, id, START)).toBe("may");
    yield* here.changeLimits(who, [inProjects("read", projectId)]);
    expect(yield* comesTo(here, id, START)).toContain("(Read only) does not allow this");
    yield* here.changeLimits(who, [inProjects("work", projectId)]);
    expect(yield* comesTo(here, id, START)).toBe("may");
    yield* here.removeAccess(who);
    expect(yield* comesTo(here, id, START)).toContain("(Read only) does not allow this");
    expect(yield* reachOf(here, id)).toMatchObject({ reads: [], acts: [] });
  }),
);

it.effect("asks on Full access before it looks beyond the family, as soon as anybody else has a hand in it", () =>
  Effect.gen(function* () {
    const { here, id } = yield* harbour;
    yield* here.setLevel(levelNamed([], "full"), id);
    const who = yield* here.outsider([everywhere("full")]);
    const unlimited = yield* here.outsider(null);
    const lower = levelParties(["work"], "full", { threadId: id, at: 1 }) ?? [];
    for (const mark of [[who], [unlimited], withLimitOf([who], who.id, true) ?? [], REPORTED, lower]) {
      yield* here.isWrittenTo(id, ...mark);
      for (const kind of ["thread.search", "thread.read"] as const) {
        const { came } = yield* asking(here, id, { kind, target: "Pier", detail: "tides" });
        expect(came).toContain("declined");
      }
    }
    yield* here.isWrittenTo(id);
    expect(yield* comesTo(here, id, { kind: "thread.read", target: "Pier", detail: "tides" })).toBe("may");
  }),
);

it.effect("reads all that its access reaches, and does something only where that may itself", () =>
  Effect.gen(function* () {
    const { here, projectId, pier, id } = yield* harbour;
    yield* writtenTo(here, id, [everywhere("read"), inProjects("work", projectId)]);
    expect(yield* reachOf(here, id)).toEqual({ reads: [projectId, pier], acts: [projectId], programs: ["Watchtower"] });
    yield* writtenTo(here, id, [inProjects("work", projectId)]);
    expect(yield* reachOf(here, id)).toMatchObject({ reads: [projectId], acts: [projectId] });
  }),
);

it.effect("reaches of two only what both reach, and says of each who it is", () =>
  Effect.gen(function* () {
    const { here, projectId, pier, id } = yield* harbour;
    const wide = yield* here.outsider([inProjects("work", projectId, pier)], "Wide");
    const narrow = yield* here.outsider([inProjects("ask", projectId)], "Narrow");
    yield* here.isWrittenTo(id, wide, narrow);
    expect(yield* reachOf(here, id)).toEqual({ reads: [projectId], acts: [projectId], programs: ["Wide", "Narrow"] });
    expect(yield* levelsOf(here, id)).toEqual(["Standard", "Ask first"]);
    const { request } = yield* asking(here, id, RUN);
    expect(request.programs).toEqual(["Wide", "Narrow"]);
  }),
);

it.effect("tells of a thread in reach nothing of others that are not", () =>
  Effect.gen(function* () {
    const { here, projectId, pier, id } = yield* harbour;
    yield* writtenTo(here, id, [inProjects("read", projectId)]);
    const ceiling = yield* Effect.flatMap(here.ceilings.of({ threadId: id }), Effect.fromNullishOr);
    const [mine, theirs] = [yield* here.thread(projectId), yield* here.thread(pier)];
    const told = yield* ceiling.threads(yield* here.threadsFrom([mine, theirs], theirs));
    expect(told).toMatchObject([{ id: mine, startedBy: null }]);
    const inside = yield* ceiling.threads(yield* here.threadsFrom([mine], id));
    expect(inside).toMatchObject([{ id: mine, startedBy: { threadId: id } }]);
  }),
);

it.effect("asks the person for a credential that they gave, by the name of the program, whatever was allowed", () =>
  Effect.gen(function* () {
    const { here, zoneId, projectId, id } = yield* harbour;
    yield* here.give(id, KEY);
    expect(yield* comesTo(here, id, USE)).toBe("may");
    // Also where the program may go as far as they have it work.
    for (const level of ["colleague", "work"] as const) {
      yield* writtenTo(here, id, [inProjects(level, projectId)]);
      const first = yield* asking(here, id, USE, () => Effect.succeed({ _tag: "Approved" }));
      expect(first).toMatchObject({ came: "may", request: { programs: ["Watchtower"] } });
      // That was for this once.
      expect((yield* asking(here, id, USE)).came).toContain("declined");
    }
    yield* here.say({ _tag: "Zone", zoneId }, ofCredential(KEY, "never"));
    expect(yield* comesTo(here, id, USE)).toContain("settings do not allow this");
  }),
);

it.effect("asks for one with an older access that has no limits too, which reaches all else as a program does", () =>
  Effect.gen(function* () {
    const { here, zoneId, projectId, pier, id } = yield* harbour;
    yield* here.say({ _tag: "Zone", zoneId }, ofTool("kettle/boil", "allow"));
    yield* here.give(id, KEY);
    yield* writtenTo(here, id, null);
    expect((yield* asking(here, id, USE)).request.programs).toEqual(["Watchtower"]);
    expect(yield* reachOf(here, id)).toMatchObject({ reads: [projectId, pier], acts: [projectId, pier] });
    expect(yield* comesTo(here, id, { ...RUN, place: { isWholeComputer: true } })).toBe("may");
    // Whatever is allowed for the person.
    expect((yield* asking(here, id, BOIL)).came).toContain("declined");
  }),
);

it.effect("counts nothing that the person allowed by hand, and all that they said never happens", () =>
  Effect.gen(function* () {
    const { here, projectId, id } = yield* harbour;
    const forGood = { place: inProject(projectId) };
    yield* asking(here, id, PROJECT, (request) => approved(request, forGood));
    expect(yield* comesTo(here, id, PROJECT)).toBe("may");
    yield* asking(here, id, BOIL, (request) =>
      Effect.map(approved(request, forGood), (answer) => ({ ...answer, _tag: "Declined" }) as const),
    );
    yield* writtenTo(here, id, [inProjects("work", projectId)]);
    expect((yield* asking(here, id, PROJECT)).request.programs).toEqual(["Watchtower"]);
    expect(yield* comesTo(here, id, BOIL)).toContain("do not allow this");
  }),
);

it.effect("works as for the person once their limit is taken off, but does nothing that never happens", () =>
  Effect.gen(function* () {
    const { here, projectId, id } = yield* harbour;
    yield* here.give(id, KEY);
    const [taken, other] = [
      yield* here.outsider([inProjects("read", projectId)], "Taken"),
      yield* here.outsider([inProjects("ask", projectId)], "Other"),
    ];
    const free = { ...taken, isLifted: true } as const;
    yield* here.isWrittenTo(id, free, other);
    expect(yield* levelsOf(here, id)).toEqual(["Standard", "Ask first"]);
    expect((yield* asking(here, id, START)).request.programs).toEqual(["Other"]);
    yield* here.isWrittenTo(id, free);
    expect(yield* here.ceilings.of({ threadId: id })).toBeUndefined();
    expect(yield* comesTo(here, id, START)).toBe("may");
    expect(yield* comesTo(here, id, USE)).toBe("may");
    // What is allowed for longer holds from then on.
    expect((yield* asking(here, id, BOIL, (request) => approved(request))).came).toBe("may");
    expect(yield* comesTo(here, id, BOIL)).toBe("may");
    yield* here.say({ _tag: "Project", projectId }, ofTool("kettle/boil", "never"));
    expect(yield* comesTo(here, id, BOIL)).toContain("do not allow this");
  }),
);

it.effect("lets nothing be allowed for longer that somebody else has the agent do", () =>
  Effect.gen(function* () {
    const { here, projectId, id } = yield* harbour;
    yield* writtenTo(here, id, [inProjects("work", projectId)]);
    const waiting = yield* here.check(id, BOIL);
    const [request] = yield* here.asked(id);
    const longer = yield* approved(yield* Effect.fromNullishOr(request));
    expect(yield* Effect.flip(here.answer(request, longer))).toMatchObject({
      _tag: "Rejected",
      reason: { _tag: "Invalid" },
    });
    yield* here.asked(id);
    expect(waiting.pollUnsafe()).toBeUndefined();
    yield* here.answer(request, { _tag: "Declined" });
    expect(yield* here.byHand.list).toEqual([]);
  }),
);

it.effect(
  "goes no further through another thread than that one's level goes, and its person's word is free of it",
  () =>
    Effect.gen(function* () {
      const { here, id } = yield* harbour;
      yield* here.setLevel(levelNamed([], "full"), id);
      yield* here.isWrittenTo(id, ...(levelParties(["read"], "full", { threadId: id, at: 1 }) ?? []));
      expect(yield* levelsOf(here, id)).toEqual(["Full access", "Read only"]);
      expect(yield* comesTo(here, id, START)).toContain("(Read only) does not allow this");
      // Nobody outside has a hand in that.
      expect(yield* here.ceilings.of({ threadId: id })).toBeUndefined();
      yield* here.isWrittenTo(id);
      expect(yield* comesTo(here, id, START)).toBe("may");
      const of = { threadId: id, at: 1 };
      expect([levelParties(["full"], "work", of), levelParties(["work"], "work", of)]).toEqual([null, null]);
    }),
);

it.effect("holds somebody who wrote in a service to what was said there, and not to an access", () =>
  Effect.gen(function* () {
    const { here, projectId, id } = yield* harbour;
    const anna: Party = {
      id: TokenId.make("person:anna"),
      name: "Anna",
      person: {
        who: { service: "quay", place: "harbour", id: "7", name: "Anna" },
        limits: [inProjects("ask", projectId)],
      },
    };
    yield* here.isWrittenTo(id, anna);
    expect((yield* asking(here, id, RUN)).request.programs).toEqual(["Anna"]);
  }),
);

it.effect("has what the person lets somebody ask for take the place of a yes to their level, and of nothing else", () =>
  Effect.gen(function* () {
    const { here, projectId, id } = yield* harbour;
    const anna: Party = {
      id: TokenId.make("person:anna"),
      name: "Anna",
      person: {
        who: { service: "quay", place: "harbour", id: "7", name: "Anna" },
        limits: [inProjects("colleague", projectId)],
      },
    };
    const asked = {
      mayAskId: MayAskId.make("00000000-0000-4000-8000-000000000001"),
      words: "tea",
      name: "Anna",
      message: { threadId: id, position: 1 },
    };
    const parts: Array<ReadonlyArray<string>> = [];
    yield* here.letsOthers((one) => {
      parts.push(one.parts.map(({ kind }) => kind));
      return asked;
    });
    yield* here.isWrittenTo(id, anna);
    expect(yield* comesTo(here, id, BOIL)).toBe("may");
    expect((yield* here.requests.ofThread(id))[0]).toMatchObject({
      programs: ["Anna"],
      answer: { _tag: "Approved", approver: { name: "The judge", asked } },
    });
    expect(parts).toEqual([["tool.call"]]);
    yield* asking(here, id, { kind: "thread.escalate", target: "Pier", detail: "Go on" });
    expect(parts).toEqual([["tool.call"]]);
    // It is for that once, and the level is as it was.
    yield* here.letsOthers(() => undefined);
    yield* asking(here, id, BOIL);

    yield* here.letsOthers(() => asked);
    const held = yield* here.thread(projectId, { isAtWork: true });
    yield* here.isWrittenTo(held, anna);
    yield* here.say({ _tag: "Project", projectId }, ofTool("kettle/boil", "always"));
    yield* asking(here, held, BOIL);
    yield* here.say({ _tag: "Project", projectId }, ofTool("kettle/boil", "never"));
    expect(yield* comesTo(here, held, BOIL)).toContain("do not allow this");
    yield* here.say({ _tag: "Project", projectId });
    // The person has chosen to be asked in this one, whoever writes there.
    const careful = yield* here.thread(projectId, { isAtWork: true });
    yield* here.setLevel(levelNamed([], "ask"), careful);
    yield* here.isWrittenTo(careful, anna);
    yield* asking(here, careful, BOIL);
  }),
);

it("tells an agent that works for others nothing of why the person is asked", () => {
  const ask = { _tag: "Approval", action: { kind: "tool.call", target: "x", detail: "" } } as const;
  const asked = { by: [], lines: [], steps: [], unsure: "you let him ask only for staging" };
  expect(wentOn("x", { ask: { ...ask, asked } })).toContain("only for staging");
  expect(wentOn("x", { ask: { ...ask, asked }, programs: ["Anna"] })).not.toContain("only for staging");
});

it.effect("has an agent end only what all began who have a hand in it now", () =>
  Effect.gen(function* () {
    const { here, id } = yield* harbour;
    const [one, other] = [yield* here.outsider([], "One"), yield* here.outsider([], "Other")];
    const hadMade = (...by: ReadonlyArray<Party>) => here.ceilings.hadMade({ threadId: id }, by);
    expect(yield* here.ceilings.hadMade({ threadId: id }, null)).toBe(true);
    yield* here.isWrittenTo(id, one);
    expect([yield* hadMade(one), yield* hadMade(one, other), yield* hadMade(other), yield* hadMade()]).toEqual([
      true,
      true,
      false,
      false,
    ]);
    yield* here.isWrittenTo(id, one, other);
    expect(yield* hadMade(one)).toBe(false);
  }),
);

it.effect("asks for what a policy allows for the person where the level of the access asks", () =>
  Effect.gen(function* () {
    const { here, zoneId, projectId, id } = yield* harbour;
    yield* here.say({ _tag: "Zone", zoneId }, ofTool("kettle/boil", "allow"), ofOwn("credentials.use", "allow"));
    expect([yield* comesTo(here, id, BOIL), yield* comesTo(here, id, USE)]).toEqual(["may", "may"]);
    yield* writtenTo(here, id, [inProjects("colleague", projectId)]);
    for (const action of [BOIL, USE]) {
      const { request } = yield* asking(here, id, action);
      expect(request.ask).toMatchObject({ asked: { by: [{ kind: "level", name: "Colleague" }] } });
    }
  }),
);

it.effect("makes sandboxes unasked for the person alone, and for others only where a policy lets it", () =>
  Effect.gen(function* () {
    const { here, projectId, id } = yield* harbour;
    const template = "template/*";
    const inHarbour = { _tag: "Project", projectId } as const;
    expect(yield* comesTo(here, id, SANDBOX)).toBe("may");
    yield* asking(here, id, EQUIP);
    for (const limits of [null, [inProjects("colleague", projectId)], [inProjects("work", projectId)]]) {
      yield* writtenTo(here, id, limits);
      yield* asking(here, id, SANDBOX);
    }
    yield* here.say(inHarbour, ofOwn("bring", "allow", template));
    yield* writtenTo(here, id, [inProjects("colleague", projectId)]);
    expect(yield* comesTo(here, id, SANDBOX)).toBe("may");
    yield* here.isWrittenTo(id);
    yield* here.say(inHarbour, ofOwn("bring", "ask", template));
    yield* asking(here, id, SANDBOX);
  }),
);

it.effect("asks for a sandbox on the levels below Standard, and for none on Full", () =>
  Effect.gen(function* () {
    const { here, id } = yield* harbour;
    for (const level of ["ask", "colleague"] as const) {
      yield* here.setLevel(levelNamed([], level), id);
      yield* asking(here, id, SANDBOX);
    }
    yield* here.setLevel(levelNamed([], "full"), id);
    expect(yield* comesTo(here, id, SANDBOX)).toBe("may");
  }),
);

const GROW: Intended = {
  kind: "tool.call",
  target: "loft/change_environment",
  detail: "The build runs out of memory",
  of: { tool: "loft/change_environment", category: "dangerous" },
  like: { kind: "environment.create", target: "node" },
};

it.effect("asks for more of a sandbox where it asks for a new one, and where a rule about that itself says so", () =>
  Effect.gen(function* () {
    const { here, projectId, id } = yield* harbour;
    const inHarbour = { _tag: "Project", projectId } as const;
    expect(yield* comesTo(here, id, GROW)).toBe("may");
    for (const line of [
      ofTool("loft/change_environment", "always"),
      ofTool("loft/change_environment", "ask"),
      ofOwn("bring", "ask", "template/node"),
      ofOwn("bring", "never", "template/*"),
    ]) {
      yield* here.say(inHarbour, line);
      yield* asking(here, id, GROW);
    }
    yield* here.say(inHarbour, ofOwn("bring", "always", "template/node"));
    expect(yield* asking(here, id, GROW)).toMatchObject({
      request: { ask: { asked: { by: [{ kind: "policy" }], steps: [] } } },
    });
    yield* here.say(inHarbour, ofOwn("bring", "always", "template/node"), ofTool("loft/change_environment", "allow"));
    expect(yield* comesTo(here, id, GROW)).toBe("may");
    yield* here.say(inHarbour, ofTool("loft/change_environment", "never"));
    expect(yield* comesTo(here, id, GROW)).toContain("do not allow this");
    yield* here.say(inHarbour);
    for (const level of ["ask", "colleague"] as const) {
      yield* here.setLevel(levelNamed([], level), id);
      yield* asking(here, id, GROW);
    }
    yield* here.setLevel(levelNamed([], "work"), id);
    const from = yield* here.thread(projectId);
    yield* here.isWrittenTo(id, ...(levelParties(["ask"], "work", { threadId: from, at: 5 }) ?? []));
    expect(yield* asking(here, id, GROW)).toMatchObject({
      request: {
        ask: {
          asked: { because: [{ threadId: from, level: "Ask first" }], by: [{ kind: "level", name: "Ask first" }] },
        },
      },
    });
    yield* writtenTo(here, id, [inProjects("work", projectId)]);
    yield* asking(here, id, GROW);
  }),
);

const yes = () => Effect.succeed({ _tag: "Approved" } as const);

/** A thread on Full access, by hand or not, that the agent of another one has written to, who has a lesser level. */
const written = Effect.fnUntraced(function* (level: LevelId = "work", at = 5) {
  const all = yield* harbour;
  const { here, projectId, id } = all;
  const from = yield* here.thread(projectId);
  const party = levelParties([level], "full", { threadId: from, at }) ?? [];
  yield* here.isWrittenTo(id, ...party);
  yield* here.setLevel(levelNamed([], "full"), id);
  return { ...all, from, party, choose: (when?: number) => here.setLevel(levelNamed([], "full"), id, when) };
});

it.effect("goes by the level that the person then chooses by hand, and as before once they go back", () =>
  Effect.gen(function* () {
    const { here, id, choose } = yield* written();
    expect((yield* asking(here, id, BOIL)).came).toContain("declined");
    yield* choose(9);
    expect(yield* levelsOf(here, id)).toEqual(["Full access"]);
    expect(yield* comesTo(here, id, BOIL)).toBe("may");
    yield* choose();
    expect(yield* levelsOf(here, id)).toEqual(["Full access", "Standard"]);
    expect((yield* asking(here, id, BOIL)).came).toContain("declined");
  }),
);

it.effect("goes on with an open question at once as the person chooses a level by hand", () =>
  Effect.gen(function* () {
    const { here, id, choose } = yield* written();
    const waiting = yield* here.check(id, BOIL);
    yield* here.asked(id);
    yield* choose(9);
    expect(outcome(yield* Fiber.join(waiting))).toBe("may");
    yield* here.asked(id, 0);
  }),
);

it.effect("holds to the level of an agent that has written since the person chose", () =>
  Effect.gen(function* () {
    const { here, id, choose } = yield* written("read", 12);
    yield* choose(9);
    expect(yield* comesTo(here, id, START)).toContain("(Read only) does not allow this");
  }),
);

it.effect("takes no limit of others off by a level that is chosen by hand, also where an agent is between", () =>
  Effect.gen(function* () {
    const { here, projectId, id, party, choose } = yield* written();
    yield* choose(9);
    const anna = yield* here.outsider([inProjects("full", projectId)], "Anna");
    for (const others of [[anna], [{ ...anna, isLifted: true as const }], REPORTED]) {
      yield* here.isWrittenTo(id, ...others, ...party);
      expect(yield* levelsOf(here, id)).toEqual(["Full access", "Standard"]);
      expect((yield* asking(here, id, BOIL)).came).toContain("declined");
    }
    const ben = yield* here.outsider([inProjects("read", projectId)], "Ben");
    yield* here.isWrittenTo(id, ben);
    expect(yield* comesTo(here, id, START)).toContain("(Read only) does not allow this");
  }),
);

it.effect("does nothing by a level that is chosen by hand which a policy never allows, or always asks about", () =>
  Effect.gen(function* () {
    const { here, projectId, id, choose } = yield* written();
    yield* choose(9);
    yield* here.say({ _tag: "Project", projectId }, ofTool("kettle/boil", "always"));
    const { request, came } = yield* asking(here, id, BOIL);
    expect([request.ask._tag === "Approval" && request.ask.asked?.because, came]).toEqual([
      undefined,
      expect.stringContaining("declined"),
    ]);
    yield* here.say({ _tag: "Project", projectId }, ofTool("kettle/boil", "never"));
    expect(yield* comesTo(here, id, BOIL)).toContain("do not allow this");
  }),
);

it.effect("says of a question that only the level of another thread asks it, and which one that is", () =>
  Effect.gen(function* () {
    const { here, projectId, id, from, party } = yield* written();
    const because = (action: Intended) =>
      Effect.map(asking(here, id, action), ({ request: { ask } }) =>
        ask._tag === "Approval" ? ask.asked?.because : undefined,
      );
    expect(yield* because(BOIL)).toEqual([{ threadId: from, level: "Standard" }]);
    expect(yield* because({ ...BOIL, isAlwaysAsked: true })).toBeUndefined();
    // Its own level asks too, or somebody outside has a hand in it.
    yield* here.setLevel(levelNamed([], "ask"), id);
    expect(yield* because(BOIL)).toBeUndefined();
    yield* here.setLevel(levelNamed([], "full"), id);
    yield* here.isWrittenTo(id, ...party, yield* here.outsider([inProjects("work", projectId)]));
    expect(yield* because(BOIL)).toBeUndefined();
  }),
);

it.effect("goes as before once the person takes the level of another thread off the turn", () =>
  Effect.gen(function* () {
    const { here, id, party } = yield* written();
    yield* here.isWrittenTo(id, ...party.flatMap(({ id: of }) => withLimitOf(party, of, true) ?? []));
    expect(yield* levelsOf(here, id)).toEqual(["Full access"]);
    expect(yield* comesTo(here, id, BOIL)).toBe("may");
  }),
);

it.effect("decides escalation separately from permission to write to threads", () =>
  Effect.gen(function* () {
    const { here, projectId, id } = yield* harbour;
    const tell: Intended = { kind: "thread.tell", target: "Harbour", detail: "Go on" };
    const escalate: Intended = { kind: "thread.escalate", target: "Pier", detail: "Go on" };
    yield* here.say({ _tag: "Project", projectId }, ofOwn("threads", "allow"));
    expect(yield* comesTo(here, id, tell)).toBe("may");
    expect((yield* asking(here, id, escalate, yes)).came).toBe("may");
    expect((yield* asking(here, id, escalate)).came).toContain("declined");
    yield* here.say({ _tag: "Project", projectId }, ofOwn("thread.escalate", "never"));
    expect(yield* comesTo(here, id, escalate)).toContain("do not allow this");
    yield* here.say({ _tag: "Project", projectId }, ofOwn("thread.escalate", "allow"));
    expect(yield* comesTo(here, id, escalate)).toBe("may");
  }),
);
