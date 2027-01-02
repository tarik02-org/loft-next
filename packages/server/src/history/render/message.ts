import * as Excerpt from "@loft/utils/Excerpt";
import type { Attachment, AttachmentId } from "@loft/domain/Attachment";
import { writerOf } from "@loft/domain/Speaker";
import type * as Thread from "@loft/domain/Thread";
import type { BesideKind } from "@loft/domain/ThreadContext";

import { renderAttached } from "./attachments.ts";
import { renderAutomation, renderNote } from "./automation.ts";
import { renderCaptures } from "./captures.ts";
import { quoting } from "./citations.ts";
import { renderCredentials } from "./credentials.ts";
import { renderFolders } from "./folders.ts";
import { renderLineComments } from "./lineComments.ts";
import { renderOutcome } from "./outcome.ts";
import { renderReport } from "./report.ts";
import { renderRestart } from "./restart.ts";
import { speaksOf } from "./spokenOf.ts";
import type { ImageNumbers } from "./spokenOf.ts";
import { renderBefore, renderProgram, renderReported, renderTold, renderVia, renderWritten } from "./told.ts";
import { renderTickets } from "./tickets.ts";
import { renderWake } from "./wake.ts";

export interface RenderOptions {
  readonly inbox?: string;
  /** Stands in the tags around what is from outside, whose writers cannot know it. */
  readonly boundary: string;
  /** Where files are for the agent. */
  readonly paths: ReadonlyMap<AttachmentId, string>;
  /** Set where the model is shown images right with it. */
  readonly images?: ImageNumbers;
  /** Image attachments that could not be decoded and so fall back to plain files. */
  readonly undecodable?: ReadonlySet<AttachmentId>;
}
const NO_IMAGES: ImageNumbers = new Map();

/** For the message with an ID, which nobody outside knows. */
export const boundaryOf = (messageId: string): string => messageId.slice(0, 8);

/** What comes with a message in a text of its own. */
interface Beside {
  readonly kind: BesideKind;
  readonly count: number;
  readonly text: string;
}

const placedIn = (attachments: ReadonlyArray<Attachment>, paths: RenderOptions["paths"]) =>
  attachments.map(({ id, name, mimeType, size }) => ({ id, name, mimeType, size, path: paths.get(id) ?? name }));

