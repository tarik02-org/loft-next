import type * as Attachment from "@loft/domain/Attachment";
import type { Capture } from "@loft/domain/Capture";
import { showHidden } from "@loft/domain/hiddenText";
import { renderMention, replaceMentions, withCitations } from "@loft/domain/Mention";
import type * as Thread from "@loft/domain/Thread";

import type { HandedOn } from "./Forwards.ts";
import type { NewMessage, Reported, SentMessage } from "./Threads.ts";

/** What a message says, with what it hands on below that. */
export const saidIn = ({ text, handed }: Pick<SentMessage, "text" | "handed">): string =>
  handed === undefined ? text : withCitations(text, handed.lines);

/** The text of an agent, which quotes nothing by itself: what it hands on was looked at, and only that is marked so. */
const withoutCitations = (text: string): string =>
  replaceMentions(text, (mention, link) =>
    mention.plugin === undefined && mention.kind === "message" && mention.comment !== undefined
      ? [renderMention({ kind: "message", id: mention.id, label: mention.label }), mention.comment].join(" ").trimEnd()
      : link,
  );

const capturesOf = (captures: ReadonlyArray<Capture>) =>
  captures.length === 0
    ? {}
    : { captures: captures.map((capture) => Object.assign({}, capture, { text: showHidden(capture.text) })) };

const asBefore = (before: Thread.UserItem["before"] = []) => (before.length === 0 ? {} : { before });

/** What a message hands on, whoever it is from. */
export const handedIn = (message: NewMessage): HandedOn | undefined =>
  message.source === "subagent"
    ? message.report.handed
    : message.source === "user" || message.source === "agent"
      ? message.handed
      : undefined;

/** Files of a message, with those that belong to what was captured. */
export const filesOf = (message: NewMessage): ReadonlyArray<Attachment.AttachmentId> => [
  ...("attachmentIds" in message ? (message.attachmentIds ?? []) : []),
  ...(message.source === "user" && message.recording !== undefined ? [message.recording.attachmentId] : []),
  ...("captures" in message ? (message.captures ?? []) : []).flatMap((capture) => capture.attachmentIds),
  ...(handedIn(message)?.attachments ?? []).map(({ id }) => id),
];

/** An answer to somebody who asked, as it is kept: what it quotes is said by who posts it. */
export const reportItemOf = (
  { handed, text, ...report }: Reported,
  attachments: ReadonlyArray<Attachment.Attachment>,
): Thread.ReportItem => ({
  _tag: "Report",
  ...report,
  text: saidIn({ text: withoutCitations(text), handed }),
  ...(attachments.length === 0 ? {} : { attachments }),
  ...capturesOf(handed?.captures ?? []),
});

/** A message as it is kept, and shown once an agent takes it. */
export const messageOf = (message: NewMessage, files: ReadonlyArray<Attachment.Attachment>): Thread.MessageItem => {
  const attachments = files.length === 0 ? {} : { attachments: files };
  switch (message.source) {
    case "user": {
      const { captures = [], handed, key, through, via, before, forwarded, sumUpFirst, recording } = message;
      return {
        _tag: "User",
        text: saidIn(message),
        ...(through === undefined ? {} : { from: "outside", access: through.name }),
        ...(via === undefined ? {} : { via }),
        ...asBefore(before),
        ...(forwarded === undefined ? {} : { forwarded }),
        ...(key === undefined ? {} : { sentAs: key }),
        ...attachments,
        ...capturesOf([...captures, ...(handed?.captures ?? [])]),
        ...(sumUpFirst === undefined ? {} : { sumUpFirst }),
        ...(recording === undefined ? {} : { recording }),
      };
    }
    case "agent":
      return {
        _tag: "User",
        text: saidIn({ ...message, text: withoutCitations(message.text) }),
        from: "agent",
        ...(message.wake === false ? { wake: false } : {}),
        ...(message.by === undefined ? {} : { by: message.by }),
        ...attachments,
        ...capturesOf(message.handed?.captures ?? []),
      };
    case "automation": {
      const { text, request, isPersons, writer, sentAs, before, forwarded, via, note } = message;
      if (writer !== undefined) {
        return {
          _tag: "User",
          text,
          from: "outside",
          writer,
          ...(sentAs === undefined ? {} : { sentAs }),
          ...(via === undefined ? {} : { via }),
          ...asBefore(before),
          ...(forwarded === undefined ? {} : { forwarded }),
          ...attachments,
        };
      }
      if (note !== undefined) {
        return {
          _tag: "User",
          text,
          from: "automation",
          note,
          ...(via === undefined ? {} : { via }),
          ...asBefore(before),
          ...attachments,
        };
      }
      return {
        _tag: "User",
        text,
        from: "automation",
        ...(isPersons === undefined ? {} : { isPersons }),
        ...(request === undefined ? {} : { request }),
        ...attachments,
      };
    }
    case "outside":
      return {
        _tag: "User",
        text: message.text,
        from: "outside",
        access: message.access.name,
        ...(message.wake === false ? { wake: false } : {}),
      };
    case "report": {
      const { text, before, via, at } = message;
      return { _tag: "User", text, from: "outside", via, ...asBefore(before), report: { at }, ...attachments };
    }
    case "subagent":
      return reportItemOf(message.report, files);
    case "call":
      return { _tag: "Outcome", ...message.outcome };
    case "event":
      return { _tag: "Wake", happenings: message.happenings };
    case "restart":
      return { _tag: "Restart", ...message.restart };
    case "answer":
      return { _tag: "User", text: message.text, from: "automation", note: message.note };
    case "loft":
      return {
        _tag: "User",
        text: message.text,
        from: "automation",
        note: message.note,
        ...(message.asksStatus === undefined ? {} : { asksStatus: true }),
      };
  }
};
