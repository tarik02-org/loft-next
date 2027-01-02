import * as Schema from "effect/Schema";

import { EngineId } from "./Engine.ts";
import { Effort, Speed, ModelId } from "./Model.ts";

/** Chooses among the others by what there is to hand over. */
export const AUTOMATIC = "automatic";
export const RECORD = "record";
export const RETURN = "return";

/** A way to hand a conversation over to an engine that does not know it: `docs/internals/context.md`. */
export const HandoverWay = Schema.Struct({
  /** `record` and `return` are Loft's; those of plugins are `<plugin>/<id>`. */
  id: Schema.String,
  name: Schema.String,
});
export type HandoverWay = typeof HandoverWay.Type;

/** Another engine was chosen or had spoken last; it cannot fork, or Loft had it forget; it lost its own record. */
export const HandoverReason = Schema.Literals(["engine", "fork", "lost"]);
export type HandoverReason = typeof HandoverReason.Type;

/** What the app says of a record. */
export const RecordDetails = Schema.Struct({ isWhole: Schema.Boolean });
export type RecordDetails = typeof RecordDetails.Type;

/** What somebody chose: a way, with options that its plugin reads. */
export const HandoverChoice = Schema.Struct({ way: Schema.NonEmptyString, options: Schema.optionalKey(Schema.Json) });
export type HandoverChoice = typeof HandoverChoice.Type;

/** What a way takes now, more or less. */
export const HandoverOption = Schema.Struct({
  ...HandoverWay.fields,
  /** All that models read and write for it. */
  tokens: Schema.Int,
  /** In US dollars; `null` where a price is not known. */
  cost: Schema.NullOr(Schema.Finite),
  /** What is set of it now, by this thread or the settings. */
  options: Schema.Json,
  /** For the app's half of its plugin, to say what it does here. */
  details: Schema.optionalKey(Schema.Json),
});
export type HandoverOption = typeof HandoverOption.Type;

/** Who had the conversation last, and with what: what the thread goes back to if somebody takes the switch back. */
export const HandoverFrom = Schema.Struct({
  engine: EngineId,
  /** What the engine is called. */
  name: Schema.String,
  /** None if nothing was written down of it. */
  model: Schema.NullOr(ModelId),
  effort: Schema.NullOr(Effort),
  speed: Schema.optionalKey(Speed),
  /** The name of the profile that it was set by. */
  profile: Schema.NullOr(Schema.String),
});
export type HandoverFrom = typeof HandoverFrom.Type;

/** What happens with the next message, as it goes to an engine that does not know the conversation. */
export const HandoverPreview = Schema.Struct({
  /** The name of the engine. */
  engine: Schema.String,
  because: HandoverReason,
  /** `null` if its session is forgotten. */
  from: Schema.NullOr(HandoverFrom),
  /** The position of the last thing that this knows of: a handover after it is this one. */
  upTo: Schema.Int,
  /** Those that can be done. */
  options: Schema.Array(HandoverOption),
  /** The one that is done. */
  way: Schema.String,
  /** The one that a person said for this time; `null` if it is by the settings. */
  said: Schema.NullOr(Schema.String),
  /** One that was said, here or in the settings, and is not there, as its plugin is off. */
  missing: Schema.NullOr(Schema.String),
  /** The ID of the message that it is done for, if one waits by now. */
  carrier: Schema.optionalKey(Schema.String),
});
export type HandoverPreview = typeof HandoverPreview.Type;
