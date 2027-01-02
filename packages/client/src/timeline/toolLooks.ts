import { purposeOf } from "@loft/domain/callName";
import { withPlainMentions } from "@loft/domain/Mention";
import { ownCall } from "@loft/domain/OwnTool";
import type { ArgumentName, OwnTool, ReadArguments } from "@loft/domain/OwnTool";
import { MANIFEST } from "@loft/domain/Skill";
import type { ToolCall } from "@loft/domain/Thread";
import type { CallKind } from "@loft/domain/ThreadView";
import { typedWords } from "@loft/domain/TypedStep";
import { callLabel, callVerbs } from "@loft/plugin/client/Calls";
import type { CallIcon, CallVerbs } from "@loft/plugin/client/Calls";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Plural from "@loft/utils/Plural";
import * as PosixPath from "@loft/utils/PosixPath";

import { commandKind, shownCommand } from "#/timeline/commandProgram.ts";
import { pluginCallOf } from "#/timeline/pluginCalls.ts";
import type { Work } from "#/timeline/row.ts";
import { serverCall, skillAt, skillLinked, textIn } from "#/timeline/toolCalls.ts";
import { calledServer } from "#/connection/serverTitles.ts";

// How the calls of each tool are shown: all that is said of a tool by its name is here. A tool that is not has its name
// as label, and its arguments and its answer as details.

/** What calls are counted as when several are summed up. */
export type Action =
  | "command"
  | "script"
  | "read"
  | "skill"
  | "edit"
  | "server"
  | "thought"
  | "other"
  /** Of tools of a plugin that says how they look, by the name of these looks. */
  | `plugin ${string}`;
export type WorkIcon = CallIcon | "code" | "brain" | "hammer";
/** What an opened call shows. The components are in `components/timeline/details`. */
export type Details =
  | "command"
  | "script"
  | "look"
  | "search"
  | "file"
  | "change"
  | "project"
  | "thread"
  | "server"
  | "call";

type Status = Work["status"];

interface Labelled {
  readonly call: ToolCall;
  readonly status: Status;
  /** How many calls it made, being a script. */
  readonly made: number;
  /** The title of the thread that it is about, where that is known. */
  readonly thread?: string | undefined;
}

/** With what an agent started something, as far as it said that. */
const askedWork = (call: ToolCall): string => {
  const said = (["profile", "model", "agent", "effort"] as const).flatMap((name) => textIn(call, name) ?? []);
  return said.length === 0 ? "" : ` with ${said.join(", ")}`;
};

interface ToolLook {
  readonly action: Action;
  /** What a call is for, where the tool alone does not say it. */
  readonly kind: CallKind | ((call: ToolCall) => CallKind);
  readonly icon: WorkIcon;
  readonly details: Details;
  /** Nothing while the arguments do not say what it is about. */
  readonly label: (labelled: Labelled) => string | undefined;
  /** Whether the label has something of the call that its details have not. */
  readonly saysMore?: (call: ToolCall) => boolean;
  /** Whether it ran in a terminal, which can be opened. */
  readonly hasTerminal?: true;
  /** The skill that it reads, and which file of it. */
  readonly skill?: typeof skillAt;
}

type Words = CallVerbs;
const words = callVerbs;
const did: (verbs: Words, what: (call: ToolCall) => string | undefined) => ToolLook["label"] = (verbs, what) =>
  callLabel(verbs, what);
const always = (label: string) => () => label;
const the = (name: ArgumentName) => (call: ToolCall) => textIn(call, name);
const lineOf = (name: ArgumentName) => (call: ToolCall) => {
  const text = textIn(call, name);
  return text === undefined ? undefined : Excerpt.line(text);
};
/** What it told another agent, in one line. */
const messageIn = (call: ToolCall): string | undefined => {
  const message = textIn(call, "message");
  return message === undefined ? undefined : Excerpt.line(withPlainMentions(message));
};

/** Before words of the agent's own. */
export const DESCRIBED: Words = { running: "Running · ", done: "", failed: "Failed · ", stopped: "Stopped · " };

const READ: Words = { running: "Reading", done: "Read", failed: "Read", stopped: "Read" };

