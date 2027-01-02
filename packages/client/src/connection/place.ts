import { APP_SCHEME } from "@loft/domain/Auth";
import type { NewPasskey, PasskeyAnswer } from "@loft/domain/Auth";
import type { FolderAt } from "@loft/domain/Project";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import type * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type * as Socket from "effect/socket/Socket";
import type * as Stream from "effect/Stream";

/** It broke off before there was an answer. */
export class ConnectionLost extends Schema.TaggedError<ConnectionLost>()("ConnectionLost", {}) {}

/** Why there is none now, in words for the person. */
export class NoPasskey extends Schema.TaggedError<NoPasskey>()("NoPasskey", {
  message: Schema.String,
  cause: Schema.Defect(),
}) {}

/** A file to send. What else it is only the place knows that it is from. */
export interface SentFile {
  readonly size: number;
}

/** One that a person has chosen. */
export interface PickedFile extends SentFile {
  readonly name: string;
  /** Where it is on a computer that agents work on: it may stay there. */
  readonly at?: FolderAt;
  /** Has agents read it there, if they do not yet. Answers with where it really is, or with nothing if that cannot be. */
  readonly give?: Effect.Effect<string | undefined>;
}

/** Why nothing can be heard now, in words for the person. */
export class NoMicrophone extends Schema.TaggedError<NoMicrophone>()("NoMicrophone", { message: Schema.String }) {}

/** A microphone that is on. */
export interface Listening {
  /** Such as `audio/webm;codecs=opus`. */
  readonly mimeType: string;
  /** What was recorded, one after the other. It ends once `stop` is called, or the microphone is gone. */
  readonly parts: Stream.Stream<Uint8Array>;
  readonly stop: Effect.Effect<void>;
  /** How loud it is at this moment, from 0 to 1. */
  readonly loudness: () => number;
}

/** What an app needs so that somebody can speak in place of typing. */
export interface Voice {
  /** Asks the person for leave if need be. The microphone is let go of as the scope closes. */
  readonly listen: Effect.Effect<Listening, NoMicrophone, Scope.Scope>;
  readonly fileOf: (
    parts: ReadonlyArray<Uint8Array>,
    about: { readonly name: string; readonly type: string; readonly at: number },
  ) => PickedFile;
  /** Whether no other page of this device has this name, until the scope closes. */
  readonly alone: (name: string) => Effect.Effect<boolean, never, Scope.Scope>;
  /** Where recordings are until their text is there. It may fail, as `kept`. */
  readonly recordings: Layer.Layer<KeyValueStore.KeyValueStore, KeyValueStore.KeyValueStoreError>;
}

/** A picture as it is here, before the server has it. */
export interface Preview {
  readonly address: string;
  /** Nobody shows it any more. */
  readonly forget: () => void;
}

/** What stays on this device, by its key. */
export interface Device {
  readonly keys: () => ReadonlyArray<string>;
  readonly get: (key: string) => string | null;
  /** Throws where there is no room. */
  readonly set: (key: string, value: string) => void;
  readonly remove: (key: string) => void;
}

/** What a passkey is asked for with: the server's, for this once, and the name of its host. */
interface Challenged {
  readonly challenge: string;
  readonly rpId: string;
}

export interface FileRequest {
  readonly method: "POST" | "PUT";
  readonly path: string;
  readonly body: SentFile;
  /** How much of it is on the server, from 0 to 1. */
  readonly onProgress: (sent: number) => void;
}

/** What the server says of a file. */
export interface FileAnswer {
  readonly status: number;
  readonly says: string;
}

/** What became of a file that was sent in several requests. */
export type SentAnswer =
  /** The server has it, by this ID. */
  { readonly _tag: "Kept"; readonly id: string } | ({ readonly _tag: "Refused" } & FileAnswer);

/** A file that goes on where it broke off, also once the page was loaded anew and has been given it again. */
interface ResumableFile {
  /** Sends what the server does not have yet. Where the connection is lost, it can be called again. */
  readonly send: (onProgress: FileRequest["onProgress"]) => Effect.Effect<SentAnswer, ConnectionLost>;
  /** Has the server forget what it has of it. */
  readonly forget: Effect.Effect<void>;
}

