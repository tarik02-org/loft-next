import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Outcome from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";
import * as SchemaIssue from "effect/SchemaIssue";
import * as SchemaTransformation from "effect/SchemaTransformation";

// What the program says, and what the SDK keeps of it, as far as Loft looks at either.

/** Any kind but these, which have members of their own: one of them in another form is no unknown one. */
const otherThan = (known: ReadonlyArray<string>) =>
  Schema.Struct({ type: Schema.String.check(Schema.makeFilter((type: string) => !known.includes(type))) }).pipe(
    Schema.decodeTo(
      Schema.Struct({ type: Schema.Literal("other") }),
      SchemaTransformation.transform<{ readonly type: "other" }, { readonly type: string }>({
        decode: () => ({ type: "other" }),
        encode: ({ type }) => ({ type }),
      }),
    ),
  );

const Text = Schema.Struct({ type: Schema.Literal("text"), text: Schema.String });
const TextAlone = Schema.String.pipe(
  Schema.decodeTo(
    Text,
    SchemaTransformation.transform({
      decode: (text) => ({ type: "text" as const, text }),
      encode: ({ text }) => text,
    }),
  ),
);

const Block = Schema.Union([
  Text,
  Schema.Struct({ type: Schema.Literal("thinking"), thinking: Schema.String }),
  Schema.Struct({
    type: Schema.Literal("tool_use"),
    id: Schema.String,
    name: Schema.String,
    input: Schema.Record(Schema.String, Schema.Json),
  }),
  Schema.Struct({
    type: Schema.Literal("tool_result"),
    tool_use_id: Schema.String,
    is_error: Schema.optionalKey(Schema.Boolean),
    content: Schema.optionalKey(
      Schema.ArrayEnsure(
        Schema.Union([TextAlone, Schema.Struct({ type: Schema.String, text: Schema.optionalKey(Schema.String) })]),
      ),
    ),
  }),
  /** Such as an image, or thinking that nobody may read. */
  otherThan(["text", "thinking", "tool_use", "tool_result"]),
]);

/** Left out where nobody says how many. */
const Tokens = Schema.optionalKey(Schema.NullOr(Schema.Finite)).pipe(
  Schema.decodeTo(Schema.optionalKey(Schema.Finite), {
    decode: SchemaGetter.transformOptional(Option.filter(Predicate.isNotNull)),
    encode: SchemaGetter.passthrough(),
  }),
);
/** For how long the provider keeps what it has just put into its cache, by how many tokens. */
const Written = Schema.Struct({
  ephemeral_5m_input_tokens: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
  ephemeral_1h_input_tokens: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
});
const Counted = Schema.Struct({
  input: Tokens,
  output: Tokens,
  cacheRead: Tokens,
  cacheWrite: Tokens,
  written: Schema.optionalKey(Schema.NullOr(Written)),
}).pipe(
  Schema.encodeKeys({
    written: "cache_creation",
    input: "input_tokens",
    output: "output_tokens",
    cacheRead: "cache_read_input_tokens",
    cacheWrite: "cache_creation_input_tokens",
  }),
);

export type Counted = typeof Counted.Type;

export const Totals = Schema.Record(
  Schema.String,
  Schema.Struct({
    inputTokens: Schema.Finite,
    outputTokens: Schema.Finite,
    cacheReadInputTokens: Schema.Finite,
    cacheCreationInputTokens: Schema.Finite,
  }),
);
export type Totals = typeof Totals.Type;

const Assistant = Schema.Struct({
  type: Schema.Literal("assistant"),
  uuid: Schema.String,
  message: Schema.Struct({
    id: Schema.String,
    model: Schema.optionalKey(Schema.String),
    content: Schema.Array(Block),
    stop_reason: Schema.optionalKey(Schema.NullOr(Schema.String)),
    usage: Schema.optionalKey(Counted),
  }),
  /** Then the text says what went wrong, and no model wrote it. */
  error: Schema.optionalKey(Schema.String),
  aborted: Schema.optionalKey(Schema.Boolean),
});
export type Assistant = typeof Assistant.Type;

/**
 * Whether the program only says that a request of before was never answered, as it does when it reads such a record. No
 * model wrote that, and it ends no turn.
 */
export const isUnanswered = ({ message: { model, content } }: Assistant): boolean =>
  model === "<synthetic>" &&
  content.length === 1 &&
  content.every((block) => block.type === "text" && block.text === "No response requested.");

