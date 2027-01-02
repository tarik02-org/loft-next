import { ask } from "@loft/database/Store";
import { callCost } from "@loft/domain/Model";
import { inOrder } from "@loft/domain/modelOrders";
import type { ProjectId } from "@loft/domain/Project";
import type { Chosen } from "@loft/domain/Profile";
import { layersOf, NOTHING, repositoriesIn, resolve } from "@loft/domain/Settings";
import type { Resolved } from "@loft/domain/Settings";
import { NotWritten, patienceFor } from "@loft/domain/speech";
import { speechChoiceIn, speechOffersIn, speechOrderIn } from "@loft/domain/speechModels";
import type { SpeechOffers } from "@loft/domain/speechModels";
import type { SpeechPlace } from "@loft/domain/SpeechRpcs";
import { NotMade } from "@loft/plugin/server/Generators";
import type { Asker } from "@loft/plugin/server/Models";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { SideModels } from "../asking/SideModels.ts";
import { Catalog } from "../catalog/Catalog.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import { Profiles } from "../profiles/Profiles.ts";
import { Projects } from "../projects/Projects.ts";
import { makeAskInOrder } from "../providers/askInOrder.ts";
import { Repositories } from "../repositories/Repositories.ts";
import { Threads } from "../threads/Threads.ts";
import { namesFor } from "./namesFor.ts";
import { Speech } from "./Speech.ts";
import type { Spoken } from "./Speech.ts";
import { SpeechModels } from "./SpeechModels.ts";

const gone = () => new NotWritten({ reason: "Failed", detail: "The place that this was said for no longer exists" });

const whyNone = (chosen: Chosen | typeof NOTHING | undefined, { orders }: SpeechOffers) => {
  if (chosen === undefined) {
    return "No model is chosen that writes down speech";
  }
  if (chosen === NOTHING) {
    return "Writing down speech is turned off here";
  }
  const name = typeof chosen === "string" ? chosen : orders.find(({ id }) => id === chosen.profile)?.name;
  return `${name ?? "The chosen profile"} can't write down speech here`;
};

export const makeSpeech = Effect.fn("makeSpeech")(function* () {
  const catalog = yield* Catalog;
  const models = yield* SpeechModels;
  const profiles = yield* Profiles;
  const askInOrder = yield* makeAskInOrder();
  const projects = yield* Projects;
  const repositories = yield* Repositories;
  const { count } = yield* SideModels;
  const threads = yield* Threads;
  const store = yield* ThreadStore;

  const inZone = Effect.fnUntraced(function* (at: Extract<SpeechPlace, { _tag: "Zone" }>) {
    const zone = (yield* catalog.zones).find(({ id }) => id === at.zoneId);
    const { settings, presets } = yield* catalog.defaults;
    return {
      settings: resolve(layersOf(settings, zone, [], presets)),
      of: null,
      uses: undefined,
      own: undefined,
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
    const { projectId, title, model, speechModel } = yield* threads.get(threadId);
    const { settings, around } = yield* inProject(projectId);
    const of: Asker = { threadId };
    return { settings, of, uses: model, own: speechModel, around: { ...around, thread: title } };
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
        return { settings, of, uses: undefined, own: undefined, around: { ...around, thread: undefined } };
      }
    }
  });

  const namesIn = (settings: Resolved, { remotes, ...around }: Effect.Success<ReturnType<typeof placeOf>>["around"]) =>
    namesFor({
      ...around,
      repositories: [...repositoriesIn(settings).map(({ value }) => value), ...remotes],
    });

  const offeredAt = Effect.fnUntraced(function* (at: SpeechPlace) {
    const place = yield* Effect.catchTag(placeOf(at), "NotFound", gone);
    return { place, offers: speechOffersIn(place.settings, yield* models.models, yield* profiles.all) };
  });
  /** What somebody used last in another thread, of what may be used here, as the app shows it. */
  const lastOf = Effect.fnUntraced(function* (settings: Resolved, offered: SpeechOffers) {
    return (yield* ask(store.list))
      .toSorted((one, other) => other.updatedAt - one.updatedAt)
      .flatMap(({ speechModel }) => (speechModel === undefined ? [] : [speechModel]))
      .find((one) => inOrder(settings, offered, one).length > 0);
  });
  const offers = Effect.fn("Speech.offers")(function* (at: SpeechPlace) {
    return (yield* offeredAt(at)).offers;
  });

  const write = Effect.fn("Speech.write")(function* ({
    recording,
    seconds,
    at,
    uses,
    model: named,
    before = "",
    hint = "",
  }: Spoken) {
    const { place, offers: offered } = yield* offeredAt(at);
    const { settings, of } = place;
    const own = named ?? place.own;
    const last = own === undefined && settings.speechModel === undefined ? yield* lastOf(settings, offered) : undefined;
    const words = { own, last, uses: place.uses ?? uses };
    const order = speechOrderIn(settings, offered, words);
    if (order.length === 0) {
      return yield* new NotWritten({ reason: "NoModel", detail: whyNone(speechChoiceIn(settings, words), offered) });
    }

    const names = namesIn(settings, place.around);
    const instructions = settings.speechInstructions.map(({ value }) => value).join("\n\n");
    const patience = Duration.seconds(Math.ceil(patienceFor(seconds)));
    const { model, text, used } = yield* askInOrder(order, (one) =>
      models.make(one.id, { recording, names, instructions, hint, before }).pipe(
        Effect.timeoutOrElse({
          duration: patience,
          orElse: () =>
            new NotMade({
              detail: `${one.name} didn't answer within ${Duration.toSeconds(patience)} seconds`,
              kind: "transient",
            }),
        }),
        Effect.map((made) => ({ ...made, model: one })),
      ),
    ).pipe(Effect.catchTag("NotMade", ({ detail }) => new NotWritten({ reason: "Failed", detail })));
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

  return Speech.of({ offers, write });
});

export const SpeechLive = Layer.effect(Speech, makeSpeech());
