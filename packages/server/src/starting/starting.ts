import { ask } from "@loft/database/Store";
import { imageModelsFor } from "@loft/domain/imageModels";
import { choosable, isWithin } from "@loft/domain/Level";
import type { Level } from "@loft/domain/Level";
import type { EngineId } from "@loft/domain/Engine";
import { parseMentionHref } from "@loft/domain/Mention";
import type { Project } from "@loft/domain/Project";
import { repositoriesIn, startingAs } from "@loft/domain/Settings";
import type { Resolved } from "@loft/domain/Settings";
import { byProfileName, eachModel, profilesWith } from "@loft/domain/whoRuns";
import * as Tool from "@loft/engine/Tool";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { AgentStore } from "../agents/AgentStore.ts";
import { Catalog } from "../catalog/Catalog.ts";
import { Engines } from "../engines/Engines.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import { ImageModels } from "../images/ImageModels.ts";
import { Profiles } from "../profiles/Profiles.ts";
import { Projects } from "../projects/Projects.ts";
import { agentsIn } from "../threads/chosenAgent.ts";
import type { Equipped } from "../projects/Projects.ts";
import { optionsText } from "./optionsText.ts";
import { choicesIn, imageMaker, modelsIn, placeOf } from "./StartOptions.ts";
import type { StartOptions } from "./StartOptions.ts";
import { agentNamed, called, imageModelsCalled, listed, modelsCalled, pickWork } from "./whoIsMeant.ts";
import type { Asked, AskedAs, Offers, Usual } from "./whoIsMeant.ts";

/** More of them is no answer to what somebody calls a model. */
const MOST_MODELS = 10;

const LOOK = {
  model: Schema.optionalKey(
    Schema.String.annotate({
      description: "A name or a part of one, for all that is known of it, also older ones",
    }),
  ),
};
export const OPTIONS =
  "What can be started, and with what: agents, models with the harnesses that run them, efforts and prices, profiles, levels, and what is usual. Also the models that make images.";
export const LOOK_HERE = Schema.Struct({
  project: Schema.optionalKey(
    Schema.String.annotate({
      description: "Another one's link, or words of its name to find that",
    }),
  ),
  ...LOOK,
});
export const LOOK_OUTSIDE = Schema.Struct({
  project: Schema.String.annotate({ description: "The project's link, or words of its name, to find that" }),
  ...LOOK,
});

/** One by its link, or all that are called so. */
const projectsCalled = (said: string, all: ReadonlyArray<Project>): ReadonlyArray<Project> => {
  const target = parseMentionHref(said.trim());
  if (target !== undefined) {
    return all.filter(({ id }) => target.plugin === undefined && target.kind === "project" && id === target.id);
  }
  const found = called(said, all, ({ name }) => [name]);
  // The others are called as the one conversation in them is.
  const named = found.filter(({ isNamed }) => isNamed);
  return (named.length > 0 ? named : found).toSorted((one, other) => other.touchedAt - one.touchedAt);
};

/** Who asks, and what they are told beside what there is to choose from. */
interface Asking<E> {
  /** Those that they could start something in. */
  readonly projects: ReadonlyArray<Project>;
  /** Where they are themselves. */
  readonly here?: Project["id"];
  /** The levels that hold them there. */
  readonly levelsIn: (project: Project) => Effect.Effect<ReadonlyArray<Level>, E>;
  /** Whether they are told how projects are set up. */
  readonly seesSetup: boolean;
  readonly about: (
    project: Project,
    offers: Offers,
  ) => Effect.Effect<Pick<Parameters<typeof choicesIn>[1], "own" | "usual" | "room">, E>;
}