const User = Schema.Struct({
  type: Schema.Literal("user"),
  uuid: Schema.optionalKey(Schema.String),
  message: Schema.Struct({ content: Schema.ArrayEnsure(Schema.Union([TextAlone, Block])) }),
});
export type User = typeof User.Type;

const Streamed = Schema.Struct({
  type: Schema.Literal("stream_event"),
  event: Schema.Union([
    Schema.Struct({ type: Schema.Literal("message_start"), message: Schema.Struct({ usage: Counted }) }),
    Schema.Struct({
      type: Schema.Literal("content_block_start"),
      content_block: Schema.Union([
        Schema.Struct({ type: Schema.Literal("tool_use"), id: Schema.String, name: Schema.String }),
        otherThan(["tool_use"]),
      ]),
    }),
    Schema.Struct({
      type: Schema.Literal("content_block_delta"),
      delta: Schema.Struct({
        text: Schema.optionalKey(Schema.String),
        thinking: Schema.optionalKey(Schema.String),
        partial_json: Schema.optionalKey(Schema.String),
      }),
    }),
    Schema.Struct({
      type: Schema.Literal("message_delta"),
      delta: Schema.Struct({ stop_reason: Schema.NullOr(Schema.String) }),
      usage: Schema.optionalKey(Counted),
    }),
    Schema.Struct({ type: Schema.Literal("message_stop") }),
    otherThan(["message_start", "content_block_start", "content_block_delta", "message_delta", "message_stop"]),
  ]),
});
export type Streamed = typeof Streamed.Type;

const Compacted = Schema.Struct({
  type: Schema.Literal("system"),
  subtype: Schema.Literal("compact_boundary"),
  compact_metadata: Schema.optionalKey(
    Schema.Struct({
      post_tokens: Schema.optionalKey(Schema.Finite),
      /** What stands behind the summary as it was, by the names of its lines. */
      preserved_messages: Schema.optionalKey(Schema.Struct({ uuids: Schema.Array(Schema.String) })),
    }),
  ),
});
export type Compacted = typeof Compacted.Type;

/** It begins with a turn, and says with which tools. */
const Begun = Schema.Struct({
  type: Schema.Literal("system"),
  subtype: Schema.Literal("init"),
  /** Those that its model knows. That a server is connected says nothing of its list. */
  tools: Schema.Array(Schema.String),
});
export type Begun = typeof Begun.Type;

/** What the program does before a model answers. */
const Doing = Schema.Struct({
  type: Schema.Literal("system"),
  subtype: Schema.Literal("status"),
  status: Schema.NullOr(Schema.String),
  /** `success` comes before the summary does. */
  compact_result: Schema.optionalKey(Schema.String),
});

const Retried = Schema.Struct({
  type: Schema.Literal("system"),
  subtype: Schema.Literal("api_retry"),
  attempt: Schema.Finite,
  error_status: Schema.NullOr(Schema.Finite),
  error: Schema.String,
  /** Then it waits until the limit of the account is reset, for hours if need be. In seconds since the epoch. */
  usage_limit: Schema.optionalKey(Schema.Struct({ resets_at: Schema.Finite })),
});
const LimitInfo = Schema.Struct({
  status: Schema.String,
  /** In seconds since the epoch. */
  resetsAt: Schema.optionalKey(Schema.Finite),
  /** What else is only shown to people, in whatever form it comes: `limitsSaid.ts` reads it. */
  rateLimitType: Schema.optionalKey(Schema.Unknown),
  utilization: Schema.optionalKey(Schema.Unknown),
  /** All windows of the plan by their names, which the types of the SDK leave out. */
  unifiedWindows: Schema.optionalKey(Schema.Unknown),
});
export type LimitInfo = typeof LimitInfo.Type;
const Limited = Schema.Struct({ type: Schema.Literal("rate_limit_event"), rate_limit_info: LimitInfo });
const FellBack = Schema.Struct({
  type: Schema.Literal("system"),
  subtype: Schema.Literal("model_fallback"),
  fallback_model: Schema.String,
});

const Result = Schema.Struct({
  type: Schema.Literal("result"),
  subtype: Schema.String,
  is_error: Schema.Boolean,
  api_error_status: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
  terminal_reason: Schema.optionalKey(Schema.String),
  modelUsage: Totals,
});
export type Result = typeof Result.Type;

