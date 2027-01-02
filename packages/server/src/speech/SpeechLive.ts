import { callCost } from "@loft/domain/Model";
import type { ProjectId } from "@loft/domain/Project";
import { layersOf, NOTHING, repositoriesIn, resolve } from "@loft/domain/Settings";
import type { Resolved } from "@loft/domain/Settings";
import { NotWritten } from "@loft/domain/speech";
import { speechModelIn, speechModelsIn } from "@loft/domain/speechModels";
import type { SpeechPlace } from "@loft/domain/SpeechRpcs";
import type { Asker } from "@loft/plugin/server/Models";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { SideModels } from "../asking/SideModels.ts";
import { Catalog } from "../catalog/Catalog.ts";
import { Projects } from "../projects/Projects.ts";
import { Repositories } from "../repositories/Repositories.ts";
import { Threads } from "../threads/Threads.ts";
import { namesFor } from "./namesFor.ts";
import { Speech } from "./Speech.ts";
import type { Spoken } from "./Speech.ts";
import { SpeechModels } from "./SpeechModels.ts";

/** A model takes about a quarter of the time that somebody spoke. */
const PATIENCE = Duration.minutes(4);

const gone = () => new NotWritten({ reason: "Failed", detail: "The place that this was said for no longer exists" });

const whyNone = (said: string | undefined) => {
  switch (said) {
    case undefined:
      return "No model is chosen that writes down speech";
    case NOTHING:
      return "Writing down speech is turned off here";
    default:
      return `${said} can't write down speech here`;
  }
};

export const makeSpeech = Effect.fn("makeSpeech")(function* () {
  const catalog = yield* Catalog;
  const models = yield* SpeechModels;
  const projects = yield* Projects;
  const repositories = yield* Repositories;
  const { count } = yield* SideModels;
  const threads = yield* Threads;

  const inZone = Effect.fnUntraced(function* (at: Extract<SpeechPlace, { _tag: "Zone" }>) {
    const zone = (yield* catalog.zones).find(({ id }) => id === at.zoneId);
    const { settings, presets } = yield* catalog.defaults;
    return {
      settings: resolve(layersOf(settings, zone, [], presets)),
      of: null,
      uses: undefined,
      around: { branches: [], project: undefined, thread: undefined, remotes: [] },
    };
  });

  const inProject = Effect.fnUntraced(function* (projectId: ProjectId) {
    const [settings, { name }, checkouts] = yield* Effect.all(
      [projects.settingsIn(projectId), projects.get(projectId), repositories.checkouts(projectId)],
      { concurrency: 3 },
    );
    const heads = yield* Effect.forEach(checkouts, repositories.lastHead);
    const around = {
      project: name,
      branches: heads.flatMap((head) => (head === undefined || head.branch === null ? [] : [head.branch])),
      remotes: checkouts.flatMap(({ remote }) => (remote === null ? [] : [remote])),
    };
    return { settings, around };
  });

  const inThread = Effect.fnUntraced(function* ({ threadId }: Extract<SpeechPlace, { _tag: "Thread" }>) {
    const { projectId, title, model } = yield* threads.get(threadId);
    const { settings, around } = yield* inProject(projectId);
    const of: Asker = { threadId };
    return { settings, of, uses: model, around: { ...around, thread: title } };
  });

  const placeOf = Effect.fnUntraced(function* (at: SpeechPlace) {
    switch (at._tag) {
      case "Zone":
        return yield* inZone(at);
      case "Thread":
        return yield* inThread(at);
      case "Project": {
        const { settings, around } = yield* inProject(at.projectId);
        const of: Asker = { projectId: at.projectId };
        return { settings, of, uses: undefined, around: { ...around, thread: undefined } };
      }
    }
  });

  const namesIn = (settings: Resolved, { remotes, ...around }: Effect.Success<ReturnType<typeof placeOf>>["around"]) =>
    namesFor({
      ...around,
      repositories: [...repositoriesIn(settings).map(({ value }) => value), ...remotes],
    });

  const write = Effect.fn("Speech.write")(function* ({ recording, at, uses, model: named, before = "" }: Spoken) {
    const place = yield* Effect.catchTag(placeOf(at), "NotFound", gone);
    const { settings, of } = place;
    const all = yield* models.models;
    const model =
      named === undefined
        ? speechModelIn(settings, all, place.uses ?? uses)
        : speechModelsIn(settings, all).find(({ id }) => id === named);
    if (model === undefined) {
      return yield* new NotWritten({ reason: "NoModel", detail: whyNone(named ?? settings.speechModel?.value) });
    }

    const names = namesIn(settings, place.around);
    const instructions = settings.speechInstructions.map(({ value }) => value).join("\n\n");
    const { text, used } = yield* models.make(model.id, { recording, names, instructions, before }).pipe(
      Effect.timeoutOrElse({
        duration: PATIENCE,
        orElse: () =>
          new NotWritten({
            reason: "Failed",
            detail: `${model.name} didn't answer within ${Duration.toMinutes(PATIENCE)} minutes`,
          }),
      }),
      Effect.catchTag("NotMade", ({ detail }) => new NotWritten({ reason: "Failed", detail })),
    );
    if (used !== undefined) {
      const tokens = { ...used, cacheRead: 0, cacheWrite: 0 };
      const cost = model.price === null ? null : callCost(tokens, model.price);
      yield* count(of, { [model.id]: { ...tokens, cost } });
    }
    if (text === "") {
      return yield* new NotWritten({ reason: "Failed", detail: `${model.name} heard no words in it` });
    }
    return { text, model: model.id };
  });

  return Speech.of({ write });
});

export const SpeechLive = Layer.effect(Speech, makeSpeech());
