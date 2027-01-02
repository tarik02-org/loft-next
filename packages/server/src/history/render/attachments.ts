import { Attachment } from "@loft/domain/Attachment";
import type { AttachmentId } from "@loft/domain/Attachment";
import { tagged } from "@loft/domain/messageTags";
import * as Schema from "effect/Schema";

import { escaped } from "./outside.ts";
import type { ImageNumbers } from "./spokenOf.ts";

/** An attachment, and where the agent finds it among the project's files. */
const Placed = Schema.Struct({ ...Attachment.fields, path: Schema.String });
type Placed = typeof Placed.Type;
const Listed = Schema.Struct({
  number: Schema.optionalKey(Schema.Int),
  ...Placed.fields,
  shownAs: Schema.optionalKey(Schema.String),
  note: Schema.optionalKey(Schema.String),
});

const encodeList = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Listed)));

const RECORDING_NOTE =
  "The person said this message, or a part of it. A model wrote down the words, and may have misheard. If they make no sense, `transcribe` has it listened to again, with a `hint`.";
export const UNDECODABLE_IMAGE_NOTE = "Image couldn't be decoded; attached as a plain file.";

/** The files of a message as an agent reads of them, with their numbers if its text speaks of them by these. */
export const renderAttached = (
  attachments: ReadonlyArray<Placed>,
  options?: {
    readonly images?: ImageNumbers;
    readonly undecodable?: ReadonlySet<AttachmentId>;
    readonly recording?: AttachmentId;
  },
): string =>
  tagged("attachments", [
    escaped(
      encodeList(
        attachments.map((one, index) => {
          const image = options?.images?.get(one.id);
          const isUndecodable = options?.undecodable?.has(one.id) === true;
          return {
            ...(options?.images === undefined ? {} : { number: index + 1 }),
            ...one,
            ...(image === undefined ? {} : { shownAs: `image ${image} of this message` }),
            ...(isUndecodable ? { note: UNDECODABLE_IMAGE_NOTE } : {}),
            ...(one.id === options?.recording ? { note: RECORDING_NOTE } : {}),
          };
        }),
      ),
    ),
  ]);
