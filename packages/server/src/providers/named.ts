import type { Modality } from "@loft/domain/Model";

const IMAGES = /image|dall-e|nano-banana/i;
const TRANSCRIPTS = /whisper|transcribe/i;
/** Services list these too, and nothing in Loft asks them. */
const OTHERS = /embed|tts|live-transcribe|(?<![a-z])review|moderation|rerank|speech|sora|veo/i;

/** What a model makes that no catalog knows, as far as its name says it. */
export const makesByName = (id: string): ReadonlyArray<Modality> | null => (IMAGES.test(id) ? ["image"] : null);

/** Whether a model does nothing but write down speech, which no catalog says of any. */
export const writesTranscripts = (id: string): boolean => TRANSCRIPTS.test(id);
/** What a model is given that no catalog knows, as far as its name says it. */
export const takesByName = (id: string): ReadonlyArray<Modality> | null => (writesTranscripts(id) ? ["audio"] : null);

/** Whether a model that a service lists is one for agents, or one that makes images or writes down speech. */
export const isOfUse = (id: string): boolean => IMAGES.test(id) || !OTHERS.test(id);
