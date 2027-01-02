import type { Credential } from "@loft/domain/Credential";
import { isAttached, renderMention, replaceMentions } from "@loft/domain/Mention";
import type { Project } from "@loft/domain/Project";
import { ZoneId } from "@loft/domain/Zone";
import type { Zone } from "@loft/domain/Zone";
import { isIn } from "@loft/domain/Zones";
import { changeDraftOf } from "@loft/plugin/client/drafts";
import type { ListedStore } from "@loft/plugin/client/view";
import * as Plural from "@loft/utils/Plural";
import * as Schema from "effect/Schema";

import { keyOfFile, renamedIn, withoutNamed } from "#/message/attached.ts";
import { MessageDraft, withWritten } from "#/message/drafts.ts";
import { firstWords, linesOf } from "#/message/firstWords.ts";
import { NOTHING } from "#/message/messageDraft.ts";

// Messages that somebody has put away, to go on with them later and anywhere. Each is a draft of its own kind.

export const STASH = "stash";

export const Stashed = Schema.Struct({
  message: MessageDraft,
  /** What it was written in, as it was called then. */
  from: Schema.String,
  /** The zone of that. */
  zoneId: ZoneId,
});
export type Stashed = typeof Stashed.Type;

/** By which it is told what belongs to which zone. */
interface ZonesOfThings {
  readonly zones: ReadonlyArray<Pick<Zone, "id">>;
  readonly projects: ReadonlyArray<Pick<Project, "id" | "zoneId">>;
  readonly credentials: ReadonlyArray<Pick<Credential, "ref" | "zones" | "projectId">>;
}

type Beside = Pick<MessageDraft, "captures" | "citations" | "lineComments" | "secrets">;

/** A message with these beside its text, of which some may be none. */
const made = (
  text: Pick<MessageDraft, "document" | "files">,
  { captures = [], citations = [], lineComments = [], secrets = [] }: Beside,
): MessageDraft => ({
  ...text,
  ...(captures.length === 0 ? {} : { captures }),
  ...(citations.length === 0 ? {} : { citations }),
  ...(lineComments.length === 0 ? {} : { lineComments }),
  ...(secrets.length === 0 ? {} : { secrets }),
});

interface Parted {
  readonly goes: MessageDraft;
  /** What is not for the zone that it goes to; nothing if all of it goes. */
  readonly stays: MessageDraft | undefined;
}

/**
 * What of a message may go into a zone. Its words, files and folders are the person's, and go anywhere, as does what it
 * cites, which the person hands on. What is of something in another zone does not: lines and pages that it has, and
 * secrets of the keychain. `from` is where the message was written, which these do not say themselves.
 */
export function partedFor(message: MessageDraft, from: ZoneId, to: ZoneId, known: ZonesOfThings): Parted {
  const { captures = [], lineComments = [], secrets = [], ...own } = message;
  if (known.zones.length < 2) {
    return { goes: message, stays: undefined };
  }
  const given = Map.groupBy(secrets, (secret) => {
    const credential = secret._tag === "Stored" ? known.credentials.find(({ ref }) => ref === secret.ref) : undefined;
    const home = known.projects.find(({ id }) => id === credential?.projectId);
    return credential === undefined || (home === undefined ? isIn(credential.zones, to) : home.zoneId === to);
  });
  const isFromHere = from === to;
  const left = {
    captures: isFromHere ? [] : captures,
    lineComments: isFromHere ? [] : lineComments,
    secrets: given.get(false) ?? [],
  };
  if (countOf(left) === 0) {
    return { goes: message, stays: undefined };
  }
  const stay = new Set(left.captures.map(({ id }) => id));
  return {
    goes: made(
      stay.size === 0 ? own : { ...own, document: renamedIn(own.document, (id) => (stay.has(id) ? undefined : id)) },
      {
        captures: isFromHere ? captures : [],
        citations: (own.citations ?? []).map((one) =>
          Object.assign({}, one, { comment: withoutNamed(one.comment, [...stay]) }),
        ),
        lineComments: isFromHere ? lineComments : [],
        secrets: given.get(true) ?? [],
      },
    ),
    stays: made(NOTHING, left),
  };
}

const lengths = ({ captures = [], citations = [], lineComments = [], secrets = [] }: Beside) =>
  [
    [citations.length, "quote"],
    [lineComments.length, "comment on code", "comments on code"],
    [captures.length, "capture"],
    [secrets.length, "secret"],
  ] as const;
