import type { Thread } from "@loft/domain/Thread";

import { draftIn, withWritten } from "#/message/drafts.ts";
import type { MessageDraft } from "#/message/drafts.ts";
import { changeMessage, isNothing, messageNow, NOTHING } from "#/message/messageDraft.ts";
import type { DraftPlace } from "#/message/messageDraft.ts";
import { uploadsHere } from "#/message/uploads.ts";
import { withViews } from "#/views/ownedViews.ts";

/** Puts a message that the server has refused into the field of its thread again, before what was written since. */
export const writeBack = ({ id, projectId }: Pick<Thread, "id" | "projectId">, written: MessageDraft): void => {
  withViews(projectId, (store) => {
    changeMessage({ store, name: draftIn(id) }, (since) => withWritten(written, since));
  });
};

/** Has what was written since in the field that a thread was started from go on in the field of that. */
export const writeOn = (from: DraftPlace, { id, projectId }: Pick<Thread, "id" | "projectId">): void => {
  const written = messageNow(from);
  if (isNothing(written)) {
    return;
  }
  withViews(projectId, (store) => {
    const to = { store, name: draftIn(id) };
    uploadsHere.move(from, to);
    changeMessage(to, (since) => withWritten(written, since));
  });
  changeMessage(from, () => NOTHING);
};