const readLabel =
  (skillOf: typeof skillAt, otherwise: (call: ToolCall) => string | undefined) =>
  ({ call, status }: Labelled) => {
    const read = skillOf(call);
    const what =
      read === undefined
        ? otherwise(call)
        : `${read.file === MANIFEST ? "" : `${read.file} of `}the skill ${read.skill}`;
    return what === undefined ? undefined : `${READ[status]} ${what}`;
  };

function scriptLabel({ call, status, made }: Labelled): string {
  const purpose = purposeOf(textIn(call, "code") ?? "");
  return `${DESCRIBED[status]}${purpose ?? "Script"}${made === 0 ? "" : ` · ${Plural.count(made, "call")}`}`;
}

function copied({ name, arguments: given }: ToolCall): string | undefined {
  const call = ownCall(name, given);
  return call?.tool === "copy"
    ? `${call.given.from.path} from ${call.given.from.at} to ${call.given.to.at}`
    : undefined;
}

const SIGNING_IN: Words = {
  running: "Signing in to a service",
  done: "Signed in to a service",
  failed: "Didn't sign in to a service",
  stopped: "Stopped signing in to a service",
};

const NEW_PASSWORD = words(
  "Replacing the password of",
  "Replaced the password of",
  "Didn't replace the password of",
  "replacing the password of",
);

const FOLDER_VERBS: Readonly<Record<ReadArguments["folder"]["do"], Words>> = {
  add: words("Adding the folder", "Added the folder", "Didn't add the folder", "adding the folder"),
  main: words("Choosing the default folder", "Works mainly in", "Didn't choose", "choosing"),
  remove: words("Removing the folder", "Removed the folder", "Didn't remove the folder", "removing"),
};

function folderLabel({ call: { name, arguments: given }, status }: Labelled): string | undefined {
  const call = ownCall(name, given);
  return call?.tool === "folder" ? `${FOLDER_VERBS[call.given.do][status]} ${call.given.path}` : undefined;
}

function askedAbout({ name, arguments: given }: ToolCall): string | undefined {
  const call = ownCall(name, given);
  return call?.tool === "ask_person" && call.given.questions.length > 0
    ? call.given.questions.map((question) => question.name).join(", ")
    : undefined;
}

/** What an agent has looked for in a repository. */
function lookedFor({ name, arguments: given }: ToolCall): string | undefined {
  const call = ownCall(name, given);
  if (call?.tool !== "look") {
    return undefined;
  }
  const { for: what, text, path, commit } = call.given;
  const where = path === undefined ? "" : ` in ${path}`;
  switch (what) {
    case "files":
      return `files${where}`;
    case "text":
      return text === undefined ? undefined : `“${Excerpt.line(text)}”${where}`;
    case "history":
      return `the history${commit === undefined ? "" : ` of ${commit}`}${where}`;
    case "change":
      return `${commit === undefined ? "uncommitted changes" : `the change ${commit}`}${where}`;
    default:
      return undefined;
  }
}

function typedIn({ name, arguments: given }: ToolCall): string | undefined {
  const call = ownCall(name, given);
  return call?.tool === "type_in_terminal" ? Excerpt.line(typedWords(call.given.steps)) : undefined;
}

const STOP = words("Stopping", "Stopped", "Didn't stop", "stopping");
const FINISH = words("Finishing", "Finished", "Hasn't finished yet", "finishing");
const SAY = words("Saying something", "Said something", "Didn't say something", "saying something");
const LOOK = words("Looking at", "Looked at", "Didn't look at", "looking at");
const MUTE = words("Muting", "Muted", "Didn't mute", "muting");

const other = (label: ToolLook["label"], kind: CallKind = "loft"): ToolLook => ({
  action: "other",
  kind,
  icon: "wrench",
  details: "call",
  label,
});
const PICTURE = /\.(?:png|jpe?g|gif|webp|bmp|svg)$/i;

