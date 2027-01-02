import { mentionHref } from "@loft/domain/Mention";
import { Effort, Speed, speedFor, Modality, ModelId, Price } from "@loft/domain/Model";
import type { ImageModel } from "@loft/domain/imageModels";
import type { Project, ProjectId } from "@loft/domain/Project";
import { byId, lineTo } from "@loft/domain/projectTree";
import { workFor } from "@loft/domain/howModelsWork";
import { eachModel } from "@loft/domain/whoRuns";
import * as Schema from "effect/Schema";
import type { Choice } from "../profiles/Profiles.ts";

import { harnessNamed, effortsOf } from "./whoIsMeant.ts";
import type { Offers, Ways } from "./whoIsMeant.ts";

// What an agent can start, and with what: the answer of `start_options`. A script has it as it stands here.

const Works = Schema.Struct({
  /** Its name, if it works by one. */
  profile: Schema.optionalKey(Schema.String),
  model: ModelId,
  harness: Schema.NullOr(Schema.String),
  /** Left out where nobody offers the model now. */
  effort: Schema.optionalKey(Effort),
  speed: Schema.optionalKey(Speed),
});
export type Works = typeof Works.Type;

const Place = Schema.Struct({
  link: Schema.String,
  name: Schema.String,
  /** What it is inside of, from the top. */
  inside: Schema.Array(Schema.String),
});

const known = {
  name: Schema.String,
  /** In tokens. */
  window: Schema.NullOr(Schema.Int),
};

/** In US dollars for a million tokens. */
const Rate = Schema.NullOr(Schema.Struct({ input: Schema.Finite, output: Schema.Finite }));

/** What `generate_image` can have an image made by. */
const ImageMaker = Schema.Struct({
  model: ModelId,
  name: Schema.String,
  maker: Schema.String,
  /** Whether it can change images or go by them; `null` where nobody knows. */
  takesReferences: Schema.NullOr(Schema.Boolean),
  price: Rate,
});
export type ImageMaker = typeof ImageMaker.Type;

/** What there is to choose from in a place. */
const Choices = Schema.TaggedStruct("Choices", {
  /** The thread that asks. */
  own: Schema.optionalKey(Schema.Struct({ ...Works.fields, level: Schema.String })),
  /** The project that was asked about. */
  project: Schema.optionalKey(
    Schema.Struct({
      ...Place.fields,
      /** Left out for a program outside, which is not told how a project is set up. */
      environments: Schema.optionalKey(Schema.Array(Schema.String)),
      repositories: Schema.optionalKey(Schema.Array(Schema.String)),
    }),
  ),
  usual: Schema.Struct({
    thread: Schema.optionalKey(Works),
    subagent: Schema.optionalKey(Works),
    image: Schema.optionalKey(ModelId),
  }),
  /** Those that the person has set up, and that can be given work there. Left out where there is none. */
  agents: Schema.optionalKey(
    Schema.Array(Schema.Struct({ agent: Schema.String, purpose: Schema.optionalKey(Schema.String) })),
  ),
  profiles: Schema.Array(
    Schema.Struct({ ...Works.fields, profile: Schema.String, purpose: Schema.optionalKey(Schema.String) }),
  ),
  /** Without those that a newer one has replaced. */
  models: Schema.Array(
    Schema.Struct({
      model: ModelId,
      ...known,
      /** The one first that runs it where nobody says which. */
      harnesses: Schema.Array(Schema.String),
      efforts: Schema.Array(Effort),
      price: Rate,
    }),
  ),
  /** Left out where nothing makes images. */
  imageModels: Schema.optionalKey(Schema.Array(ImageMaker)),
  /** No further than whoever asks goes. */
  levels: Schema.Array(Schema.String),
  /** How many more may be at work. */
  room: Schema.optionalKey(
    Schema.Struct({ subagents: Schema.Int, threadsAndProjects: Schema.optionalKey(Schema.Int) }),
  ),
});
type Choices = typeof Choices.Type;

