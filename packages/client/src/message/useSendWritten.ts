import type { ProjectId } from "@loft/domain/Project";
import type { SendMessage, ThreadId } from "@loft/domain/Thread";
import { useStart } from "@loft/plugin/client/start";
import { orTell } from "@loft/plugin/client/tell";
import { onFailed } from "@loft/utils/ending";
import type { Reason } from "@loft/utils/Reason";
import * as Effect from "effect/Effect";

import { withWritten } from "#/message/drafts.ts";
import type { MessageDraft } from "#/message/drafts.ts";
import { messageOf, NOTHING } from "#/message/messageDraft.ts";
import { forgetValues, isHeld } from "#/message/messageSecrets.ts";
import type { Telling } from "#/message/telling.ts";
import type { useMessageDraft } from "#/message/useMessageDraft.ts";
import { useSlashCommands } from "#/message/useSlashCommands.ts";

interface SendWrittenOptions<Left> extends Pick<
  ReturnType<typeof useMessageDraft>,
  "draft" | "files" | "change" | "forgetUploads"
> {
  readonly threadId: ThreadId | undefined;
  readonly projectId: ProjectId | undefined;
  readonly isDisabled: boolean;
  /** While a message that was sent is written anew. */
  readonly isEditing: boolean;
  readonly tell: Telling;
  /** What the field has now, in Markdown. */
  readonly textNow: () => string;
  /** Empties the field by what it is given, and answers with what the app shows of the message as it leaves. */
  readonly leave: (empty: () => void) => Left;
  readonly onSend: (
    message: SendMessage,
    sent: { readonly draft: MessageDraft; readonly lifted: Left },
  ) => Effect.Effect<unknown, Reason>;
  /** Whether the field is still there, where a person reads why something was not sent. */
  readonly isThere: () => boolean;
}

/** What is written in a field, as it is sent or done: once all of it is there, and back in the field if it was refused. */
export function useSendWritten<Left>({
  draft: kept,
  files,
  change,
  forgetUploads,
  threadId,
  projectId,
  isDisabled,
  isEditing,
  tell,
  textNow,
  leave,
  onSend,
  isThere,
}: SendWrittenOptions<Left>) {
  const start = useStart();
  const secrets = kept?.secrets ?? [];
  const isComplete = files.every(({ state }) => state._tag === "Done");
  const something = kept !== undefined || files.length > 0;
  // A file that failed is removed by hand, so nobody thinks it was sent.
  const isReady = something && !isDisabled && isComplete && secrets.every(isHeld);
  const sendWritten = (written: MessageDraft, text: string) => {
    const message = messageOf(written, text);
    const lifted = leave(() => {
      change(() => NOTHING);
    });
    start(
      onSend(message, { draft: written, lifted }).pipe(
        Effect.map(() => {
          forgetValues(secrets);
          forgetUploads();
        }),
        // What was written comes back when it could not be sent, before what was written since.
        onFailed(() => {
          change((since) => withWritten(written, since));
        }),
        // BOUNDARY: onSend promises only a message, not a tag. While the field is here it shows the failure.
        Effect.catchIf(isThere, () => Effect.void),
        orTell("Couldn't send your message"),
      ),
    );
  };
  const slash = useSlashCommands({
    threadId,
    projectId,
    draft: kept,
    change,
    send: (written, text) => {
      if (isComplete && !isDisabled) {
        sendWritten(written, text);
      } else {
        change((since) => ({ ...since, document: written.document }));
      }
    },
    tell,
    isOff: isEditing,
  });
  return {
    /** Whether anything is written, or on its way into the message. */
    something,
    isReady,
    slash,
    send: () => {
      const text = textNow();
      if (!isDisabled && slash?.isDone(text) !== true && isReady) {
        sendWritten(kept ?? NOTHING, text);
      }
    },
  };
}
