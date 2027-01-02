import type { Citation } from "@loft/domain/Citation";
import type { PluginId } from "@loft/domain/Plugin";
import type { ProjectId } from "@loft/domain/Project";
import { isSameAction } from "@loft/domain/Request";
import { NO_APPROVER } from "@loft/domain/Settings";
import type { ThreadId } from "@loft/domain/Thread";
import type { Approver } from "@loft/plugin/server/Approvers";
import type { OriginsOfPlugin } from "@loft/plugin/server/Origins";
import type { WhoIsOfPlugin } from "@loft/plugin/server/WhoIs";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { History } from "../history/History.ts";
import { Approving } from "./Approving.ts";
import type { AskedForOthers } from "./Approving.ts";
import { Projects } from "../projects/Projects.ts";
import { Threads } from "../threads/Threads.ts";
import { makeAskedByOthers } from "./askedByOthers.ts";
import { makeRecent } from "./recent.ts";
import { Requests } from "./Requests.ts";
import { standingIn } from "./standing.ts";
import { forApprover } from "./outputs.ts";
import { makeStepsBack, MOST_BROUGHT, nameOf, placeOfCited, placeOfPersons } from "./stepsBack.ts";

const LONGEST = "10 seconds";
const ASK = { _tag: "Ask" } as const;

/** While something is there: what a plugin adds goes with it. */
const putIn = <Key, Thing>(all: Map<Key, Thing>, key: Key, thing: Thing) =>
  Effect.asVoid(
    Effect.acquireRelease(
      Effect.sync(() => all.set(key, thing)),
      () => Effect.sync(() => all.delete(key)),
    ),
  );

/** Leaves it to the person where an approver is slow or breaks. */
const orAsk =
  (plugin: PluginId) =>
  <A>(deciding: Effect.Effect<A>) =>
    deciding.pipe(
      Effect.timeoutOrElse({
        duration: LONGEST,
        orElse: () => Effect.as(Effect.logWarning("An approver took too long", { plugin }), ASK),
      }),
      Effect.catchDefect((defect) => Effect.as(Effect.logError("An approver broke", { plugin, defect }), ASK)),
    );