const countOf = (beside: Beside): number => lengths(beside).reduce((sum, [count]) => sum + count, 0);

/** What is with a message beside its words: `2 files, 1 quote`. */
export const besideWords = (message: Partial<MessageDraft>): string =>
  [
    [message.files?.length ?? 0, "file"] as const,
    [message.folders?.length ?? 0, "folder"] as const,
    ...lengths(message),
  ]
    .flatMap(([count, one, many]) => (count === 0 ? [] : [Plural.count(count, one, many)]))
    .join(", ");

/** What an entry is found by. */
export const searchedIn = ({ message, from }: Stashed): string =>
  [
    ...linesOf(message.document),
    from,
    firstWords(message),
    ...message.files.map(({ name }) => name),
    ...(message.folders ?? []).map(({ path }) => path),
    ...(message.citations ?? []).map(({ label, comment }) => `${label} ${comment}`),
    ...(message.lineComments ?? []).map(({ path, comment }) => `${path} ${comment}`),
  ].join("\n");

const isNew = <One>(there: ReadonlyArray<One> = [], keyOf: (one: One) => string) => {
  const known = new Set(there.map(keyOf));
  return (one: One) => !known.has(keyOf(one));
};
const byKey = ({ key }: { readonly key: string }) => key;
const byId = ({ id }: { readonly id: string }) => id;

/** Puts one below what is written already. What is there twice then, as of a copy, is there once. */
export function withTaken(written: MessageDraft, taken: MessageDraft): MessageDraft {
  return withWritten(written, {
    document: taken.document,
    files: taken.files.filter(isNew(written.files, byId)),
    coming: (taken.coming ?? []).filter(isNew(written.coming, byId)),
    captures: (taken.captures ?? []).filter(isNew(written.captures, byId)),
    citations: (taken.citations ?? []).filter(isNew(written.citations, byKey)),
    lineComments: (taken.lineComments ?? []).filter(isNew(written.lineComments, byKey)),
    folders: (taken.folders ?? []).filter(
      isNew(written.folders, ({ environmentId, path }) => `${environmentId} ${path}`),
    ),
    secrets: (taken.secrets ?? []).filter(isNew(written.secrets, byKey)),
  });
}

/** All files of a message, also those of what was captured. */
export const filesOf = ({ files, captures = [] }: MessageDraft) => [...files, ...captures.flatMap((one) => one.files)];
/** The same message with other files in their places. */
export function withFiles(message: MessageDraft, others: ReadonlyMap<string, MessageDraft["files"][number]>) {
  const changed = (files: MessageDraft["files"]) =>
    files.map((file) => {
      const other = others.get(file.id);
      // The text goes on speaking of it as before.
      return other === undefined ? file : { ...other, key: keyOfFile(file) };
    });
  const { captures, citations } = message;
  // Text that was copied within the message speaks of a file by its ID, which is that of the other one.
  const keys = new Map<string, string>(message.files.map((file) => [file.id, keyOfFile(file)]));
  const nameOf = (id: string) => keys.get(id) ?? id;
  return {
    ...message,
    document: renamedIn(message.document, nameOf),
    ...(citations === undefined
      ? {}
      : {
          citations: citations.map((one) =>
            Object.assign({}, one, {
              comment: replaceMentions(one.comment, (mention, link) =>
                isAttached(mention) ? renderMention({ ...mention, id: nameOf(mention.id) }) : link,
              ),
            }),
          ),
        }),
    files: changed(message.files),
    ...(captures === undefined
      ? {}
      : { captures: captures.map((one) => Object.assign({}, one, { files: changed(one.files) })) }),
  };
}

/** Puts a message away, and answers with the ID that it has there. */
export function putAway(store: ListedStore, content: Stashed): string {
  const id = crypto.randomUUID();
  changeDraftOf(store, { kind: STASH, id }, Stashed, () => ({ at: null, since: Date.now(), content }));
  return id;
}

/** Leaves only some of an entry, or nothing. */
export function leaveOf(store: ListedStore, id: string, message: MessageDraft | undefined): void {
  changeDraftOf(store, { kind: STASH, id }, Stashed, (latest) =>
    latest === undefined || message === undefined ? undefined : { ...latest, content: { ...latest.content, message } },
  );
}
