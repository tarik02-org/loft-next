import { HOST } from "./page.ts";

import type { AuthStatus } from "@loft/domain/Auth";
import { LoftRpcs } from "@loft/domain/LoftRpcs";
import type { PluginId } from "@loft/domain/Plugin";
import { ofPlugin } from "@loft/domain/pluginLine";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Rpc from "effect/rpc/Rpc";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import type { FromClientEncoded, FromServerEncoded, RequestEncoded } from "effect/rpc/RpcMessage";
import * as RpcSchema from "effect/rpc/RpcSchema";
import * as Schema from "effect/Schema";

// The other end of the app's connection. What it is told to say goes through the schemas of `LoftRpcs`, both ways, so a
// test cannot make up what no server would say. What it was not told to answer is a mistake of the test.

type All = RpcGroup.Rpcs<typeof LoftRpcs>;
export type Tag = All["_tag"];
type Of<Name extends Tag> = Rpc.ExtractTag<All, Name>;
export type Asked<Name extends Tag> = Rpc.Payload<Of<Name>>;
type Piece<Name extends Tag> = Rpc.SuccessChunk<Of<Name>>;
/** Of a stream, what it begins with. */
type AnswerTo<One> = [Rpc.SuccessChunk<One>] extends [never] ? Rpc.Success<One> : ReadonlyArray<Rpc.SuccessChunk<One>>;
type Answered<Name extends Tag> = AnswerTo<Of<Name>>;
export type Answers = { readonly [Name in Tag]?: (asked: Asked<Name>) => Answered<Name> };

/** What an answer throws that is a refusal of the kind that the request has. */
export class Refused extends Error {
  readonly why: unknown;
  constructor(why: unknown) {
    super("The stand-in refuses");
    this.why = why;
  }
}

const codecsOf = (tag: string, requests: ReadonlyMap<string, unknown> = LoftRpcs.requests) => {
  const rpc = requests.get(tag);
  if (rpc === undefined) {
    throw new Error(`No request is called ${tag}`);
  }
  // SAFETY: all of a group are made by `Rpc.make`, which has these.
  const known = rpc as Rpc.AnyWithProps;
  const { successSchema } = known;
  const isStream = RpcSchema.isStreamSchema(successSchema);
  return {
    decode: Schema.decodeUnknownSync(Schema.toCodecJson(known.payloadSchema as Schema.Codec<unknown>)),
    isStream,
    piece: Schema.encodeUnknownSync(
      Schema.toCodecJson((isStream ? successSchema.success : Schema.Never) as Schema.Codec<unknown>),
    ),
    exit: Schema.encodeUnknownSync(Schema.toCodecJson(Rpc.exitSchema(known) as unknown as Schema.Codec<unknown>)),
  };
};

interface Open {
  readonly connection: Connection;
  readonly request: RequestEncoded;
  readonly asked: unknown;
}

/** One WebSocket, as the app sees it. */
class Connection extends EventTarget {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static server: ReturnType<typeof makeServer> | undefined;
  readyState = Connection.CONNECTING;
  binaryType = "blob";

  constructor(url: string) {
    super();
    Connection.server?.tried.push(new URL(url).pathname);
    const isOurs = new URL(url).pathname === "/api/rpc";
    Effect.runFork(
      Effect.sync(() => {
        if (Connection.server?.isAway !== false || Connection.server.isSignedOut) {
          this.close(1006);
        } else if (isOurs && this.readyState === Connection.CONNECTING) {
          this.readyState = Connection.OPEN;
          Connection.server.connections.add(this);
          this.dispatchEvent(new Event("open"));
        }
      }).pipe(Effect.delay("1 millis")),
    );
  }

  send(text: string) {
    const said: FromClientEncoded | ReadonlyArray<FromClientEncoded> = JSON.parse(text);
    for (const message of [said].flat()) {
      Connection.server?.hear(this, message);
    }
  }

  say(message: FromServerEncoded | { readonly _tag: "Pong" }) {
    // As over a real one, never within the call that asked.
    Effect.runFork(
      Effect.andThen(
        Effect.yieldNow,
        Effect.sync(() => {
          if (this.readyState === Connection.OPEN) {
            this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(message) }));
          }
        }),
      ),
    );
  }

  close(code = 1000) {
    if (this.readyState !== Connection.CLOSED) {
      this.readyState = Connection.CLOSED;
      Connection.server?.connections.delete(this);
      this.dispatchEvent(Object.assign(new Event("close"), { code, reason: "" }));
    }
  }
}