export const makeApproving = Effect.fn("makeApproving")(function* () {
  const requests = yield* Requests;
  const projects = yield* Projects;
  const threads = yield* Threads;
  const approvers = new Map<PluginId, Approver>();
  const origins = new Map<string, OriginsOfPlugin>();
  const known = new Map<PluginId, WhoIsOfPlugin>();
  const history = yield* History;
  /** What agents say that they go by. In the memory of the process: after a restart the person is asked without it. */
  const named = new Map<ThreadId, { readonly turn: string | undefined; readonly said: ReadonlyArray<Citation> }>();
  /** What an approver has looked at with something named. The same once more is no reason to ask it again. */
  const looked = makeRecent();

  const goesBy = Effect.fnUntraced(function* (threadId: ThreadId) {
    const one = named.get(threadId);
    if (one === undefined) {
      return [];
    }
    if ((yield* history.openTurn(threadId))?.key !== one.turn) {
      named.delete(threadId);
      return [];
    }
    return one.said;
  });

  const whoIs = Effect.fnUntraced(function* (account: Parameters<WhoIsOfPlugin["of"]>[0]) {
    for (const { of } of known.values()) {
      const found = yield* of(account);
      if (found !== undefined) {
        return found;
      }
    }
    return undefined;
  });
  const askedByOthers = yield* makeAskedByOthers(whoIs);
  const stepsBack = yield* makeStepsBack(
    Effect.fnUntraced(function* (threadId, key) {
      if (key !== null) {
        const end = key.indexOf(":");
        return yield* origins.get(key.slice(0, end))?.of({ threadId, key: key.slice(end + 1) }) ?? Effect.undefined;
      }
      for (const { of } of origins.values()) {
        const origin = yield* of({ threadId, key: undefined });
        if (origin !== undefined) {
          return origin;
        }
      }
      return undefined;
    }),
    whoIs,
  );

  /** An agent must not get another approver by starting work elsewhere or passing it on. */
  const chosenFor = Effect.fnUntraced(function* (projectIds: ReadonlySet<ProjectId>) {
    const places = yield* Effect.forEach(projectIds, (projectId) => projects.settingsIn(projectId)).pipe(
      Effect.catchTag("NotFound", () => Effect.undefined),
    );
    if (places === undefined) {
      return undefined;
    }

    const [first] = approvers.keys();
    const found = [...approvers].find(
      ([plugin]) => plugin !== NO_APPROVER && places.every(({ approver }) => (approver?.value ?? first) === plugin),
    );
    if (found === undefined) {
      return undefined;
    }
    const [plugin, approver] = found;
    const standing = standingIn(places.map(({ approverInstructions }) => approverInstructions));
    return { plugin, approver, standing };
  });

  const hearing = Effect.fnUntraced(function* (...[threadId, places]: Parameters<typeof stepsBack>) {
    const back = yield* stepsBack(threadId, places);
    const found = back === undefined ? undefined : yield* chosenFor(back.projectIds);
    return back === undefined || found === undefined ? undefined : { back, ...found };
  });

  const register = Effect.fn("Approving.register")((plugin: PluginId, approver: Approver) =>
    putIn(approvers, plugin, approver),
  );
  const registerOrigins = Effect.fn("Approving.registerOrigins")((plugin: PluginId, one: OriginsOfPlugin) =>
    putIn(origins, plugin, one),
  );
  const registerWhoIs = Effect.fn("Approving.registerWhoIs")((plugin: PluginId, one: WhoIsOfPlugin) =>
    putIn(known, plugin, one),
  );

  const goBy = Effect.fn("Approving.goBy")(function* (threadId: ThreadId, said: ReadonlyArray<Citation>) {
    named.set(threadId, { turn: (yield* history.openTurn(threadId))?.key, said });
  });

  const titleOf = (plugin: PluginId) => approvers.get(plugin)?.title;

  const decideInApproving: Approving["Service"]["decide"] = Effect.fn("Approving.decide")(function* ({
    forwards = [],
    repository: looksUp = Effect.undefined,
    ...one
  }) {
    if (approvers.size === 0) {
      return undefined;
    }

    const said = yield* goesBy(one.threadId);
    const cited = said.flatMap(placeOfCited);
    const handed = Arr.dedupe(forwards.flatMap(placeOfPersons));
    const heard =
      (handed.length === 0 || handed.length > MOST_BROUGHT
        ? undefined
        : yield* hearing(one.threadId, [...cited, ...handed])) ??
      // What goes along is no reason to ask nobody: then it counts for nothing, as any words of an agent.
      (yield* hearing(one.threadId, cited));
    if (heard === undefined) {
      return undefined;
    }
    const {
      back,
      plugin,
      approver: { title, decide },
      standing,
    } = heard;

    const before = (yield* requests.declined(one.threadId)).findLast(({ action }) => isSameAction(action, one.action));
    // A no stands until they have said something else since, whatever a model would make of what they said before.
    if (before !== undefined && !back.hasSaidSince(before.answeredAt)) {
      yield* Effect.logInfo("The approver is not asked: the person has declined the same, and said nothing since", {
        threadId: one.threadId,
        target: one.action.target,
      });
      return undefined;
    }
    const open = yield* requests.openInWork(one.threadId);
    const asked = open.findLast(({ action, isLeft }) => isLeft && isSameAction(action, one.action));
    const look = [one.threadId, nameOf(one.action), ...said.map(({ id }) => id)].join(" ");
    const isNewlyNamed = said.length > 0 && !looked.has(look);
    // That nobody has answered is neither a yes nor a no, and is no reason to ask a model until there is more to go by.
    if (asked !== undefined && !back.hasSaidSince(asked.createdAt) && !isNewlyNamed) {
      return undefined;
    }
    if (isNewlyNamed) {
      looked.add(look);
    }
    const unanswered = open.map(({ action, about, createdAt: at }) =>
      Object.assign({ action: forApprover(action), at }, about === null ? {} : { about }),
    );
    const steps = [...standing.map(({ word }) => word), ...back.steps];
    const decided = yield* looksUp.pipe(
      Effect.flatMap((repository) =>
        decide({ ...one, action: forApprover(one.action), repository, steps, unanswered }),
      ),
      // Without it, the approver could take it for another one.
      Effect.catchTag("ToolFailure", () => Effect.succeed(ASK)),
      orAsk(plugin),
    );
    if (decided._tag === "Ask") {
      return { name: title, approval: decided, by: undefined, standing: undefined };
    }
    const set = standing[decided.by];
    const index = decided.by - standing.length;
    const isGood =
      decided._tag === "Refuse"
        ? set !== undefined || back.canRefuseBy(index, one.action)
        : (set?.givesLeave ?? back.canGoBy(index, one.action));
    if (!isGood) {
      yield* Effect.logInfo("The person is asked: what the approver goes by is no word of theirs that counts here", {
        threadId: one.threadId,
        target: one.action.target,
        decision: decided._tag,
      });
    }
    return {
      name: title,
      approval: isGood ? decided : ASK,
      by: isGood && set === undefined ? back.placeOf(index) : undefined,
      standing: isGood ? set?.source : undefined,
    };
  });

  const decideForOthersInApproving = Effect.fn("Approving.decideForOthers")(function* (one: AskedForOthers) {
    if (approvers.size === 0) {
      return undefined;
    }

    const line = yield* Effect.orDie(threads.workFrom(one.threadId));
    const found = yield* chosenFor(new Set(line.map(({ projectId }) => projectId)));
    if (found === undefined || found.approver.decideForOthers === undefined) {
      return undefined;
    }
    const { title: name, decideForOthers } = found.approver;
    const { plugin } = found;
    const standing = found.standing.map(({ word }) => word);
    const decided = yield* askedByOthers(one, (asked) =>
      Effect.suspend(() => decideForOthers({ ...asked, standing })).pipe(orAsk(plugin)),
    );
    return decided && { name, ...decided };
  });

  return Approving.of({
    register,
    registerOrigins,
    registerWhoIs,
    goBy,
    goesBy,
    titleOf,
    decide: decideInApproving,
    decideForOthers: decideForOthersInApproving,
  });
});

export const ApprovingLive = Layer.effect(Approving, makeApproving());
