import type { ProjectId } from "@loft/domain/Project";
import type { SendMessage, ThreadId } from "@loft/domain/Thread";
import { toMarkdown } from "@loft/domain/toMarkdown";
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
import type { Taken } from "#/speech/dictations.ts";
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
  const empty = () =>
    leave(() => {
      change(() => NOTHING);
    });
  const sending = (
    message: SendMessage,
    sent: { readonly draft: MessageDraft; readonly lifted: Left },
    onEnd: (isSent: boolean) => void,
  ) => {
    start(
      onSend(message, sent).pipe(
        Effect.map(() => {
          forgetValues(sent.draft.secrets ?? []);
          forgetUploads();
          onEnd(true);
        }),
        onFailed(() => {
          onEnd(false);
        }),
        // BOUNDARY: onSend promises only a message, not a tag. While the field is here it shows the failure.
        Effect.catchIf(isThere, () => Effect.void),
        orTell("Couldn't send your message"),
      ),
    );
  };
  const sendWritten = (written: MessageDraft, text: string) => {
    const message = messageOf(written, text);
    sending(message, { draft: written, lifted: empty() }, (isSent) => {
      // What was written comes back when it could not be sent, before what was written since.
      if (!isSent) {
        change((since) => withWritten(written, since));
      }
    });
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
    /** Whether what is written can go with something that is said. A command can't, as no agent is to read it. */
    isReadyWithSaid:
      !isDisabled && isComplete && secrets.every(isHeld) && slash?.isCommand(toMarkdown(kept?.document ?? {})) !== true,
    /** Takes what is written out of the field, to be sent with what is said. */
    take: (): Taken => {
      const written = change((now) => now);
      const message = messageOf(written, toMarkdown(written.document ?? {}));
      const lifted = empty();
      return {
        draft: written,
        send: ({ file, seconds }, onEnd) => {
          sending(
            { ...message, recording: { attachmentId: file.id, seconds } },
            // Where only the next page hears that it was refused, what was said comes back as a file.
            { draft: { ...written, files: [...written.files, file] }, lifted },
            onEnd,
          );
        },
      };
    },
    slash,
    send: () => {
      const text = textNow();
      if (!isDisabled && slash?.isDone(text) !== true && isReady) {
        sendWritten(kept ?? NOTHING, text);
      }
    },
  };
}