const OWN: Readonly<Record<OwnTool, ToolLook>> = {
  bash: {
    action: "command",
    kind: (call) => commandKind(textIn(call, "command") ?? "", textIn(call, "shell")),
    icon: "terminal",
    details: "command",
    // What the command is for if the agent said it, and the command otherwise.
    label: ({ call, status }) => {
      const [command, description] = [textIn(call, "command"), textIn(call, "description")];
      if (command === undefined) {
        return undefined;
      }
      return description === undefined
        ? shownCommand(command, textIn(call, "shell"))
        : `${DESCRIBED[status]}${description}`;
    },
    saysMore: (call) => textIn(call, "description") !== undefined,
    hasTerminal: true,
  },
  codemode: { action: "script", kind: "script", icon: "code", details: "script", label: scriptLabel },
  read: {
    action: "read",
    kind: (call) =>
      skillAt(call) !== undefined ? "knowledge" : PICTURE.test(textIn(call, "path") ?? "") ? "picture" : "file",
    icon: "eye",
    details: "file",
    label: readLabel(skillAt, the("path")),
    skill: skillAt,
  },
  look: {
    ...other(did(words("Looking for", "Looked for", "Didn't look for", "looking for"), lookedFor), "file"),
    action: "read",
    details: "look",
    saysMore: () => true,
    icon: "eye",
  },
  read_mention: {
    ...other(
      readLabel(skillLinked, () => undefined),
      "knowledge",
    ),
    skill: skillLinked,
  },
  write: {
    action: "edit",
    kind: "edit",
    icon: "square-pen",
    details: "change",
    label: did(words("Creating", "Created", "Failed to create"), the("path")),
    saysMore: () => true,
  },
  edit: {
    action: "edit",
    kind: "edit",
    icon: "square-pen",
    details: "change",
    label: did(words("Editing", "Edited", "Failed to edit"), the("path")),
    saysMore: () => true,
  },
  copy: other(did(words("Copying", "Copied", "Failed to copy", "copying"), copied), "edit"),
  folder: other(folderLabel),

  ask_person: {
    ...other(did(words("Asking about", "Asked about", "Didn't ask about", "asking about"), askedAbout)),
    icon: "messages",
  },
  equip: other(did(words("Adding", "Added", "Didn't add", "adding"), the("what"))),
  connect_mcp: {
    ...other(
      did(
        words(
          "Connecting the MCP server",
          "Connected the MCP server",
          "Didn't connect the MCP server",
          "connecting the MCP server",
        ),
        the("name"),
      ),
    ),
    hasTerminal: true,
  },
  change_environment: other(
    did(
      words("Changing", "Changed", "Didn't change", "changing"),
      (call) => textIn(call, "environment") ?? "its sandbox",
    ),
  ),
  create_environment: other(
    did(
      words(
        "Creating a sandbox from",
        "Created a sandbox from",
        "Didn't create a sandbox from",
        "creating a sandbox from",
      ),
      the("template"),
    ),
  ),
  add_plugin: other(did(words("Asking to add", "Added", "Didn't add", "asking to add"), () => "its plugin to Loft")),
  run_build: other(did(words("Asking to run", "Runs", "Didn't run", "asking to run"), () => "its build of Loft")),
  read_docs: other(always("Looked into the documentation of Loft")),
  find_settings: other(always("Looked at the settings of Loft")),
  propose_setting: other(
    did(words("Proposing", "Proposed", "Didn't propose", "proposing"), () => "a change to settings"),
  ),
  goes_by: other(always("Said what its requests go by")),
  start_options: other(always("Looked at what it can start"), "thread"),
  start_project: {
    ...other(
      did(words("Asking to start", "Started", "Didn't start", "asking to start"), (call) => {
        const name = lineOf("name")(call);
        return name === undefined ? undefined : `the thread ${name}${askedWork(call)}`;
      }),
    ),
    details: "project",
    kind: "thread",
  },

  list_credentials: other(always("Looked at which credentials there are")),
  find_login: other(
    did(words("Looking for", "Looked for", "Didn't look for", "looking for"), (call) => {
      const site = lineOf("site")(call);
      return site === undefined ? "logins" : `a login for ${site}`;
    }),
  ),
  ask_for_credential: other(
    did(words("Asking for", "Got", "Didn't get", "asking for"), (call) => {
      const what = lineOf("service")(call) ?? lineOf("address")(call);
      return `a credential${what === undefined ? "" : ` for ${what}`}`;
    }),
  ),
  make_credential: other(
    did(words("Making", "Made", "Did not make", "making"), (call) => {
      const kind = lineOf("kind")(call);
      const what = kind === "ssh_key" ? "an SSH key" : kind === "login" ? "a login" : "a token";
      const name = lineOf("name")(call);
      return name === undefined ? what : `${what}: ${name}`;
    }),
  ),
  reveal_credential: other(
    did(words("Asking to see", "Saw the value of", "Wasn't shown", "asking to see"), the("name")),
  ),

  show_credentials: other(
    did(words("Showing", "Showed", "Didn't show", "showing"), ({ name, arguments: given }) => {
      const call = ownCall(name, given);
      return call?.tool === "show_credentials" && call.given.credentials.length > 0
        ? call.given.credentials.map((one) => one.name).join(", ")
        : undefined;
    }),
  ),

  list_services: other(
    did(words("Looking at", "Looked at", "Didn't look at", "looking at"), (call) =>
      lineOf("service")(call) === undefined
        ? "the services you can sign in to"
        : `how to sign in to ${lineOf("service")(call)}`,
    ),
  ),
  save_credential: other((labelled) => {
    const { call } = labelled;
    if (textIn(call, "replaces") !== undefined) {
      return did(NEW_PASSWORD, the("replaces"))(labelled);
    }
    if (textIn(call, "from") !== undefined) {
      return did(words("Copying", "Copied", "Didn't copy", "copying"), the("from"))(labelled);
    }
    return did(words("Adding", "Added", "Didn't add", "adding"), () => {
      const [service, name] = [lineOf("service")(call), lineOf("name")(call)];
      const what = textIn(call, "client_id") === undefined ? "a credential" : "an OAuth app";
      return name === undefined ? `${what}${service === undefined ? "" : ` of ${service}`}` : `${what}: ${name}`;
    })(labelled);
  }),
  sign_in: other((labelled) =>
    textIn(labelled.call, "came_to") === undefined
      ? did(
          words("Opening the page of", "Opened the page of", "Didn't open the page of", "opening the page of"),
          the("app"),
        )(labelled)
      : SIGNING_IN[labelled.status],
  ),

  subscribe_to_event: other(
    did(words("Asking to be woken by", "Waiting for", "Wasn't subscribed to", "asking to be woken by"), (call) => {
      const event = textIn(call, "event");
      return event === undefined ? undefined : `${calledServer(textIn(call, "server") ?? "")}/${event}`;
    }),
    "wait",
  ),
  list_events: other(always("Looked at which events there are"), "wait"),
  list_subscriptions: other(always("Looked at what it is waiting for"), "wait"),
  change_subscription: other(always("Changed a subscription"), "wait"),
  end_subscription: other(always("Ended a subscription"), "wait"),

  tell_thread: {
    ...other(({ call, status, thread = "another thread" }) => {
      const message = messageIn(call);
      if (call.arguments["continue"] === true) {
        const action = words("Continuing", "Continued", "Didn't continue", "continuing")[status];
        return `${action} ${thread}${askedWork(call)}`;
      }
      const done = words("Writing to", "Wrote to", "Didn't write to", "writing to")[status];
      return message === undefined ? undefined : `${done} ${thread}${askedWork(call)}: ${message}`;
    }),
    icon: "messages",
    details: "thread",
    kind: "agentMessage",
  },
  start_thread: {
    ...other(
      did(words("Starting", "Started", "Didn't start", "starting"), (call) => {
        const title = lineOf("title")(call);
        return title === undefined ? undefined : `the thread ${title}${askedWork(call)}`;
      }),
    ),
    icon: "messages",
    details: "thread",
    kind: "thread",
  },
  wait_for_threads: {
    ...other(always("Waiting for other threads")),
    icon: "messages",
    kind: "subagent",
  },
  stop_thread: {
    ...other(({ status, thread = "another thread" }) => `${STOP[status]} ${thread}`),
    icon: "messages",
    details: "thread",
    kind: "thread",
  },
  search_threads: {
    ...other(
      did(
        words(
          "Looking in threads for",
          "Looked in threads for",
          "Didn't look in threads for",
          "looking in threads for",
        ),
        lineOf("words"),
      ),
    ),
    details: "search",
    saysMore: () => true,
    icon: "messages",
    kind: "knowledge",
  },
  read_thread: {
    ...other(
      ({ call, status, thread = "another thread" }) =>
        `${READ[status]} ${textIn(call, "thread") === undefined ? "back in this thread" : thread}`,
    ),
    details: "search",
    saysMore: () => true,
    icon: "messages",
    kind: "knowledge",
  },
  // Its row is that of the subagent, once there is one.
  delegate: other(
    did(words("Giving a subagent", "Gave a subagent", "Didn't give a subagent", "giving a subagent"), lineOf("title")),
    "subagent",
  ),

  save_attachment: other(
    did(words("Showing", "Showed", "Didn't show", "showing"), (call) => {
      const path = textIn(call, "path");
      return textIn(call, "name") ?? (path === undefined ? undefined : PosixPath.name(path));
    }),
    "craft",
  ),
  generate_image: other(
    did(words("Making the image", "Made the image", "Didn't make the image", "making the image"), (call) => {
      const title = lineOf("title")(call);
      return title === undefined ? undefined : `${title}${askedWork(call)}`;
    }),
    "picture",
  ),
  transcribe: other(
    did(words("Listening to", "Listened to", "Didn't listen to", "listening to"), (call) => {
      const path = textIn(call, "path");
      return path === undefined ? undefined : `${PosixPath.name(path)}${askedWork(call)}`;
    }),
    "file",
  ),
  see_terminal: { ...other(always("Looked at a terminal"), "command"), icon: "terminal" },
  type_in_terminal: {
    ...other(did(words("Typing", "Typed", "Didn't type", "typing"), typedIn)),
    icon: "terminal",
    kind: "command",
  },
  say: other(({ status }) => SAY[status]),
  finish: other(({ status }) => FINISH[status]),
  left_call: other(({ call: { name, arguments: given }, status }) => {
    const call = ownCall(name, given);
    return call?.tool === "left_call"
      ? `${{ stop: STOP, look: LOOK, mute: MUTE }[call.given.do][status]} ${call.given.call}`
      : undefined;
  }, "wait"),
};

