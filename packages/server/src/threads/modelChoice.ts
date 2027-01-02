import { Rejected } from "@loft/domain/error";
import type { Chosen } from "@loft/domain/Profile";
import { modelNamed, restrictionInWords } from "@loft/domain/Restriction";
import { defaultChoice } from "@loft/domain/Settings";
import type { Resolved } from "@loft/domain/Settings";
import type * as Thread from "@loft/domain/Thread";
import { hindranceOf } from "@loft/domain/whoRuns";
import * as Effect from "effect/Effect";
import * as Struct from "effect/Struct";

import { Engines } from "../engines/Engines.ts";
import { Profiles } from "../profiles/Profiles.ts";
import type { PlainChoice } from "../profiles/Profiles.ts";
import type { ThreadMeta } from "../history/ThreadStore.ts";
import { Projects } from "../projects/Projects.ts";
import type { AskedWork } from "./Threads.ts";

/** With which model a thread may work, and with which one it does where nobody says so. */
export const makeModelChoice = Effect.fn("makeModelChoice")(function* () {
  const projects = yield* Projects;
  const engines = yield* Engines;
  const profiles = yield* Profiles;

  /** Settings may turn a provider off after a thread began to use it, so this is asked for every message too. */
  const checkModel = Effect.fnUntraced(function* (
    settings: Resolved,
    choice: Pick<Thread.Thread, "model" | "engine">,
    profile?: string,
    isForOutside = false,
  ) {
    const models = yield* engines.models;
    const hindrance = hindranceOf(settings, models, choice);
    if (hindrance === undefined) {
      return;
    }
    if (hindrance._tag === "Off") {
      const { provider } = hindrance;
      return yield* new Rejected({
        reason: { _tag: "TurnedOff" },
        detail: isForOutside
          ? `Models of ${provider} are turned off there.`
          : profile === undefined
            ? `${provider} is turned off in Settings → Models. Turn it on, or choose another model.`
            : `The profile “${profile}” uses a model of ${provider}, which is turned off in Settings → Models. Turn it on, or choose another profile or model.`,
      });
    }
    if (hindrance._tag === "Zone") {
      const { provider, source: zone } = hindrance;
      return yield* new Rejected({
        reason: { _tag: "TurnedOff" },
        detail: isForOutside
          ? `Models of ${provider} are turned off there.`
          : profile === undefined
            ? `${provider} isn't available in the zone ${zone.name}. Choose another model.`
            : `The profile “${profile}” uses a model of ${provider}, which isn't available in the zone ${zone.name}. Choose another profile or model.`,
      });
    }
    // Where it is said, and what the person calls that, may be out of reach for a program outside.
    if (hindrance._tag === "Provider") {
      const { provider, source: by } = hindrance;
      const where = by === undefined || by.kind === "global" ? "everywhere" : `by the ${by.kind} ${by.name}`;
      return yield* new Rejected({
        reason: { _tag: "TurnedOff" },
        detail: isForOutside
          ? `Models of ${provider} are turned off there.`
          : profile === undefined
            ? `Models of ${provider} are turned off ${where}. Choose another one.`
            : `The profile “${profile}” uses a model of ${provider}, and those are turned off ${where}. Choose another profile or model.`,
      });
    }
    const { source, value } = hindrance.said;
    const running = yield* engines.list;
    const rule = restrictionInWords(value, {
      engine: (id) => running.find((one) => one.id === id)?.name ?? id,
      model: modelNamed(models),
    });
    const where = source.kind === "global" ? "the general settings" : `the ${source.kind} ${source.name}`;
    return yield* new Rejected({
      reason: { _tag: "TurnedOff" },
      detail: isForOutside
        ? `${choice.model} may not be used like this there.`
        : profile === undefined
          ? `“${rule}” is a rule of ${where}. Choose another model or harness.`
          : `The profile “${profile}” may not be used: “${rule}” is a rule of ${where}. Choose another profile or model.`,
    });
  });
  const checkThread = Effect.fnUntraced(function* (thread: ThreadMeta, isForOutside = false) {
    yield* checkModel(yield* projects.settingsOf(thread), thread, thread.profile?.name, isForOutside);
  });

  /** What settings say, unless it is gone, or may not be used there. */
  const usableChoice = Effect.fnUntraced(function* (chosen: Chosen, plain: PlainChoice) {
    const choice = yield* profiles.choose(chosen, plain).pipe(Effect.catchTag("NotFound", () => Effect.undefined));
    return choice === undefined || hindranceOf(plain.settings, yield* engines.models, choice) !== undefined
      ? undefined
      : choice;
  });
  const usableDefault = (settings: Resolved, model: Chosen) =>
    usableChoice(model, { settings, ...defaultChoice(settings, model) });

  /** What a thread works with that another one's agent begins. */
  const choiceBy = Effect.fnUntraced(function* (from: ThreadMeta, settings: Resolved, work: AskedWork = {}) {
    const said = settings.model?.value;
    const usual = said !== undefined && (yield* usableDefault(settings, said)) !== undefined ? said : undefined;
    const id = from.profile?.id;
    const chosen =
      work.model ??
      usual ??
      (id !== undefined && id !== null && (yield* usableDefault(settings, { profile: id })) !== undefined
        ? { profile: id }
        : from.model);
    const choice: Pick<Thread.StartThread, "model" | "effort" | "speed"> =
      chosen === from.model && chosen !== usual
        ? Struct.pick(from, ["model", "effort", "speed"])
        : defaultChoice(settings, chosen);
    return {
      ...choice,
      ...work,
      context: chosen === from.model ? (from.context ?? null) : null,
    };
  });
  /** The same of a subagent; nothing if it works as its parent does. */
  const choiceForChild = Effect.fnUntraced(function* (
    parent: Pick<Thread.Thread, "engine">,
    settings: Resolved,
    { model, engine, effort }: AskedWork = {},
    starting = false,
  ) {
    const plain = { starting, settings, engine, preferred: parent.engine };
    const ofAgent = settings.model?.source.kind === "agent" ? settings.model.value : undefined;
    const own =
      model !== undefined || ofAgent === undefined
        ? undefined
        : yield* usableChoice(ofAgent, { ...plain, ...defaultChoice(settings, ofAgent, effort && { effort }) });
    const asked = model ?? settings.subagentModel?.value;
    // What the settings say may be gone or turned off since.
    return own ?? (asked === undefined ? undefined : yield* usableChoice(asked, { ...plain, effort: effort ?? null }));
  });

  return { checkModel, checkThread, usableChoice, usableDefault, choiceBy, choiceForChild };
});
