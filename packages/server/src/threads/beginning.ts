import { mustBeThere } from "@loft/database/statements";
import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import { storable } from "@loft/database/storable";
import type * as Attachment from "@loft/domain/Attachment";
import type * as Project from "@loft/domain/Project";
import { startingAs } from "@loft/domain/Settings";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import { flow } from "effect/Function";

import { Instances } from "../equipment/Instances.ts";
import { History } from "../history/History.ts";
import { ThreadInbox } from "../history/ThreadInbox.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import type { Starting } from "../history/ThreadStore.ts";
import { Profiles } from "../profiles/Profiles.ts";
import { Projects } from "../projects/Projects.ts";
import { instancesOf } from "./instancesOf.ts";
import { makeChosenAgent } from "./chosenAgent.ts";
import { makeHoldingLevels } from "./holdingLevels.ts";
import { makeModelChoice } from "./modelChoice.ts";
import { saidIn } from "./newMessage.ts";
import { makeOneThread } from "./oneThread.ts";
import { makePosting } from "./posting.ts";
import { makeQueueing } from "./queueing.ts";
import type { LimitedResult, LimitedStart, NewMessage, Prepare, Start, Started, Threads } from "./Threads.ts";
import { titleOf } from "./threadTitles.ts";

/** How threads begin: each with its first message, for a person, an automation, a program outside or another agent. */
export const makeBeginning = Effect.fn("makeBeginning")(function* () {
  const store = yield* ThreadStore;
  const inbox = yield* ThreadInbox;
  const history = yield* History;
  const projects = yield* Projects;
  const profiles = yield* Profiles;
  const instances = yield* Instances;
  const transaction = flow(yield* makeAtomically(), orDieAway);
  const { get, meta } = yield* makeOneThread();
  const chosenAgent = yield* makeChosenAgent();
  const holdLevels = yield* makeHoldingLevels();
  const { checkModel, choiceBy, choiceForChild } = yield* makeModelChoice();
  const { claim, postWith, post, isForOutside } = yield* makePosting();
  const { queueIfFull } = yield* makeQueueing();

  const beginWith = Effect.fnUntraced(function* ({ equipment = [], folders: _folders, ...place }: Project.Beginning) {
    const isHere = new Map(equipment.map((one) => [one.ref, one.isHere]));
    const known = yield* instancesOf(instances, [...isHere.keys()]);
    return yield* projects.create({
      ...place,
      instances: known.map((instance) => Object.assign({}, instance, { isHere: isHere.get(instance.ref) === true })),
    });
  });

  const begin = Effect.fnUntraced(function* (
    {
      place,
      model: chosen,
      engine,
      effort,
      speed,
      context,
      cache,
      level,
      agentId,
      newId,
    }: Omit<Thread.StartThread, "message"> & { readonly newId?: string | undefined },
    message: NewMessage,
    titled: (files: ReadonlyArray<Attachment.Attachment>) => string,
    /** The agent that starts it, and what that is to access. */
    started?: {
      readonly by: NonNullable<Thread.Thread["startedBy"]>;
      readonly as: Starting;
      readonly takes: ReadonlyArray<string> | undefined;
    },
    prepare?: Prepare,
  ) {
    return yield* transaction(
      Effect.gen(function* () {
        const project = "projectId" in place ? yield* projects.get(place.projectId) : yield* beginWith(place);
        const equipped = yield* projects.equipped(project.id);
        const agent =
          agentId === undefined
            ? undefined
            : yield* chosenAgent(agentId, started === undefined ? "thread" : "subagent", equipped);
        const settings = agent === undefined ? equipped.settings : startingAs(equipped.layers, agent);
        const choice = yield* profiles.choose(chosen, {
          starting: true,
          settings,
          engine,
          effort,
          speed,
          context,
          cache,
        });
        yield* checkModel(settings, choice, choice.setup?.profile, yield* isForOutside(message));
        const files = yield* claim(message, project.id);
        const id = yield* ask(
          store.add({
            ...choice,
            projectId: project.id,
            title: titled(files),
            startedBy: started?.by ?? null,
            agent: agent && { id: agent.id, isByPerson: started === undefined, takes: started?.takes },
            newId,
          }),
        );
        if (level !== undefined && !settings.level?.source.enforced) {
          // What an agent or a program begins has it from them.
          yield* ask(store.setLevel(id, level, message.source === "user" && message.through === undefined));
        }
        if (agent !== undefined) {
          yield* holdLevels({ _tag: "Thread", id });
        }
        yield* projects.followTitle(project.id);
        yield* history.begin(id);
        yield* prepare?.(project.id) ?? Effect.void;
        yield* postWith({ id, projectId: project.id }, { ...message, begins: true }, files);
        if (started !== undefined) {
          yield* queueIfFull(id, started.by.threadId, started.as);
        }
        if (message.isQuiet === true && !("projectId" in place)) {
          yield* projects.update(project.id, { settled: true });
        }
        // Not after it: whoever asked has to know of what is stored, and wake its agent.
        return yield* Effect.orDie(get(id));
      }),
    );
  });

  const startFrom = Effect.fn("Threads.start")(function* (...[origin, input]: Start | LimitedStart) {
    if (origin === "user") {
      const { message, title, prepare } = input;
      return yield* begin(
        input,
        { source: origin, ...message },
        (files) => title ?? titleOf({ ...message, text: saidIn(message) }, files),
        undefined,
        prepare,
      );
    }
    if (origin === "automation") {
      return yield* begin(input, { source: origin, ...input.message, isQuiet: input.isQuiet }, () => input.title);
    }
    if (origin === "outside" || origin === "report") {
      const { place, most, title } = input;
      const within = "projectId" in place ? place.projectId : place.parentId;
      if ((yield* ask(inbox.countBegunOutside(within))) >= most) {
        return "tooOften" as const;
      }
      if (origin === "report") {
        return yield* begin(input, { source: origin, ...input.message }, () => input.title);
      }
      const called = title ?? titleOf(input.message, []);
      return yield* begin(input, { source: origin, ...input.message }, () => called);
    }

    const { by, title, task, handed, work, script } = input;
    const { threadId, callId, isAwaited } = by;
    const from = yield* meta(threadId);
    const projectId = origin === "project" ? from.projectId : input.projectId;
    const { agent, ...asked } = work ?? {};
    const equipped = yield* projects.equipped(projectId);
    const settings =
      agent === undefined
        ? equipped.settings
        : startingAs(equipped.layers, yield* chosenAgent(agent.id, "subagent", equipped));
    const choice = {
      ...(yield* choiceBy(from, settings, asked)),
      ...(agent === undefined ? {} : { agentId: agent.id }),
    };
    const takes = agent?.takes;
    const message = { source: "agent", text: task, handed, sender: by, script } as const;
    if (origin === "project") {
      const place = { parentId: projectId, environmentIds: input.environmentIds, name: title };
      return yield* begin(
        { place, ...choice },
        message,
        () => title,
        { by, as: "project.start", takes },
        input.prepare,
      );
    }
    // Who asked is told by the message, as with any other that it writes.
    return yield* begin(
      { place: { projectId }, ...choice },
      { ...message, by: { threadId, title: from.title, isAwaited } },
      () => title,
      { by: { threadId, callId, isAwaited: false }, as: "thread.start", takes },
    );
  });

  function start(...args: Start): Started;
  function start(...args: LimitedStart): LimitedResult;
  function start(...args: Start | LimitedStart): LimitedResult {
    return startFrom(...args);
  }

  return {
    start,
    createChild: Effect.fn("Threads.createChild")(function* ({
      parentId,
      callId,
      title,
      task,
      handed,
      work,
      knowsConversation = false,
      script,
    }) {
      const parent = yield* meta(parentId);
      const begun = yield* ask(store.childOf(parentId, callId));
      if (begun !== undefined) {
        return begun;
      }
      const equipped = yield* projects.equipped(parent.projectId);
      const agent = work?.agent && (yield* chosenAgent(work.agent.id, "subagent", equipped));
      const settings = agent === undefined ? equipped.settings : startingAs(equipped.layers, agent);
      const chosen = yield* choiceForChild(parent, settings, work, true);
      yield* transaction(
        Effect.gen(function* () {
          const id = yield* store.addChild({
            parentId,
            callId,
            title: storable(title),
            choice: chosen,
            agent: agent && { id: agent.id, isByPerson: false, takes: work.agent.takes },
          });
          if (id !== undefined) {
            if (work?.level !== undefined && !settings.level?.source.enforced) {
              yield* store.setLevel(id, work.level);
            }
            yield* holdLevels({ _tag: "Thread", id });
            const calledAt = knowsConversation ? yield* history.callAt(parentId, callId) : undefined;
            const before = calledAt === undefined ? 0 : ((yield* history.spokenAt(parentId, calledAt))?.before ?? 0);
            yield* history.begin(
              id,
              before === 0 ? undefined : { branchId: yield* history.branch(parentId), at: before },
            );
            const sender = { threadId: parentId, callId };
            yield* Effect.orDie(
              post({ ...parent, id }, { source: "agent", begins: true, text: task, handed, sender, script }),
            );
          }
        }),
      );
      return yield* Effect.flatMap(ask(store.childOf(parentId, callId)), mustBeThere("subagent"));
    }),
  } satisfies Pick<Threads["Service"], "start" | "createChild">;
});
