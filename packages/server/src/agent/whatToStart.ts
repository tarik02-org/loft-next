import { ask } from "@loft/database/Store";
import type { Agent } from "@loft/domain/Agent";
import type { CallId } from "@loft/domain/CallId";
import { strictestLevel } from "@loft/domain/Level";
import type { ProjectId } from "@loft/domain/Project";
import type { Resolved } from "@loft/domain/Settings";
import type { Thread, ThreadId } from "@loft/domain/Thread";
import { SUBAGENTS_AT_ONCE } from "@loft/domain/TurnSlot";
import * as Tool from "@loft/engine/Tool";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { ThreadStore } from "../history/ThreadStore.ts";
import { Profiles } from "../profiles/Profiles.ts";
import type { Equipped } from "../projects/Projects.ts";
import { LOOK_HERE, makeStarting, OPTIONS } from "../starting/starting.ts";
import { StartOptions, worksWith } from "../starting/StartOptions.ts";
import type { AskedAs, Offers, Picked } from "../starting/whoIsMeant.ts";
import { Ceilings } from "../threads/Ceilings.ts";
import { makeModelChoice } from "../threads/modelChoice.ts";
import { makeReadable } from "../threads/readable.ts";
import { makeFamilySearch, SearchScope } from "./familyAccess.ts";
import { Threads } from "../threads/Threads.ts";
import { makeAgentTakes } from "./agentTakes.ts";
import { roleOf } from "./role.ts";

/** How many more subagents may be at work beside those of these that are. */
const roomBeside = (all: ReadonlyArray<Pick<Thread, "state">>) =>
  Math.max(0, SUBAGENTS_AT_ONCE - all.filter(({ state }) => state === "running").length);

const workOf = ({ work, inWords }: Picked, agent: Agent | undefined, takes: ReadonlyArray<string>): Picked =>
  agent === undefined
    ? { work, inWords }
    : {
        work: { ...work, agent: { id: agent.id, takes } },
        inWords: [agent.name, ...(inWords === undefined ? [] : [inWords])].join(", "),
      };

/** What the agent of a thread can start, and with what. */
export const makeWhatToStart = Effect.fn("makeWhatToStart")(function* (threadId: ThreadId, projectId: ProjectId) {
  const ceilings = yield* Ceilings;
  const profiles = yield* Profiles;
  const readable = yield* makeReadable(projectId);
  const search = yield* makeFamilySearch();
  const starting = yield* makeStarting();
  const threads = yield* Threads;
  const threadStore = yield* ThreadStore;
  const agentTakes = yield* makeAgentTakes();
  const { choiceBy, choiceForChild } = yield* makeModelChoice();

  const self = Effect.orDie(threads.meta(threadId));
  const takenBy = (agent: Agent, place: ProjectId, callId: CallId, isSubagent = false) =>
    agentTakes({ threadId, callId }, agent.settings, place, isSubagent ? threadId : undefined);
  const levelsOf = (callId: CallId) => ceilings.levels({ threadId, callId });

  /** What a thread there works with where its agent says nothing. */
  const usualThread = Effect.fnUntraced(function* (settings: Resolved) {
    const { model, effort, speed, context } = yield* choiceBy(yield* self, settings);
    const choice = yield* Effect.orDie(profiles.choose(model, { settings, effort, speed, context }));
    return { ...choice, profile: choice.setup?.profile };
  });
  /** The same of a subagent. */
  const usualChild = Effect.fnUntraced(function* (settings: Resolved) {
    const own = yield* self;
    const choice = yield* choiceForChild(own, settings);
    return choice === undefined
      ? { ...own, profile: own.profile?.name }
      : { ...choice, profile: choice.setup?.profile };
  });

  return {
    forThread: Effect.fnUntraced(function* (given: AskedAs, equipped: Equipped, callId: CallId) {
      const { agent, settings, asked } = yield* starting.as(given, equipped);
      const picked = yield* starting.pick(asked, { settings, levels: levelsOf(callId), usual: usualThread(settings) });
      return workOf(picked, agent, agent === undefined ? [] : yield* takenBy(agent, equipped.own.id, callId));
    }),
    forChild: Effect.fnUntraced(function* (given: AskedAs, equipped: Equipped, callId: CallId) {
      const { agent, settings, asked } = yield* starting.as(given, equipped);
      const { engine: preferred } = yield* self;
      const picked = yield* starting.pick(asked, {
        settings,
        levels: levelsOf(callId),
        usual: usualChild(settings),
        preferred,
      });
      return workOf(picked, agent, agent === undefined ? [] : yield* takenBy(agent, equipped.own.id, callId, true));
    }),
    tool: Tool.own({
      name: "start_options",
      rareFor: "other threads and projects",
      description: OPTIONS,
      input: Schema.Struct({ ...LOOK_HERE.fields, scope: SearchScope }),
      output: StartOptions,
      resumable: true,
      readOnly: true,
      run: Effect.fnUntraced(function* (asked, { callId }) {
        const { family } = yield* search(
          { threadId, callId },
          projectId,
          asked.scope,
          `Find projects: ${asked.project ?? ""}`,
        );
        const levels = yield* levelsOf(callId);
        const about = Effect.fnUntraced(function* ({ id }: { readonly id: ProjectId }, offers: Offers) {
          const { settings } = offers;
          const own = yield* self;
          const usual = { thread: worksWith(offers, yield* usualThread(settings)) };
          if (id !== projectId) {
            return { usual };
          }
          const { atWork, most } = yield* Effect.orDie(threads.placesOf(threadId));
          return {
            own: { ...worksWith(offers, { ...own, profile: own.profile?.name }), level: strictestLevel(levels).name },
            usual: { ...usual, subagent: worksWith(offers, yield* usualChild(settings), true) },
            room: {
              subagents: roomBeside(yield* ask(threadStore.children(threadId))),
              ...(roleOf(own).canStart ? { threadsAndProjects: Math.max(0, most - atWork) } : {}),
            },
          };
        });
        const reached = yield* readable.projects({ threadId, callId });
        return yield* starting.options(asked, {
          projects: reached.filter((one) => family === undefined || family.has(one.id)),
          here: projectId,
          levelsIn: () => Effect.succeed(levels),
          seesSetup: true,
          about,
        });
      }),
    }),
  };
});
export type WhatToStart = Effect.Success<ReturnType<typeof makeWhatToStart>>;
