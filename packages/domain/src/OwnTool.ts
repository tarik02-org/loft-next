import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { TypedStep } from "./TypedStep.ts";

// What Loft's own tools are called, and what others read in calls of them: to find what was worked on, to search, and to
// show them. A tool is made with `Tool.own`, which does not take one that says it in another way.

export const OwnTool = Schema.Literals([
  "add_plugin",
  "ask_for_credential",
  "ask_person",
  "bash",
  "change_environment",
  "change_subscription",
  "codemode",
  "connect_mcp",
  "copy",
  "create_environment",
  "delegate",
  "edit",
  "end_subscription",
  "equip",
  "find_login",
  "find_settings",
  "finish",
  "folder",
  "generate_image",
  "goes_by",
  "left_call",
  "list_credentials",
  "list_events",
  "list_services",
  "list_subscriptions",
  "look",
  "make_credential",
  "propose_setting",
  "read",
  "read_docs",
  "read_mention",
  "read_thread",
  "reveal_credential",
  "run_build",
  "save_attachment",
  "save_credential",
  "say",
  "search_threads",
  "see_terminal",
  "show_credentials",
  "sign_in",
  "start_options",
  "start_project",
  "start_thread",
  "stop_thread",
  "subscribe_to_event",
  "tell_thread",
  "transcribe",
  "type_in_terminal",
  "wait_for_threads",
  "write",
]);
export type OwnTool = typeof OwnTool.Type;
export const isOwnTool = Schema.is(OwnTool);

/** With which an agent asks questions. */
export const ASK_TOOL = "ask_person" satisfies OwnTool;
export const SCRIPT_TOOL = "codemode" satisfies OwnTool;
export const FOLDER_TOOL = "folder" satisfies OwnTool;
/** With which an agent has the person see credentials. */
export const SHOW_TOOL = "show_credentials" satisfies OwnTool;
/** With which an agent looks at a call that it went on without, or stops it. */
export const LEFT_TOOL = "left_call" satisfies OwnTool;

/** With which an agent that another one gave work says that it is over. */
export const FINISH_TOOL = "finish" satisfies OwnTool;
/** With which an agent says something to the person in the middle of its work. */
export const SAY_TOOL = "say" satisfies OwnTool;
/**
 * What an agent says with a tool is in this argument. Once the call is kept, it is the text beside it instead, and not in
 * the arguments any more: it is read, found and quoted as anything else that the agent says.
 */
export const SPOKEN_ARGUMENTS: ReadonlyMap<string, string> = new Map([
  [FINISH_TOOL, "answer"],
  [SAY_TOOL, "text"],
]);

const Text = Schema.String;
const optional = Schema.optionalKey(Text);
const End = Schema.Struct({ at: Text, path: Text });

/** Files that go along. */
const files = Schema.optionalKey(Schema.Array(End));

/** With what something is started, as an agent says it. */
const work = { model: optional, agent: optional, effort: optional, profile: optional, level: optional };

/**
 * The arguments that others read. A call may still have more wrong than these, and so may its tool have taken it: what
 * models write in several ways is `Unknown`.
 */