/** Of tools that are not Loft's own, or not any more: threads from before have them. */
const OTHERS: Readonly<Record<string, ToolLook>> = {
  // Pi's.
  tool_search: other(({ call }) => {
    const { query } = call.arguments;
    return typeof query === "string" ? `Looked for tools: ${Excerpt.line(query)}` : undefined;
  }),
  attach_environment: other(
    did(words("Asking to work on", "Attached", "Didn't attach", "asking to work on"), the("name")),
  ),
  // They are `stop_thread` and `tell_thread` now.
  stop_subagent: other(always("Stopped a subagent"), "subagent"),
  tell_subagent: other(({ call }) => {
    const message = messageIn(call);
    return message === undefined ? undefined : `Told a subagent: ${message}`;
  }, "agentMessage"),
};

const OF_SERVER: ToolLook = {
  action: "server",
  kind: "server",
  icon: "plug",
  details: "server",
  label: ({ call: { name }, status }) => {
    const { server, tool } = serverCall(name) ?? {};
    return server === undefined || tool === undefined
      ? undefined
      : `${DESCRIBED[status]}${calledServer(server)} · ${tool}`;
  },
};
const UNKNOWN = other(({ call }) => call.name);

const ofPlugin = (name: string): ToolLook | undefined => {
  const call = pluginCallOf(name);
  return call === undefined
    ? undefined
    : {
        action: `plugin ${call.of}`,
        kind: call.kind,
        icon: call.looks.icon,
        details: call.looks.scripts?.[name] === undefined ? "call" : "script",
        label: call.label,
      };
};

const looks = new Map([...Object.entries(OWN), ...Object.entries(OTHERS)]);

/** How a tool is shown, by the name that models use. */
export const lookOf = (name: string): ToolLook =>
  looks.get(name) ?? ofPlugin(name) ?? (serverCall(name) === undefined ? UNKNOWN : OF_SERVER);
