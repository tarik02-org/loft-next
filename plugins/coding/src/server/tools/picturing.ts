import { IMAGE_BEGIN, imageTypeOf } from "@loft/domain/Attachment";
import type { CallId } from "@loft/domain/CallId";
import type { FileAddress } from "@loft/domain/FilePlace";
import { ATTACHMENTS, HOME } from "@loft/domain/WorkspaceFile";
import { Caller } from "@loft/plugin/server/Caller";
import { Checkouts } from "@loft/plugin/server/Checkouts";
import type { Shown } from "@loft/plugin/server/PluginTool";
import { ProjectFiles } from "@loft/plugin/server/ProjectFiles";
import type { NamedFile } from "@loft/plugin/server/ProjectFiles";
import * as ByteSource from "@loft/utils/ByteSource";
import * as FileSize from "@loft/utils/FileSize";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Plural from "@loft/utils/Plural";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Digest from "effect/crypto/Digest";

import { Accounts } from "../../contract/Accounts.ts";
import type { Uploads } from "../../contract/Adapters.ts";
import type { ForgeProblem, ItemRef, RepositoryRef } from "../../contract/Forge.ts";
import { LARGEST_READ } from "../pictures.ts";
import { nameFor } from "../putting.ts";
import { Forges } from "../Forges.ts";
import { Repositories } from "../Repositories.ts";
import { refused } from "../usable.ts";
import { decoded, pathsIn, picturesIn, withAddresses } from "./shownFiles.ts";

const MOST = 10;

/** Pictures that a text shows, each under the path that it is given by here. The instructions say how. */
export const Files = {
  files: Schema.optionalKey(
    Schema.Array(Schema.Struct({ at: Schema.optionalKey(Schema.String), path: Schema.NonEmptyString })).check(
      Schema.isMaxLength(MOST),
    ),
  ),
};
type Files = typeof Files.files.Type;
/** What agents are told of it once for all tools of a set. */
export const SHOWING =
  "To show a picture from here, name it in `files`, and put `![what it is](path)` with the same path into the text.";

/** Where a text goes. It has no number before it is there. */
export type Goal = RepositoryRef & Partial<Pick<ItemRef, "number">>;

export interface Wanted {
  readonly files: Files | undefined;
  /** All that is written with them. */
  readonly texts: ReadonlyArray<string | undefined>;
}

/** Another picture under the same name has another one. */
const markOf = (bytes: Uint8Array) =>
  Effect.flatMap(Digest.Digest, (digest) => digest.digestHex(Digest.sha256, bytes)).pipe(
    Effect.provide(Digest.layerWebCrypto),
  );

const told = <A, R>(effect: Effect.Effect<A, { readonly _tag: "ToolFailure"; readonly message: string }, R>) =>
  Effect.catchTag(effect, "ToolFailure", ({ message }) => Effect.fail(refused(message)));

