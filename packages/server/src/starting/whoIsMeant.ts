import type { EngineId } from "@loft/domain/Engine";
import { effortsWithin, limitsFor } from "@loft/domain/howModelsWork";
import type { ImageModel } from "@loft/domain/imageModels";
import type { Level } from "@loft/domain/Level";
import { Effort, partsOf } from "@loft/domain/Model";
import type { Model, ModelId } from "@loft/domain/Model";
import type { Chosen, Profile } from "@loft/domain/Profile";
import type { Resolved } from "@loft/domain/Settings";
import type { SpeechOffers } from "@loft/domain/speechModels";
import { eachModel, routesFor } from "@loft/domain/whoRuns";
import * as Tool from "@loft/engine/Tool";
import * as SearchWords from "@loft/utils/SearchWords";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { AskedWork } from "../threads/Threads.ts";

/** What whoever starts something in a place may choose there. */
export interface Offers {
  readonly settings: Resolved;
  readonly models: ReadonlyArray<Model>;
  readonly engines: ReadonlyArray<{ readonly id: EngineId; readonly name: string }>;
  readonly profiles: ReadonlyArray<Profile>;
  /** Those that go no further than who starts it. */
  readonly levels: ReadonlyArray<Level>;
}

const optional = (description: string) => Schema.optionalKey(Schema.String.annotate({ description }));
/** What a tool that starts something takes, as the picker has it. What each is, the instructions of an agent say. */
export const MODEL_CHOICE = {
  model: Schema.optionalKey(Schema.String),
  agent: Schema.optionalKey(Schema.String),
  effort: Schema.optionalKey(Effort),
  profile: Schema.optionalKey(Schema.String),
};
export const WORK = {
  ...MODEL_CHOICE,
  level: Schema.optionalKey(Schema.String),
};
/** The same for a program outside, which has only the tool. */
export const WORK_OUTSIDE = {
  model: optional(
    "Only if the person or the task asks for another than the usual one: its ID, or what the person calls it. `start_options` says what there is, also for the four below",
  ),
  agent: optional("What runs the model, such as `Pi`"),
  effort: Schema.optionalKey(Effort),
  profile: optional("In place of these three: a model with how it works, by its name"),
  level: optional("How far it goes without asking, such as `Read`: as far as you, or less"),
} satisfies typeof WORK;
export interface Asked {
  readonly model?: string;
  readonly agent?: string;
  readonly effort?: Effort;
  readonly profile?: string;
  readonly level?: string;
}

/** Those that are called so, or else all that have each of the words in one of their names. */
export const called = <One>(
  said: string,
  all: ReadonlyArray<One>,
  namesOf: (one: One) => ReadonlyArray<string>,
): ReadonlyArray<One> => {
  const name = SearchWords.fold(said.trim());
  const exactly = all.filter((one) => namesOf(one).some((other) => SearchWords.fold(other) === name));
  const words = SearchWords.of(said.replaceAll(/[-_/]/g, " "));
  return exactly.length > 0 ? exactly : all.filter((one) => SearchWords.areIn(namesOf(one).join(" "), words));
};

const MOST_NAMED = 12;
export const listed = (names: ReadonlyArray<string>, rest = "which `start_options` finds"): string =>
  names.length <= MOST_NAMED
    ? names.join(", ")
    : `${names.slice(0, MOST_NAMED).join(", ")} and ${names.length - MOST_NAMED} more, ${rest}`;

/** The one that is meant, or what it could be. */
const theOne = <One>(
  said: string,
  what: string,
  {
    found,
    all,
    nameOf,
    rest,
  }: {
    readonly found: ReadonlyArray<One>;
    readonly all: ReadonlyArray<One>;
    readonly nameOf: (one: One) => string;
    /** How to find those that are too many to name. */
    readonly rest?: string;
  },
): Effect.Effect<One, Tool.ToolFailure> => {
  const [first] = found;
  if (first !== undefined && found.length === 1) {
    return Effect.succeed(first);
  }
  const could = first === undefined ? all : found;
  return Tool.failed(
    [
      first === undefined ? `There is no ${what} “${said}” to choose.` : `“${said}” is not one ${what} alone.`,
      could.length === 0 ? "There is none." : `Choose from: ${listed(could.map(nameOf), rest)}`,
    ].join(" "),
  );
};

export type Ways = ReturnType<typeof eachModel<Model>>[number];
const namesOfModel = ({ id, name, made }: Pick<Model, "id" | "name" | "made">) => [
  id,
  name,
  partsOf(id).name,
  ...(made === undefined ? [] : [made]),
];
/** Models by a name or a part of one, each with all its ways. */
export const modelsCalled = (said: string, { settings, models }: Offers): ReadonlyArray<Ways> =>
  called(said, eachModel(settings, models), (ways) => ways.flatMap(namesOfModel));
export const imageModelsCalled = (said: string, all: ReadonlyArray<ImageModel>): ReadonlyArray<ImageModel> =>
  called(said, all, namesOfModel);
export const imageModelNamed = (said: string, all: ReadonlyArray<ImageModel>) =>
  theOne(said, "image model", { found: imageModelsCalled(said, all), all, nameOf: ({ id }) => id });