const READ_ARGUMENTS = {
  add_plugin: Schema.Struct({ at: optional, path: Text }),
  ask_for_credential: Schema.Struct({ service: optional, address: optional }),
  ask_person: Schema.Struct({ questions: Schema.Array(Schema.Struct({ name: Text })) }),
  bash: Schema.Struct({
    at: optional,
    command: Text,
    cwd: optional,
    shell: optional,
    description: optional,
    credentials: Schema.optionalKey(Schema.Record(Text, Text)),
  }),
  change_environment: Schema.Struct({ environment: optional }),
  codemode: Schema.Struct({ code: Text }),
  connect_mcp: Schema.Struct({ name: Text, at: optional, command: optional, url: optional }),
  copy: Schema.Struct({ from: End, to: End }),
  create_environment: Schema.Struct({ template: optional }),
  delegate: Schema.Struct({ title: Text, ...work }),
  edit: Schema.Struct({ at: optional, path: Text, edits: Schema.optionalKey(Schema.Unknown) }),
  equip: Schema.Struct({ what: Text }),
  find_login: Schema.Struct({ site: optional }),
  find_settings: Schema.Struct({ words: optional }),
  finish: Schema.Struct({ status: Schema.Literals(["completed", "blocked"]), answer: optional, files }),
  folder: Schema.Struct({ at: optional, do: Schema.Literals(["add", "main", "remove"]), path: Text }),
  generate_image: Schema.Struct({
    title: Text,
    references: Schema.optionalKey(Schema.Array(End)),
    model: optional,
  }),
  left_call: Schema.Struct({ call: Text, do: Schema.Literals(["look", "stop", "mute"]) }),
  list_services: Schema.Struct({ service: optional }),
  look: Schema.Struct({ at: optional, for: Text, text: optional, path: optional, commit: optional }),
  make_credential: Schema.Struct({ kind: Text, name: Text }),
  read: Schema.Struct({ at: optional, path: Text }),
  read_docs: Schema.Struct({ page: optional, words: optional }),
  read_mention: Schema.Struct({ link: Text }),
  read_thread: Schema.Struct({ thread: optional }),
  reveal_credential: Schema.Struct({ name: Text }),
  run_build: Schema.Struct({ at: optional, path: Text }),
  save_attachment: Schema.Struct({ at: optional, path: Text, name: optional }),
  save_credential: Schema.Struct({
    service: optional,
    name: optional,
    client_id: optional,
    from: optional,
    replaces: optional,
  }),
  search_threads: Schema.Struct({ words: Text, who: optional }),
  see_terminal: Schema.Struct({ terminal: optional }),
  show_credentials: Schema.Struct({ credentials: Schema.Array(Schema.Struct({ name: Text })) }),
  sign_in: Schema.Struct({ app: optional, came_to: optional }),
  start_options: Schema.Struct({ project: optional, model: optional }),
  start_project: Schema.Struct({ name: Text, task: Text, ...work }),
  start_thread: Schema.Struct({ title: Text, task: Text, files, ...work }),
  stop_thread: Schema.Struct({ thread: Text }),
  subscribe_to_event: Schema.Struct({ server: Text, event: Text }),
  tell_thread: Schema.Struct({ thread: Text, message: optional, files }),
  transcribe: Schema.Struct({ at: optional, path: Text, model: optional }),
  type_in_terminal: Schema.Struct({ terminal: optional, steps: Schema.Array(TypedStep) }),
  write: Schema.Struct({ at: optional, path: Text, content: Schema.optionalKey(Schema.Unknown) }),
} satisfies Partial<Record<OwnTool, Schema.Codec<unknown, unknown>>>;

type Schemas = typeof READ_ARGUMENTS;
/** By the name of the tool. */
export type ReadArguments = { readonly [Name in keyof Schemas]: Schemas[Name]["Type"] };
/** What an argument of any of them is called. */
export type ArgumentName = { readonly [Name in keyof ReadArguments]: keyof ReadArguments[Name] }[keyof ReadArguments];

type OwnCall = {
  readonly [Name in keyof ReadArguments]: { readonly tool: Name; readonly given: ReadArguments[Name] };
}[keyof ReadArguments];

const decoders = new Map(
  Object.entries(READ_ARGUMENTS).map(([name, schema]) => [
    name,
    Schema.decodeUnknownOption<Schema.Codec<unknown, unknown>>(schema),
  ]),
);

/** A call as others read it; nothing for one of another tool, or without what the tool needs. */
export const ownCall = (name: string, given: unknown): OwnCall | undefined => {
  const read = Option.getOrUndefined(decoders.get(name)?.(given) ?? Option.none());
  // SAFETY: the schema that has read it is the one of this name.
  return read === undefined ? undefined : ({ tool: name, given: read } as OwnCall);
};

/** Whether only stars are left of a secret. */
export const isHidden = (text: string): boolean => /^\**$/.test(text);

/** The argument of `save_credential` that is a secret. Whatever keeps or shows a call has stars in its place. */
export const SECRET_ARGUMENT = "secret";
/** The secret that a call hands over to be kept; nothing for any other call. */
export const secretIn = (name: string, given: unknown): string | undefined => {
  const secret =
    name === ("save_credential" satisfies OwnTool) &&
    typeof given === "object" &&
    given !== null &&
    SECRET_ARGUMENT in given
      ? given[SECRET_ARGUMENT]
      : undefined;
  return typeof secret === "string" && !isHidden(secret) ? secret : undefined;
};