/** All that is known of some models. */
const Models = Schema.TaggedStruct("Models", {
  models: Schema.Array(
    Schema.Struct({
      ...known,
      longestAnswer: Schema.NullOr(Schema.Int),
      takes: Schema.NullOr(Schema.Array(Modality)),
      price: Schema.NullOr(Price),
      isSuperseded: Schema.Boolean,
      /** The one first that is taken where nobody says which. */
      ways: Schema.Array(
        Schema.Struct({
          model: ModelId,
          harness: Schema.String,
          efforts: Schema.Array(Effort),
          /** Its provider is at a limit until then, in milliseconds since the epoch. */
          limitedUntil: Schema.optionalKey(Schema.Finite),
        }),
      ),
    }),
  ),
  imageModels: Schema.optionalKey(Schema.Array(ImageMaker)),
});

const Places = Schema.TaggedStruct("Projects", { projects: Schema.Array(Place) });

export const StartOptions = Schema.Union([Choices, Models, Places]);
export type StartOptions = typeof StartOptions.Type;

type Place = typeof Place.Type;
export const placeOf = (all: ReadonlyArray<Project>, { id, name, parentId }: Project): Place => ({
  link: mentionHref({ kind: "project", id }),
  name,
  inside: lineTo<ProjectId, Project>(byId(all), parentId).map((one) => one.name),
});

/** What a choice comes to there. */
export const worksWith = (
  offers: Offers,
  {
    model,
    engine,
    effort,
    speed,
    profile,
  }: Pick<Choice, "model" | "engine" | "effort" | "speed"> & { readonly profile?: string | undefined },
  isSubagent = false,
): Works => {
  const found = offers.models.find((one) => one.id === model && one.engine === engine);
  return {
    ...(speedFor(found, speed) === "normal" || speed === undefined ? {} : { speed }),
    ...(profile === undefined ? {} : { profile }),
    model,
    harness: engine === null ? null : harnessNamed(offers, engine),
    ...(found === undefined ? {} : { effort: workFor(offers.settings, found, engine, { effort }, isSubagent).effort }),
  };
};

const rateOf = (price: Price | null) => (price === null ? null : { input: price.input, output: price.output });
export const imageMaker = ({ id, name, vendor, takes, price }: ImageModel): ImageMaker => ({
  model: id,
  name,
  maker: vendor,
  takesReferences: takes === null ? null : takes.includes("image"),
  price: rateOf(price),
});

export const choicesIn = (
  offers: Offers,
  more: Pick<Choices, "agents" | "imageModels" | "own" | "project" | "usual" | "room">,
): Choices => ({
  _tag: "Choices",
  ...more,
  profiles: offers.profiles.map(({ name, purpose, ...profile }) => ({
    ...worksWith(offers, profile),
    profile: name,
    ...(purpose === undefined ? {} : { purpose }),
  })),
  models: eachModel(offers.settings, offers.models).flatMap(([usual, ...others]) =>
    usual.superseded
      ? []
      : [
          {
            model: usual.id,
            name: usual.name,
            harnesses: [...new Set([usual, ...others].map(({ engine }) => harnessNamed(offers, engine)))],
            efforts: effortsOf(offers.settings, usual),
            window: usual.facts.window,
            price: rateOf(usual.facts.price),
          },
        ],
  ),
  levels: offers.levels.map(({ name }) => name),
});

interface AtLimit {
  readonly model: ModelId;
  readonly engine: string | null;
  readonly until: number;
}
export const modelsIn = (
  offers: Offers,
  found: ReadonlyArray<Ways>,
  atLimit: ReadonlyArray<AtLimit>,
  images: ReadonlyArray<ImageModel>,
): typeof Models.Type => ({
  _tag: "Models",
  ...(images.length === 0 ? {} : { imageModels: images.map(imageMaker) }),
  models: found.map((ways) => {
    const [{ name, superseded, facts }] = ways;
    const { window, longestAnswer, takes, price } = facts;
    return {
      name,
      window,
      longestAnswer,
      takes,
      price,
      isSuperseded: superseded,
      ways: ways.map((way) => {
        const until = atLimit
          .filter(({ model, engine }) => model === way.id && engine === way.engine)
          .map((one) => one.until);
        return {
          model: way.id,
          harness: harnessNamed(offers, way.engine),
          efforts: effortsOf(offers.settings, way),
          ...(until.length === 0 ? {} : { limitedUntil: Math.max(...until) }),
        };
      }),
    };
  }),
});
