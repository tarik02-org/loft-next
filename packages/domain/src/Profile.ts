import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { EntityScope } from "./EntityScope.ts";
import { EngineId } from "./Engine.ts";
import { wholeIn } from "./limits.ts";
import { Effort, Speed, ModelId, roomOf } from "./Model.ts";
import type { ModelFacts } from "./Model.ts";

export const ProfileId = Schema.String.pipe(Schema.brand("ProfileId"));
export type ProfileId = typeof ProfileId.Type;

export const COMPACT_PERCENT = { min: 10, max: 95 } as const;
export const COMPACT_TOKENS = { min: 4000, max: 100_000_000 } as const;
export const MAX_STEPS = { min: 1, max: 10_000 } as const;

/** What a person chooses: a model by its ID, or a profile. */
export const Chosen = Schema.Union([ModelId.check(Schema.isNonEmpty()), Schema.Struct({ profile: ProfileId })]);
export type Chosen = typeof Chosen.Type;

/** When a conversation is summed up. */
export const CompactAt = Schema.Union([
  /** Of what the model takes in. More would leave no room for the answer and the summary. */
  Schema.TaggedStruct("Percent", { percent: wholeIn(COMPACT_PERCENT) }),
  Schema.TaggedStruct("Tokens", {
    tokens: wholeIn(COMPACT_TOKENS),
  }),
]);
export type CompactAt = typeof CompactAt.Type;

/** Where nobody said when: a share of what the model takes in, or of the size from which on tokens cost more. */
export const USUAL_PERCENT = 80;
/**
 * Some models cost more from 32,000 tokens on. An agent that stayed below that would sum up all the time, and pay more
 * for it, so only larger sizes count.
 */
export const LEAST_DEARER = 100_000;

/** The most of what a model takes in that a conversation may have. */
const MOST = 0.95;

/**
 * From how many tokens on a conversation is summed up; `null` where that depends on a size that nobody knows. Without a
 * word of a profile it is a share of the `context` that is used: `contextFor` says how much that is. Who says when, says
 * it also for models whose tokens cost more from some size on, but goes not beyond a `limit` of settings.
 */
export const compactsAt = (
  at: CompactAt | null,
  facts: Pick<ModelFacts, "window" | "longestInput">,
  { context, limit }: { readonly context: number | null; readonly limit: number | undefined },
): number | null => {
  const sizes = [roomOf(facts), limit].filter((size) => typeof size === "number");
  const room = sizes.length === 0 ? null : Math.min(...sizes);
  if (at?._tag === "Tokens") {
    return room === null ? at.tokens : Math.min(at.tokens, Math.floor(room * MOST));
  }
  const size = at === null ? context : room;
  return size === null ? null : Math.floor((size * (at?.percent ?? USUAL_PERCENT)) / 100);
};

/** How an agent works, beside the model. */
const work = {
  /** `USUAL_PERCENT` without it. */
  compactAt: Schema.NullOr(CompactAt),
  /** After how many rounds of tool calls a turn ends; never without it. */
  maxSteps: Schema.NullOr(wholeIn(MAX_STEPS)),
  /** How a conversation is handed over to it: the ID of a way. What the settings say without it. */
  handover: Schema.optionalKey(Schema.String),
  /** The engine's own, by its schema. */
  options: Schema.Record(Schema.String, Schema.Json),
};

export const LONGEST_PURPOSE = 200;

/** Of several targets, a new thread gets the first, each in turn, or the one whose account has the most left. */
export const Strategy = Schema.Literals(["failover", "balance", "mostLeft"]);
export const Targets = Schema.Array(Chosen);

const named = { ...EntityScope.fields, name: Schema.NonEmptyString };

const said = {
  _tag: Schema.tagDefaultOmit("Agent"),
  ...named,
  /** What it is for, in a line: an agent that starts another one chooses by it. */
  purpose: Schema.optionalKey(Schema.NonEmptyString.check(Schema.isMaxLength(LONGEST_PURPOSE))),
  engine: EngineId,
  model: ModelId.check(Schema.isNonEmpty()),
  /** The model's default without one. */
  effort: Schema.NullOr(Effort),
  speed: Schema.optionalKey(Speed),
  ...work,
  /** After the primary model, in order. */
  targets: Schema.optionalKey(Targets),
  strategy: Schema.optionalKey(Strategy),
};

/** An engine, a model and how they work, by a name. It can be chosen wherever a model can. */
export const Profile = Schema.Struct({ id: ProfileId, ...said });
export type Profile = typeof Profile.Type;

export const SaveProfile = Schema.Struct(said);
export type SaveProfile = typeof SaveProfile.Type;

const ordered = {
  ...named,
  _tag: Schema.tagDefaultOmit("Order"),
  /** What they are asked for. Another thing that needs no agent is another word here, and `speechOffersIn` takes
   * only its own then. */
  asks: Schema.Literals(["speech"]),
  models: Schema.NonEmptyArray(ModelId.check(Schema.isNonEmpty())),
};

/**
 * A profile for what a model is asked once, without an agent: models in order, each for when the one before can't. It is
 * offered only for that, and a `Profile` never.
 */
export const ModelOrder = Schema.Struct({ id: ProfileId, ...ordered });
export type ModelOrder = typeof ModelOrder.Type;

export const SaveModelOrder = Schema.Struct(ordered);
export type SaveModelOrder = typeof SaveModelOrder.Type;

/** All that a person calls a profile. */
export const AnyProfile = Schema.Union([ModelOrder, Profile]);
export type AnyProfile = typeof AnyProfile.Type;

export const SaveAnyProfile = Schema.Union([SaveModelOrder, SaveProfile]);
export type SaveAnyProfile = typeof SaveAnyProfile.Type;

/** Those that an agent can work with. */
export const agentsOf = (profiles: ReadonlyArray<AnyProfile>): ReadonlyArray<Profile> =>
  profiles.filter((one) => one._tag === "Agent");

/** What a thread has of its profile, beside the model: it goes on with this when the profile is deleted. */
export const Setup = Schema.Struct({ profile: Schema.String, ...work });
export type Setup = typeof Setup.Type;

const decodeChosen = Schema.decodeUnknownOption(Chosen);
/** The same out of what a plugin or an engine keeps as its own; nothing where it is something else. */
export const chosenIn = (value: unknown): Chosen | undefined => Option.getOrUndefined(decodeChosen(value));