/** What writes down speech, by the name of a model or of a profile for that. */
export const speechChoiceNamed = (said: string, { models, orders }: SpeechOffers) => {
  const all: ReadonlyArray<{ readonly names: ReadonlyArray<string>; readonly name: string; readonly chosen: Chosen }> =
    [
      ...orders.map(({ id, name }) => ({ names: [name], name, chosen: { profile: id } })),
      ...models.map((model) => ({ names: namesOfModel(model), name: model.id, chosen: model.id })),
    ];
  const isWhole = (name: string) => SearchWords.fold(name) === SearchWords.fold(said.trim());
  // With a provider, no other one may hear it instead.
  const found = called(said, all, ({ names }) => names).filter(
    ({ names }) => !said.includes("/") || names.some(isWhole),
  );
  return Effect.map(
    theOne(said, "model that writes down speech", {
      found,
      all,
      nameOf: ({ name }) => name,
      rest: "of which a longer part of the name finds one",
    }),
    ({ chosen }) => chosen,
  );
};
const isCurrent = ([{ superseded }]: Ways) => !superseded;

export const agentNamed = ({ engines }: Pick<Offers, "engines">, id: EngineId): string =>
  engines.find((one) => one.id === id)?.name ?? id;

/** Those that may be chosen for a model as an engine runs it. */
export const effortsOf = (settings: Resolved, model: Model): ReadonlyArray<Effort> =>
  // Where nobody knows whether it thinks, whoever starts it may say so.
  effortsWithin(
    model.facts.efforts === null ? Effort.literals : model.efforts,
    limitsFor(settings, model).effort?.value,
  );

/** What works where nobody says what, in a place. */
export interface Usual {
  readonly model: ModelId;
  readonly engine: EngineId | null;
}

export interface Picked {
  readonly work: AskedWork;
  /** For the person; none where nothing was asked for. */
  readonly inWords: string | undefined;
}

/** What somebody asks for, by the names that they have for it. It fails with what could be chosen instead. */
export const pickWork = Effect.fnUntraced(function* (
  { model: modelSaid, agent, effort, profile: profileSaid, level: levelSaid }: Asked,
  offers: Offers,
  /** `preferred` runs what settings name nothing for. */
  {
    usual,
    preferred,
  }: { readonly usual: Effect.Effect<Usual, Tool.ToolFailure>; readonly preferred?: EngineId | null },
): Effect.fn.Return<Picked, Tool.ToolFailure> {
  const { settings, models, engines, profiles, levels } = offers;
  const level =
    levelSaid === undefined
      ? undefined
      : yield* theOne(levelSaid, "level", {
          found: called(levelSaid, levels, ({ id, name }) => [id, name]),
          all: levels,
          nameOf: ({ name }) => name,
        });
  const picked = (work: Omit<AskedWork, "level">, words: ReadonlyArray<string>): Picked => {
    const all = [...words, ...(level === undefined ? [] : [`level ${level.name}`])];
    return {
      work: { ...work, ...(level === undefined ? {} : { level: level.id }) },
      inWords: all.length === 0 ? undefined : all.join(", "),
    };
  };
  const isPlain = modelSaid !== undefined || agent !== undefined || effort !== undefined;
  if (profileSaid !== undefined) {
    if (isPlain) {
      return yield* Tool.failed(
        "A profile has a model, an agent and an effort of its own. Give either `profile` or the others.",
      );
    }
    const { id, name } = yield* theOne(profileSaid, "profile", {
      found: called(profileSaid, profiles, (one) => [one.name]),
      all: profiles,
      nameOf: (one) => one.name,
    });
    return picked({ model: { profile: id } }, [name]);
  }
  if (!isPlain) {
    return picked({}, []);
  }

  const before = modelSaid === undefined ? yield* usual : undefined;
  const named = Effect.fnUntraced(function* (said: string) {
    const all = eachModel(settings, models);
    const found = modelsCalled(said, offers);
    const current = found.filter(isCurrent);
    const ways = yield* theOne(said, "model", {
      // Who says no number means the newest.
      found: found.length > 1 && current.length > 0 ? current : found,
      all: all.filter(isCurrent),
      nameOf: ([{ id }]) => id,
    });
    return ways.find(({ id }) => id === said.trim())?.id ?? ways[0].id;
  });
  const model = before?.model ?? (yield* named(modelSaid ?? ""));
  const ways = routesFor(settings, models, model, preferred);
  const able = engines.filter(({ id }) => ways.some(({ engine }) => engine === id));
  const name = ways[0]?.name ?? model;
  const runner =
    agent === undefined
      ? before?.engine
      : (yield* theOne(agent, `agent for ${name}`, {
          found: called(agent, able, (one) => [one.id, one.name]),
          all: able,
          nameOf: (one) => one.name,
        })).id;
  const own = runner ? ways.filter(({ engine }) => engine === runner) : ways;
  // Through the provider that was named, if that can.
  const way = (runner ? own.find(({ id }) => id === model) : undefined) ?? own[0];
  if (way === undefined) {
    return yield* Tool.failed(`${name} cannot be used there. Say another \`model\`.`);
  }
  const efforts = effortsOf(settings, way);
  if (effort !== undefined && !efforts.includes(effort)) {
    return yield* Tool.failed(
      `${name} has no effort “${effort}” there with ${agentNamed(offers, way.engine)}. Choose from: ${efforts.join(", ")}`,
    );
  }
  return picked(
    {
      ...(runner ? { model: way.id, engine: way.engine } : { model }),
      ...(effort === undefined ? {} : { effort }),
    },
    [
      name,
      ...(agent === undefined ? [] : [agentNamed(offers, way.engine)]),
      ...(effort === undefined ? [] : [`${effort} effort`]),
    ],
  );
});