/** What a message says to an agent, and what comes behind that. */
export function partsOfMessage(
  message: Thread.MessageItem,
  { boundary, paths, images = NO_IMAGES, undecodable }: RenderOptions,
): { readonly text: string; readonly beside: ReadonlyArray<Beside> } {
  switch (message._tag) {
    case "User": {
      const {
        from,
        note,
        by,
        access,
        writer,
        via,
        before = [],
        forwarded,
        report,
        request,
        attachments = [],
        captures = [],
        folders = [],
        tickets = [],
        credentials = [],
        recording,
      } = message;
      const { citations: cited = [], lineComments: commented = [] } = message;
      const { isAny, numbered, ofCited } = speaksOf(
        [message.text, ...commented.map(({ comment }) => comment)],
        message,
        cited,
      );
      const said = numbered(message.text);
      const citations = cited.map(ofCited);
      const lineComments = commented.map((one) => Object.assign({}, one, { comment: numbered(one.comment) }));
      const quoter = writerOf(message) === "person" ? "person" : "agent";
      const quoted = quoting(said, citations, boundary, quoter);
      // What an automation or a program sends has neither quotations nor captures.
      const { text, quotations } =
        note !== undefined
          ? { text: renderNote(said, via), quotations: undefined }
          : from === "automation"
            ? { text: renderAutomation(said, request), quotations: undefined }
            : writer !== undefined
              ? { text: renderWritten(said, { writer, via, forwarded }, boundary), quotations: undefined }
              : report !== undefined
                ? { text: renderReported(said, { at: report.at, via }, boundary), quotations: undefined }
                : from === "outside"
                  ? { text: renderProgram(said, access ?? "", boundary), quotations: undefined }
                  : by === undefined && from !== "agent"
                    ? via === undefined
                      ? quoted
                      : forwarded === undefined
                        ? { ...quoted, text: renderVia(quoted.text, via) }
                        : { text: renderVia(said, via, forwarded), quotations: undefined }
                    : { ...quoted, text: renderTold(quoted.text, by, boundary) };
      const files = placedIn(attachments, paths);
      return {
        text,
        beside: [
          ...(before.length === 0
            ? []
            : [{ kind: "captures" as const, count: before.length, text: renderBefore(before, boundary) }]),
          ...(quotations === undefined ? [] : [{ kind: "quotations" as const, ...quotations }]),
          ...(lineComments.length === 0
            ? []
            : [
                {
                  kind: "comments" as const,
                  count: lineComments.length,
                  text: renderLineComments(lineComments, boundary),
                },
              ]),
          ...(captures.length === 0
            ? []
            : [
                {
                  kind: "captures" as const,
                  count: captures.length,
                  text: renderCaptures(captures, boundary, quoter, isAny),
                },
              ]),
          ...(files.length === 0
            ? []
            : [
                {
                  kind: "files" as const,
                  count: files.length,
                  text: renderAttached(files, {
                    ...(isAny ? { images } : {}),
                    ...(undecodable === undefined ? {} : { undecodable }),
                    ...(recording === undefined ? {} : { recording: recording.attachmentId }),
                  }),
                },
              ]),
          ...(folders.length === 0
            ? []
            : [{ kind: "folders" as const, count: folders.length, text: renderFolders(folders) }]),
          ...(tickets.length === 0
            ? []
            : [{ kind: "tickets" as const, count: tickets.length, text: renderTickets(tickets) }]),
          ...(credentials.length === 0
            ? []
            : [{ kind: "credentials" as const, count: credentials.length, text: renderCredentials(credentials) }]),
        ],
      };
    }
    case "Report": {
      const { citations = [], captures = [], attachments = [] } = message;
      const { isAny, numbered, ofCited } = speaksOf([message.text], message, citations);
      const { text, quotations } = quoting(numbered(message.text), citations.map(ofCited), boundary, "agent");
      const files = placedIn(attachments, paths);
      return {
        text: renderReport({ ...message, text }, boundary),
        beside: [
          ...(quotations === undefined ? [] : [{ kind: "quotations" as const, ...quotations }]),
          ...(captures.length === 0
            ? []
            : [
                {
                  kind: "captures" as const,
                  count: captures.length,
                  text: renderCaptures(captures, boundary, "agent", isAny),
                },
              ]),
          ...(files.length === 0
            ? []
            : [
                {
                  kind: "files" as const,
                  count: files.length,
                  text: renderAttached(files, {
                    ...(isAny ? { images } : {}),
                    ...(undecodable === undefined ? {} : { undecodable }),
                  }),
                },
              ]),
        ],
      };
    }
    case "Outcome": {
      const saved = (message.attachments ?? []).map(({ id, name }) => paths.get(id) ?? name);
      const fallback = (message.images ?? [])
        .filter(({ id }) => undecodable?.has(id) === true)
        .map(({ id, name }) => paths.get(id) ?? name);
      return { text: renderOutcome(message, boundary, saved, fallback), beside: [] };
    }
    case "Wake":
      return { text: message.happenings.length === 0 ? "" : renderWake(message.happenings), beside: [] };
    case "Restart":
      return { text: renderRestart(message), beside: [] };
  }
}

/** Only a delivered message has an inbox ID the agent can use to read it in full. */
export function renderMessage(message: Thread.MessageItem, options: RenderOptions): string {
  const { text, beside } = partsOfMessage(message, options);
  const whole = [text, ...beside.map((one) => one.text)].filter((one) => one !== "").join("\n\n");
  if (
    options.inbox !== undefined &&
    (message._tag === "Report" || (message._tag === "User" && message.from === "agent"))
  ) {
    const { boundary, inbox } = options;
    if (whole.length > 6000) {
      const preview = message.text.length > 1500 ? `${Excerpt.clip(message.text, 1500)}…` : message.text;
      const more = `Only the beginning is shown. Read the whole message with \`read_thread({ inbox: "${inbox}" })\`.`;
      return message._tag === "Report"
        ? renderReport({ ...message, text: preview }, boundary, more)
        : renderTold(preview, message.by, boundary, more);
    }
  }
  return whole;
}