/** What an app has that is no page. */
export interface NativeApp {
  /** What it got at its sign-in, from the keychain of its system; nothing while nobody is signed in. */
  readonly session: () => string | undefined;
  /** As `new WebSocket`, but with headers, of which a page can give none. */
  readonly connect: (address: string, headers: Readonly<Record<string, string>>) => Socket.WebSocketLike;
}

/** What this package asks of the place that it runs in, such as a page of a browser. */
export interface Place {
  /** Where the server is, without a path: `https://loft.example`. */
  readonly address: string;
  /** Not in a page, whose session is a cookie that goes along by itself. */
  readonly app?: NativeApp;
  /** Tells at once whether there is a network, as far as the place knows, and each time that this changes. */
  readonly followNetwork: (tell: (isOnline: boolean) => void) => () => void;
  /** Tells at once whether the app can be seen, and each time that this changes. Another window may have the focus. */
  readonly followSight: (tell: (isSeen: boolean) => void) => () => void;
  /**
   * Calls it when all may be gone in a moment, until what it answers is called. That may be more than once, and nothing
   * may come of it.
   */
  readonly onLeaving: (save: () => void) => () => void;
  /** The server has said something that cannot be read here: it may have another version. */
  readonly onUnread: () => void;
  /**
   * Goes to the page of a service to sign in on, which leads back here. Where all of this is left for that, it is over
   * only if the person comes back to it as it was.
   */
  readonly signInAt: (address: string) => Effect.Effect<void>;
  /** Whether that opens beside the app, which stays as it is meanwhile. */
  readonly signsInBeside: boolean;
  /** Calls it once what is known now is drawn, and never where nobody sees it. */
  readonly onceDrawn: (then: () => void) => void;
  /** Calls it with the next frame, unless what it answers is called before. */
  readonly onNextFrame: (then: () => void) => () => void;
  readonly device: Device;
  /** Where much has room that the server has too: `keeping.ts`. It may fail, and be empty at any time. */
  readonly kept: Layer.Layer<KeyValueStore.KeyValueStore, KeyValueStore.KeyValueStoreError>;
  /** Nothing for what is no picture. */
  readonly previewOf: (file: PickedFile) => Preview | undefined;
  readonly voice: Voice;
  readonly passkeys: {
    readonly ask: (challenged: Challenged) => Effect.Effect<PasskeyAnswer, NoPasskey>;
    /** Of those that are `known`, none is on this device twice. */
    readonly make: (
      challenged: Challenged & { readonly known: ReadonlyArray<string> },
    ) => Effect.Effect<NewPasskey["credential"], NoPasskey>;
  };
  /** Takes away what is kept of the app itself. */
  readonly onSignedOut: Effect.Effect<void>;
  /** Sends a file, once. */
  readonly sendFile: (request: FileRequest) => Effect.Effect<FileAnswer, ConnectionLost>;
  /** For files of any size, by the protocol of https://tus.io at `path`. */
  readonly resumable: (path: string, file: PickedFile) => Effect.Effect<ResumableFile, never, Scope.Scope>;
}

const given = Deferred.makeUnsafe<Place>();

/** Says where all of this runs, once and for good. Whatever is asked of the server before waits for it. */
export const runIn = (place: Place): void => {
  Deferred.doneUnsafe(given, Effect.succeed(place));
};

export const here: Effect.Effect<Place> = Deferred.await(given);

/** What an app shows that it is signed in with, on each request and each WebSocket. */
export const sessionOf = ({ app }: Place): Readonly<Record<string, string>> => {
  const secret = app?.session();
  return secret === undefined ? {} : { authorization: `${APP_SCHEME} ${secret}` };
};

export const tellUnread = (): void => {
  Effect.runFork(Effect.map(here, ({ onUnread }) => onUnread()));
};