function makeServer(answers: Answers) {
  const connections = new Set<Connection>();
  let streams: ReadonlyArray<Open> = [];
  const asked: Array<{ readonly tag: string; readonly payload: unknown }> = [];
  const unknown = new Set<string>();
  const withheld = new Set<string>();
  /** Those who were left without an answer, and wait. */
  let waiting: ReadonlyArray<{ readonly request: RequestEncoded; readonly say: Connection["say"] }> = [];
  const askingPlugins = new Set<PluginId>();
  const others = new Map<string, (payload: never) => unknown>(Object.entries(answers));
  /** The requests of plugins that somebody answers here, by the plugin. */
  const ofPlugins = new Map<string, ReadonlyMap<string, unknown>>();
  /** What there is to download, by the addresses as somebody reads them. */
  const files = new Map<string, string>();

  /** Answers one request, and gives back what was asked if it is a stream that goes on. */
  const respond = (request: RequestEncoded, say: Connection["say"]) => {
    const { tag, id: requestId, payload: sent } = request;
    const meant = ofPlugin(tag);
    const { decode, isStream, piece, exit } =
      meant === undefined ? codecsOf(tag) : codecsOf(meant.tag, ofPlugins.get(meant.plugin));
    const payload = decode(sent);
    asked.push({ tag, payload });
    const ends = (how: Exit.Exit<unknown, unknown>) => {
      // SAFETY: this is what the schema of the exit encodes to.
      say({ _tag: "Exit", requestId, exit: exit(how) as never });
    };
    if (withheld.has(tag)) {
      waiting = [...waiting, { request, say }];
      return undefined;
    }
    const answer = others.get(tag);
    if (answer === undefined) {
      unknown.add(tag);
      ends(Exit.die(`The stand-in has no answer to ${tag}`));
      return undefined;
    }
    try {
      const answered = answer(payload as never);
      if (!isStream) {
        ends(Exit.succeed(answered));
        return undefined;
      }
      const [first, ...more] = (answered as ReadonlyArray<unknown>).map((one) => piece(one));
      if (first !== undefined) {
        say({ _tag: "Chunk", requestId, values: [first, ...more] });
      }
      return { asked: payload };
    } catch (error) {
      ends(error instanceof Refused ? Exit.fail(error.why) : Exit.die(error));
      return undefined;
    }
  };

  return {
    connections,
    files,
    /** Where all WebSockets of the page were to lead, also those that came to nothing. */
    tried: Array.of<string>(),
    /** The plugins whose halves in the page have asked for something. */
    askingPlugins,
    /** Whether whoever connects now is turned away. */
    isAway: false,
    /** Whether the session is over, for all pages. */
    isSignedOut: false,
    /** Until when somebody is signed in. */
    until: Number.MAX_SAFE_INTEGER,
    /** What it was asked and had no answer for. */
    unknown,
    hear(connection: Connection, message: FromClientEncoded) {
      switch (message._tag) {
        case "Ping":
          connection.say({ _tag: "Pong" });
          break;
        case "Interrupt":
          streams = streams.filter((one) => one.connection !== connection || one.request.id !== message.requestId);
          waiting = waiting.filter(({ request }) => request.id !== message.requestId);
          break;
        case "Request": {
          // Of what plugins answer it knows only what `answerFor` says.
          const meant = ofPlugin(message.tag);
          if (meant !== undefined) {
            askingPlugins.add(meant.plugin);
            if (!others.has(message.tag)) {
              break;
            }
          }
          const followed = respond(message, (said) => {
            connection.say(said);
          });
          if (followed !== undefined) {
            streams = [...streams, { connection, request: message, ...followed }];
          }
          break;
        }
        // Nothing here goes by them.
        case "Ack":
        case "Eof":
          break;
      }
    },
    /** The same over plain HTTP, a line for each: what is to outlive the page is asked so. */
    hearLines(text: string): string {
      const lines: Array<string> = [];
      for (const line of text.split("\n").filter((one) => one !== "")) {
        const message: FromClientEncoded = JSON.parse(line);
        if (message._tag === "Request") {
          respond(message, (said) => lines.push(`${JSON.stringify(said)}\n`));
        }
      }
      return lines.join("");
    },
    /** From now on. */
    answer: <Name extends Tag>(tag: Name, answer: (asked: Asked<Name>) => Answered<Name>) => {
      others.set(tag, answer);
    },
    /** The same for the half of a plugin. */
    answerFor: <Rpcs extends Rpc.Any>(
      plugin: string,
      group: RpcGroup.RpcGroup<Rpcs>,
      said: {
        readonly [Name in Rpcs["_tag"]]?: (
          asked: Rpc.Payload<Rpc.ExtractTag<Rpcs, Name>>,
        ) => AnswerTo<Rpc.ExtractTag<Rpcs, Name>>;
      },
    ) => {
      ofPlugins.set(plugin, group.requests);
      for (const [name, answer] of Object.entries(said)) {
        others.set(`${plugin}/${name}`, answer as (asked: unknown) => unknown);
      }
    },
    /** Refuses whoever asks this and is meant, from now on. All others are answered as before. */
    refuse: <Name extends Tag>(tag: Name, why: Refused["why"], isMeant: (asked: Asked<Name>) => boolean) => {
      const before = others.get(tag);
      others.set(tag, (payload) => {
        if (isMeant(payload)) {
          throw new Refused(why);
        }
        return before?.(payload);
      });
    },
    /** Answers again what was withheld, in this way or as before. */
    answerAgain: <Name extends Tag>(tag: Name, answer?: (asked: Asked<Name>) => Answered<Name>) => {
      withheld.delete(tag);
      if (answer !== undefined) {
        others.set(tag, answer);
      }
    },
    /** Leaves whoever asks this without an answer, from now on. Of a plugin it is `<plugin>/<name>`. */
    withhold: (tag: Tag | `${string}/${string}`) => {
      withheld.add(tag);
    },
    /** Answers whoever still waits for this, and all others from now on. Not for streams. */
    giveNow: (tag: Tag | `${string}/${string}`) => {
      withheld.delete(tag);
      const given = waiting.filter((one) => one.request.tag === tag);
      waiting = waiting.filter((one) => one.request.tag !== tag);
      for (const { request, say } of given) {
        respond(request, say);
      }
    },
    /** What was asked of this kind while it is withheld, without what the page has taken back. */
    awaited: <Name extends Tag>(tag: Name): ReadonlyArray<Asked<Name>> =>
      waiting.flatMap(({ request }) =>
        request.tag === tag ? [codecsOf(tag).decode(request.payload) as Asked<Name>] : [],
      ),
    /** All that it was told, of any kind. */
    heard: (): ReadonlyArray<{ readonly tag: string; readonly payload: unknown }> => asked,
    /**
     * All that it was asked of this kind, the last one last. It goes on over the tests of a file, so a test looks only
     * at what is its own.
     */
    asked: <Name extends Tag>(
      tag: Name,
      isMeant: (asked: Asked<Name>) => boolean = () => true,
    ): ReadonlyArray<Asked<Name>> =>
      asked.flatMap((one) =>
        one.tag === tag && isMeant(one.payload as Asked<Name>) ? [one.payload as Asked<Name>] : [],
      ),
    /** Says something to those who follow such a stream now. */
    tell: <Name extends Tag>(
      tag: Name,
      pieces: ReadonlyArray<Piece<Name>>,
      isMeant: (asked: Asked<Name>) => boolean = () => true,
    ) => {
      const { piece } = codecsOf(tag);
      const [first, ...more] = pieces.map((one) => piece(one));
      for (const { connection, request, asked: payload } of streams) {
        if (first !== undefined && request.tag === tag && isMeant(payload as Asked<Name>)) {
          connection.say({ _tag: "Chunk", requestId: request.id, values: [first, ...more] });
        }
      }
    },
    /** How many follow such a stream now. */
    followers: <Name extends Tag>(tag: Name, isMeant: (asked: Asked<Name>) => boolean = () => true): number =>
      streams.filter(({ request, asked: payload }) => request.tag === tag && isMeant(payload as Asked<Name>)).length,
    /** Ends such streams, as a server does that stops. The connection stays. */
    end: <Name extends Tag>(tag: Name, isMeant: (asked: Asked<Name>) => boolean = () => true) => {
      const { exit } = codecsOf(tag);
      const isEnding = ({ request, asked: payload }: Open) => request.tag === tag && isMeant(payload as Asked<Name>);
      const ending = streams.filter(isEnding);
      streams = streams.filter((one) => !isEnding(one));
      for (const { connection, request } of ending) {
        // SAFETY: this is what the schema of the exit encodes to.
        connection.say({ _tag: "Exit", requestId: request.id, exit: exit(Exit.void) as never });
      }
    },
    /** Breaks off all connections, as where a network goes. The app connects anew, unless `isAway` is set before. */
    lose: () => {
      streams = [];
      for (const connection of connections) {
        connection.close(1006);
      }
    },
  };
}
export interface StandInServer extends ReturnType<typeof makeServer> {}

