import type { ImageType } from "@loft/domain/Attachment";
import type { Protocol } from "@loft/domain/Provider";
import { FailureKind } from "@loft/domain/Thread";
import type { RecordingType } from "@loft/domain/speech";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Opening } from "../Opening.ts";
import type { ModelProvider, ProvidedModel } from "./Models.ts";

export const ImageShape = Schema.Literals(["square", "landscape", "portrait"]);
export type ImageShape = typeof ImageShape.Type;
export const ImageQuality = Schema.Literals(["low", "medium", "high"]);
export type ImageQuality = typeof ImageQuality.Type;

export interface Picture {
  readonly name: string;
  readonly mimeType: ImageType;
  readonly bytes: Uint8Array;
}

export interface WantedImage {
  readonly provider: Omit<ModelProvider, "models">;
  readonly model: ProvidedModel;
  readonly prompt: string;
  /** What to change, or to go by. */
  readonly references: ReadonlyArray<Picture>;
  /** These are wishes: Loft looks at what came, and says where it is something else. */
  readonly shape?: ImageShape;
  readonly quality?: ImageQuality;
}

export interface MadeImage {
  readonly bytes: Uint8Array;
  /** The one that made it, and how well, as the provider says it. */
  readonly model?: string;
  readonly quality?: string;
  /** In tokens. */
  readonly used?: { readonly input: number; readonly output: number };
}

export interface WantedTranscript {
  readonly provider: Omit<ModelProvider, "models">;
  readonly model: ProvidedModel;
  readonly recording: { readonly mimeType: RecordingType; readonly bytes: Uint8Array };
  /** Names and words that may come up, the likeliest first. They are to be spelled so, and not to be put in. */
  readonly names: ReadonlyArray<string>;
  /** What the person wants of it in their own words, which a service that only writes down can't follow; empty if nothing. */
  readonly instructions: string;
  /** What was written before it, to go by; empty if nothing was. */
  readonly before: string;
  /** What is said may be about this, for words that are hard to hear; empty if nobody knows. It is no part of the text. */
  readonly hint: string;
}

export interface MadeTranscript {
  /** Empty where nothing was said. */
  readonly text: string;
  /** In tokens, where the provider says it. */
  readonly used?: { readonly input: number; readonly output: number };
}

/** Why nothing was made, for an agent and a person. */
export class NotMade extends Schema.TaggedError<NotMade>()("NotMade", {
  detail: Schema.String,
  /**
   * Of what kind that is, where it is known. With one of `isProviderFailure` another model may be asked. All of these but
   * `transient` are only for what the provider says of itself, as then nothing else asks that model for a while either.
   */
  kind: Schema.optionalKey(FailureKind),
  /** For how long the provider asks to wait, in milliseconds. */
  retryAfter: Schema.optionalKey(Schema.Finite),
}) {
  override get message(): string {
    return this.detail;
  }
}

export interface ImageGenerator {
  readonly makes: "image";
  /** The ways to speak to models that it knows: it is asked for all that make images and are spoken to so. */
  readonly protocols: ReadonlyArray<Protocol>;
  /**
   * Asks once. It is paid for, so nothing is asked again by itself: a request that broke may have been served all the
   * same.
   */
  readonly make: (wanted: WantedImage) => Effect.Effect<MadeImage, NotMade>;
}

export interface TranscriptGenerator {
  readonly makes: "transcript";
  /**
   * The ways to speak to models that it knows. It is asked for all that hear and are spoken to in one of these, and for
   * those that do nothing else, whose way is one of their own.
   */
  readonly protocols: ReadonlyArray<Protocol>;
  /** Asks once, as with images. */
  readonly make: (wanted: WantedTranscript) => Effect.Effect<MadeTranscript, NotMade>;
}

/** Another kind of thing that a model makes is a member here, with its own `makes`. */
export type Generator = ImageGenerator | TranscriptGenerator;

/**
 * Has models of providers make something else than an answer. Which providers there are, their keys, and who may use what
 * is as with all models: a plugin only says how they are asked.
 */
export class Generators extends Opening<Generators, Generator>()("@loft/plugin/server/Generators") {}