/** What can be started where, and what somebody asks for of that: for agents and for programs outside. */
export const makeStarting = Effect.fn("makeStarting")(function* () {
  const agents = yield* AgentStore;
  const catalog = yield* Catalog;
  const engines = yield* Engines;
  const images = yield* ImageModels;
  const profiles = yield* Profiles;
  const projects = yield* Projects;
  const threadStore = yield* ThreadStore;

  const givenTo = (place: Equipped) =>
    agentsIn(place).pipe(Effect.provideService(AgentStore, agents), Effect.provideService(Catalog, catalog));

  const offersIn = Effect.fnUntraced(function* (
    settings: Resolved,
    held: ReadonlyArray<Level>,
  ): Effect.fn.Return<Offers> {
    const models = yield* engines.allowed(settings);
    return {
      settings,
      models,
      engines: yield* engines.list,
      profiles: byProfileName(settings, profilesWith(settings, models, yield* profiles.list)),
      // Once a person writes there, nothing else holds what was started.
      levels: choosable(yield* catalog.levels).filter((level) => held.every((one) => isWithin(level, one))),
    };
  });

  const look = Effect.fnUntraced(function* <E>(
    { project: said, model }: { readonly project?: string; readonly model?: string },
    { projects: all, here, levelsIn, seesSetup, about }: Asking<E>,
  ): Effect.fn.Return<StartOptions, E | Tool.ToolFailure> {
    const found = said === undefined ? all.filter(({ id }) => id === here) : projectsCalled(said, all);
    const [project] = found;
    if (project === undefined) {
      const named = all.filter(({ isNamed }) => isNamed).toSorted((one, other) => other.touchedAt - one.touchedAt);
      return yield* Tool.failed(
        `There is no project “${said ?? ""}” that you could start something in.${named.length === 0 ? "" : ` There are: ${listed(named.map(({ name }) => name))}`}`,
      );
    }
    if (found.length > 1) {
      return { _tag: "Projects", projects: found.map((one) => placeOf(all, one)) };
    }
    const equipped = yield* Effect.orDie(projects.equipped(project.id));
    const { settings, environments } = equipped;
    const offers = yield* offersIn(settings, yield* levelsIn(project));
    if (model !== undefined) {
      const makers = imageModelsFor(settings, yield* images.models)?.models ?? [];
      const models = modelsCalled(model, offers);
      const imageModels = imageModelsCalled(model, makers);
      const count = models.length + imageModels.length;
      if (count === 0 || count > MOST_MODELS) {
        const names = [
          ...(count === 0 ? eachModel(settings, offers.models) : models).map(([{ id }]) => id),
          ...(count === 0 ? makers : imageModels).map(({ id }) => id),
        ];
        return yield* Tool.failed(
          `${count === 0 ? `There is no model “${model}” to choose there.` : `“${model}” is too many: say more of the name.`} ${names.length === 0 ? "There is none." : `There are: ${listed(names)}`}`,
        );
      }
      const now = yield* Clock.currentTimeMillis;
      const atLimit = (yield* ask(threadStore.list)).flatMap(({ insteadOf }) =>
        insteadOf === undefined || insteadOf.until <= now ? [] : [insteadOf],
      );
      return modelsIn(offers, models, atLimit, imageModels);
    }
    const more = yield* about(project, offers);
    const there = seesSetup ? yield* givenTo(equipped) : [];
    const makers = imageModelsFor(settings, yield* images.models, (more.own ?? more.usual.thread)?.model);
    return choicesIn(offers, {
      ...more,
      ...(there.length === 0
        ? {}
        : {
            agents: there.map(({ name, description: purpose }) =>
              purpose === undefined ? { agent: name } : { agent: name, purpose },
            ),
          }),
      ...(makers === undefined
        ? {}
        : { usual: { ...more.usual, image: makers.usual.id }, imageModels: makers.models.map(imageMaker) }),
      ...(said === undefined
        ? {}
        : {
            project: {
              ...placeOf(all, project),
              ...(seesSetup
                ? {
                    environments: environments.map(({ name }) => name),
                    repositories: repositoriesIn(settings).map(({ value }) => value),
                  }
                : {}),
            },
          }),
    });
  });

  return {
    /** As whom something works that is started in a project, with what holds there then, and the rest of what was asked. */
    as: Effect.fnUntraced(function* ({ agent: said, ...asked }: AskedAs, equipped: Equipped) {
      if (said === undefined) {
        return { agent: undefined, settings: equipped.settings, asked };
      }
      const agent = yield* agentNamed(said, yield* givenTo(equipped), yield* engines.list);
      const model = agent.settings.model;
      if (
        typeof model === "object" &&
        asked.model === undefined &&
        asked.profile === undefined &&
        (asked.effort !== undefined || asked.harness !== undefined)
      ) {
        return yield* Tool.failed(
          `${agent.name} works by a profile, which has a harness and an effort of its own. Leave these out, or give a \`model\` too.`,
        );
      }
      return { agent, settings: startingAs(equipped.layers, agent), asked };
    }),
    /** What a tool answers. A script gets the value, to choose by it. */
    options: <E>(asked: Parameters<typeof look>[0], who: Asking<E>) =>
      Effect.map(look(asked, who), (value) => ({ value, text: optionsText(value) })),
    pick: Effect.fnUntraced(function* <E>(
      asked: Asked,
      where: {
        readonly settings: Resolved;
        readonly levels: Effect.Effect<ReadonlyArray<Level>, E>;
        readonly usual: Effect.Effect<Usual, Tool.ToolFailure>;
        readonly preferred?: EngineId | null;
      },
    ) {
      // As it mostly is, and nothing has to be asked for that.
      if (Object.values(asked).every((said) => said === undefined)) {
        return { work: {}, inWords: undefined };
      }
      return yield* pickWork(asked, yield* offersIn(where.settings, yield* where.levels), where);
    }),
  };
});