/** Stands in for the server of this page, for as long as the page is there. Somebody is signed in. */
export function standIn(answers: Answers): StandInServer {
  const server = makeServer(answers);
  Connection.server = server;
  const status = (): AuthStatus => ({
    state: server.isSignedOut ? "signedOut" : "signedIn",
    passkeys: false,
    until: server.until,
  });
  const over = async (request: Request): Promise<Response> => {
    if (server.isAway) {
      throw new TypeError("Failed to fetch");
    }
    switch (new URL(request.url).pathname.replace(/\/$/, "")) {
      case "/api/auth":
        return Response.json(status());
      case "/api/auth/sign-in":
        server.isSignedOut = false;
        return new Response(null, { status: 204 });
      case "/api/rpc":
        return new Response(server.hearLines(await request.text()));
      default: {
        const { pathname, search } = new URL(request.url);
        const file = server.files.get(decodeURIComponent(`${pathname}${search}`));
        return new Response(file ?? "The stand-in has none", {
          status: file === undefined ? 404 : 200,
          // The app reads an answer about signing in only as JSON.
          headers: { "content-type": pathname.startsWith("/api/auth/") ? "application/json" : "text/plain" },
        });
      }
    }
  };
  Object.assign(globalThis, {
    WebSocket: Connection,
    fetch: (input: RequestInfo | URL, init?: RequestInit) =>
      over(new Request(input instanceof Request ? input : new URL(input, `http://${HOST}/`), init)),
  });
  return server;
}