/** Puts pictures of an agent on the host that its text goes to. */
export const makePicturing = Effect.fn("makePicturing")(function* () {
  const accounts = yield* Accounts;
  const forges = yield* Forges;
  const { using } = yield* Repositories;
  const project = yield* ProjectFiles;
  const checkouts = yield* Checkouts;

  const uploadsOf = Effect.fnUntraced(function* ({ accountId }: Pick<RepositoryRef, "accountId">) {
    const account = (yield* accounts.list).find(({ id }) => id === accountId);
    const adapter = account === undefined ? undefined : (yield* forges.adapters).get(account.kind);
    return { host: adapter?.forge.name ?? "Its host", uploads: adapter?.uploads };
  });
  const ask = Effect.fnUntraced(function* <A>(
    { accountId, repository }: RepositoryRef,
    use: (uploads: Uploads, at: Parameters<Uploads["terms"]>[0]) => Effect.Effect<A, ForgeProblem>,
  ) {
    const { threadId } = yield* Caller;
    return yield* accounts.ask(
      accountId,
      ({ uploads }, host) =>
        uploads === undefined ? Effect.die("It was there") : use(uploads, { ...host, repository }),
      threadId,
    );
  });

  /** Refuses a text that shows a file of the project which does not go along, as only a broken picture would be there. */
  const needAll = Effect.fnUntraced(function* ({ files = [], texts }: Wanted) {
    const { projectId } = yield* Caller;
    const given = new Set(files.map(({ path }) => path));
    const left = texts
      .flatMap((text) => picturesIn(text ?? ""))
      .map((address) => address.replace(/^file:\/\/(?=\/)/, ""))
      .filter((address) => address.startsWith("/") && !given.has(address) && !given.has(decoded(address)));
    if (left.length === 0) {
      return;
    }

    const folders = yield* checkouts.ofProject(projectId);
    for (const path of new Set(left.map(decoded))) {
      const isKept = PosixPath.isWithin(path, HOME) || PosixPath.isWithin(path, ATTACHMENTS);
      const places: ReadonlyArray<FileAddress> = isKept
        ? [{ place: null, path }]
        : folders
            .filter((folder) => path.startsWith(`${folder.path}/`))
            .map(({ id, path: top }) => ({
              place: { _tag: "Repository", repositoryId: id },
              path: path.slice(top.length + 1),
            }));
      // Not as the agent names a file: that could ask the person, or wake an environment, for an address of the host.
      const found = yield* Effect.forEach(places, (place) =>
        Effect.orElseSucceed(project.stat(projectId, place), () => undefined),
      );
      if (found.some((file) => file !== undefined)) {
        return yield* refused(
          `${path} is a file here, which nobody sees there. Name it in \`files\` with the same path, and it goes along.`,
        );
      }
    }
  });

  /** What can be found wrong before anything goes out, so that nothing is left there that no text shows. */
  const lookAt = Effect.fnUntraced(function* (goal: Goal, { files = [], texts }: Wanted, callId: CallId) {
    const paths = files.map(({ path }) => path);
    const twice = paths.find((path, index) => paths.indexOf(path) !== index);
    if (twice !== undefined) {
      return yield* refused(`${twice} is there twice in \`files\`. Name each once, and copy one of two with one path.`);
    }
    const shown = new Set(texts.flatMap((text) => [...pathsIn(text ?? "", paths)]));
    const missing = paths.find((path) => !shown.has(path));
    if (missing !== undefined) {
      return yield* refused(`No text shows ${missing}. Put \`![what it is](${missing})\` where it is to be.`);
    }
    const { host, uploads } = yield* uploadsOf(goal);
    if (uploads === undefined) {
      return yield* refused(`Loft can put no pictures on ${host}. Write the text without \`files\`.`);
    }
    const { largest = LARGEST_READ, isPublic } = yield* ask(goal, (its, at) => its.terms(at));
    const most = Math.min(largest, LARGEST_READ);
    const pictures = yield* Effect.forEach(
      files,
      Effect.fnUntraced(function* ({ at, path }) {
        const file = { at, path };
        const source = yield* told(project.take(file, callId));
        const { size } = source;
        const type = imageTypeOf(yield* told(Stream.mkUint8Array(source.read(0, Math.min(size, IMAGE_BEGIN)))));
        if (type === undefined) {
          return yield* refused(`${file.path} is no picture that can go there: it has to be a PNG, JPEG, GIF or WebP.`);
        }
        if (size > most) {
          return yield* refused(
            `${file.path} has ${FileSize.say(size)}, and ${largest > LARGEST_READ ? "Loft" : host} takes pictures of up to ${FileSize.say(most)}. Make it smaller.`,
          );
        }
        return { file, type, size, bytes: told(Stream.mkUint8Array(ByteSource.content(source))) };
      }),
    );
    return { uploads, isPublic, pictures };
  });

  /** Where the person can look at it, as its row in the files of the project does. */
  const seenAt = Effect.fnUntraced(function* (file: NamedFile, callId: CallId) {
    const { projectId } = yield* Caller;
    return yield* project.named(file, callId).pipe(
      Effect.map((address) => ({ projectId, ...address })),
      Effect.catchTag("ToolFailure", () => Effect.succeed(null)),
    );
  });

  return {
    /** What the person is shown of them before they decide. */
    shows: Effect.fn("Picturing.shows")(function* <R extends Goal>(
      wanted: Wanted,
      {
        goal,
        called,
      }: { readonly goal: Effect.Effect<R, ForgeProblem, Caller>; readonly called: (goal: R) => Effect.Effect<string> },
      callId: CallId,
    ): Effect.fn.Return<Shown, ForgeProblem, Caller> {
      const { files = [] } = wanted;
      yield* needAll(wanted);
      if (files.length === 0) {
        return {};
      }
      return yield* using(
        goal,
        Effect.fnUntraced(function* (at) {
          const { isPublic, pictures } = yield* lookAt(at, wanted, callId);
          const sent = yield* Effect.forEach(
            pictures,
            Effect.fnUntraced(function* ({ file, bytes }) {
              const mark = yield* markOf(yield* bytes);
              return { name: PosixPath.name(file.path), mark, file: yield* seenAt(file, callId) };
            }),
          );
          const names = pictures.map(({ file, size }) => `${PosixPath.name(file.path)} (${FileSize.say(size)})`);
          return {
            about: `${Plural.count(names.length, "picture")} for ${yield* called(at)}: ${names.join(", ")}`,
            pictures: sent,
            ...(isPublic
              ? {
                  doubt: `${at.repository} is public: everybody can see ${names.length === 1 ? "the picture" : "these pictures"}.`,
                }
              : {}),
          };
        }, Effect.scoped),
      );
    }),
    /** Whether an issue has to be there before its pictures. */
    needItem: (at: Pick<RepositoryRef, "accountId">, files: Files | undefined = []) =>
      files.length === 0
        ? Effect.succeed(false)
        : Effect.map(uploadsOf(at), ({ uploads }) => uploads?.areOfItem === true),
    /** The same checks as before a person is asked, for what is written in two steps. */
    check: (goal: Goal, wanted: Wanted, callId: CallId) =>
      needAll(wanted).pipe(Effect.andThen(lookAt(goal, wanted, callId)), Effect.asVoid, Effect.scoped),
    /** Puts them there, and answers with what makes of each text the one that shows them. */
    put: Effect.fn("Picturing.put")(function* (goal: Goal, wanted: Wanted, callId: CallId) {
      const { files = [] } = wanted;
      yield* needAll(wanted);
      if (files.length === 0) {
        return (text: string) => text;
      }
      const { pictures } = yield* lookAt(goal, wanted, callId);
      const addresses = new Map<string, string>();
      for (const { file, type, bytes: read } of pictures) {
        const picture = { name: nameFor(file.path, type), type, bytes: yield* read };
        const { number } = goal;
        addresses.set(
          file.path,
          yield* ask(goal, (uploads, at) =>
            uploads.put({ ...at, ...(number === undefined ? {} : { number }) }, picture),
          ),
        );
      }
      return (text: string) => withAddresses(text, (path) => addresses.get(path));
    }, Effect.scoped),
    /** A text for as long as its pictures are not there: with what they are called in their place. */
    without: (text: string, files: Files | undefined = []) =>
      withAddresses(text, (path) => (files.some((file) => file.path === path) ? "" : undefined)),
  };
});
