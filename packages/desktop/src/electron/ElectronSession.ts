import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** What a browser keeps of a partition could not be deleted. */
export class NotForgotten extends Schema.TaggedError<NotForgotten>()("NotForgotten", {
  partition: Schema.String,
  cause: Schema.Defect(),
}) {}

/** Where pages keep their things, by the name of a partition. Only once Electron is ready. */
export class ElectronSession extends Context.Service<
  ElectronSession,
  {
    /** Has its pages get only permissions that are allowed, by the names of Electron and `MICROPHONE`. Electron waits for the answer, so it is no effect. */
    readonly guard: (
      partition: string,
      isAllowed: (permission: string, asking: string, isWholePage: boolean) => boolean,
    ) => Effect.Effect<void>;
    /** Serves files at the addresses of a scheme, by their paths; nothing for a path without one. */
    readonly serve: (
      partition: string,
      scheme: string,
      fileAt: (path: string) => Effect.Effect<Option.Option<URL>>,
    ) => Effect.Effect<void>;
    /**
     * Takes a server by its key, whoever vouches for that, or by one that comes after it, and says so then. Has nothing go
     * to it without TLS: what leads to `from` goes to `to`.
     */
    readonly trust: (
      partition: string,
      way: {
        readonly pin: string;
        readonly from: string;
        readonly to: string;
        readonly onNext: (pin: string) => Effect.Effect<void>;
      },
    ) => Effect.Effect<void>;
    /** The hash of the key with which an address answers TLS; none if it does not. */
    readonly pinAt: (origin: string) => Effect.Effect<string | undefined>;
    readonly forget: (partition: string) => Effect.Effect<void, NotForgotten>;
    /** Asks as the pages of the partition do: with the system's proxy and certificates. */
    readonly fetchIn: (partition: string) => typeof globalThis.fetch;
  }
>()("@loft/desktop/electron/ElectronSession") {}