/** What becomes of a message that the program was given. */
const Lifecycle = Schema.Struct({
  type: Schema.Literal("command_lifecycle"),
  command_uuid: Schema.String,
  state: Schema.String,
});

/** What the program says, by what `kindOf` calls it. */
const SAID = {
  assistant: Assistant,
  user: User,
  stream_event: Streamed,
  "system/compact_boundary": Compacted,
  "system/init": Begun,
  "system/status": Doing,
  "system/api_retry": Retried,
  "system/model_fallback": FellBack,
  rate_limit_event: Limited,
  command_lifecycle: Lifecycle,
  result: Result,
};
export type Said = (typeof SAID)[keyof typeof SAID]["Type"];

/** A message that was taken while the agent worked is no message of the person for the SDK. */
const Queued = Schema.Struct({
  type: Schema.Literal("attachment"),
  attachment: Schema.Struct({ type: Schema.Literal("queued_command"), source_uuid: Schema.String }),
});
/** The totals so far, from which a session that is resumed goes on counting. */
const Costs = Schema.Struct({ type: Schema.Literal("cost-state"), modelUsage: Totals });
/** And what is kept. */
const KEPT = {
  assistant: Assistant,
  user: User,
  "system/compact_boundary": Compacted,
  "attachment/queued_command": Queued,
  "cost-state": Costs,
};
export type Kept = (typeof KEPT)[keyof typeof KEPT]["Type"];

const decodeTyped = Schema.decodeUnknownOption(Schema.Struct({ type: Schema.String }));
const decodeSystem = Schema.decodeUnknownOption(
  Schema.Struct({ type: Schema.Literal("system"), subtype: Schema.String }),
);
const decodeAttachment = Schema.decodeUnknownOption(
  Schema.Struct({ type: Schema.Literal("attachment"), attachment: Schema.Struct({ type: Schema.String }) }),
);
/** Two kinds are many, told apart by what is below them. */
const kindOf = (message: unknown): Option.Option<string> =>
  Option.map(decodeSystem(message), ({ type, subtype }) => `${type}/${subtype}`).pipe(
    Option.orElse(() => Option.map(decodeAttachment(message), ({ type, attachment }) => `${type}/${attachment.type}`)),
    Option.orElse(() => Option.map(decodeTyped(message), ({ type }) => type)),
  );

/** A message that is of a kind that Loft reads, though in a form that it does not know. */
interface Broken {
  readonly _tag: "Broken";
  readonly kind: string;
  /** The first place that is not as it should be. What is there is somebody's conversation, so it is not said. */
  readonly where: string;
}
type Reading<Message> =
  | { readonly _tag: "Known"; readonly message: Message }
  /** Loft has no use for its kind, as for most of them. */
  | { readonly _tag: "Unused" }
  | Broken;

const issuesOf = SchemaIssue.makeFormatterStandardSchemaV1();
const readerOf = <Message>(kinds: Readonly<Record<string, Schema.Decoder<Message>>>) => {
  const decoders = new Map(
    Object.entries(kinds).map(([kind, schema]) => [kind, Schema.decodeUnknownResult(schema)] as const),
  );
  return (message: unknown): Reading<Message> => {
    const kind = kindOf(message);
    const decode = Option.isSome(kind) ? decoders.get(kind.value) : undefined;
    if (Option.isNone(kind) || decode === undefined) {
      return { _tag: "Unused" };
    }
    return Outcome.match(decode(message), {
      onSuccess: (known): Reading<Message> => ({ _tag: "Known", message: known }),
      onFailure: ({ issue }) => {
        const [first] = issuesOf(issue).issues;
        const where = (first?.path ?? []).map((step) => String(typeof step === "object" ? step.key : step)).join(".");
        return { _tag: "Broken", kind: kind.value, where };
      },
    });
  };
};

export const readSaid = readerOf<Said>(SAID);
export const readKept = readerOf<Kept>(KEPT);
/** For who can do nothing about a line that cannot be read. */
export const keptIn = (entry: unknown): Kept | undefined => {
  const read = readKept(entry);
  return read._tag === "Known" ? read.message : undefined;
};
const decodeQueued = Schema.decodeUnknownOption(Queued);
/** Which message of a person an entry has taken in, if it is not that message itself. */
export const queuedIn = (entry: unknown): string | undefined =>
  Option.getOrUndefined(decodeQueued(entry))?.attachment.source_uuid;
