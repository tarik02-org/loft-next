import * as Schema from "effect/Schema";

import { PLUGIN_ID } from "./limits.ts";

/** What kinds of things an agent may need leave for. A new one is a member here, and has its things in `chainOf`. */
export const OwnActionKind = Schema.Literals([
  /** Work in an environment that is not attached to the project. */
  "environment.attach",
  /** Bring in something else that is not there, by its ref: `mcp/grafana`. */
  "equipment.take",
  /** Make a new environment from a template. */
  "environment.create",
  /** Have the server use a credential for it: in a request, or in a command's environment. */
  "credential.use",
  /** See a credential's value itself. */
  "credential.reveal",
  /** Keep a new one, an account or an app at a service: by the name it gets, or `app/github.com`. */
  "credential.add",
  /** Call a tool of an MCP server or of a plugin: `tracker/create_issue`. */
  "tool.call",
  /** Be woken by what happens on an MCP server. */
  "event.subscribe",
  /** End what wakes an agent. */
  "event.unsubscribe",
  /** Begin a project inside the one it works in, by the name of that: work of its own, with an agent that does it. */
  "project.start",
  /** Write to the agent of a thread that is no subagent of one's own, by the name of its project. */
  "thread.tell",
  "thread.search",
  "thread.read",
  "thread.send",
  "thread.escalate",

  /** Start a thread of its own in a project there is, by the name of that. */
  "thread.start",
  /** Stop the agent of a thread that is no subagent of one's own, by the name of its project. */
  "thread.stop",
  /** Run a command, by the name of the environment. */
  "command.run",
  /** Type into a command that runs, by the name of the environment. */
  "command.type",
  /** Start an MCP server in an environment, or reach one there, by the name of the environment. */
  "server.connect",
  /** Call a tool of one that an agent has connected so, by the name of the environment. */
  "server.call",
  /** Connect to an MCP server somewhere else, by its host. */
  "server.reach",
  /** Add an MCP server for all threads of a project, by the name of that. */
  "server.add",
  /** Read a file that is not known to be of the project alone. */
  "file.read",
  /** Change files. */
  "file.write",
]);
export type OwnActionKind = typeof OwnActionKind.Type;
/** The same kind, if it is one of these. */
export const ownActionKind = (kind: string): OwnActionKind | undefined =>
  OwnActionKind.literals.find((own) => own === kind);

/** One of a plugin, `<plugin>.<what>`. */
export const PluginActionKind = Schema.String.check(
  Schema.isPattern(new RegExp(`^${PLUGIN_ID}\\.[a-z][a-z-]*$`)),
  Schema.makeFilter((kind) => ownActionKind(kind) === undefined),
).pipe(Schema.brand("PluginActionKind"));
export type PluginActionKind = typeof PluginActionKind.Type;

export const ActionKind = Schema.Union([OwnActionKind, PluginActionKind]);
export type ActionKind = typeof ActionKind.Type;

/** Something an agent is about to do. */
export const Action = Schema.Struct({
  kind: ActionKind,
  /** What it is done to: `nimbus`, `github-token`, `github/create_issue`. */
  target: Schema.NonEmptyString,
  /** What people call that, where it is something else: `Сільпо · search`. Nothing is decided by it. */
  called: Schema.optionalKey(Schema.NonEmptyString),
  /** The title of the thread that a message goes to or that is stopped, as the target is its project or an ID. */
  thread: Schema.optionalKey(Schema.NonEmptyString),
  /** What this one is, after "Allow the agent to", where its kind says too little: `push 2 commits to main of acme/app`. */
  does: Schema.optionalKey(Schema.NonEmptyString),
  /** What it comes to, for whoever decides, such as the arguments of a call. It is the agent's word: not to be trusted. */
  detail: Schema.String,
  /** The same for an approver, where the detail has something in it that it is not to get. */
  toApprover: Schema.optionalKey(Schema.String),
});
export type Action = typeof Action.Type;
/** The target in words. Only Loft's own kinds for threads have an ID there: a server may call its tool whatever it likes. */
export const targetInWords = ({ kind, target, called = target }: Pick<Action, "kind" | "target" | "called">): string =>
  kind.startsWith("thread.") ? called : target;

/** What a plugin says of something that its tools do, for the person who is asked. */
export const PluginAction = Schema.Struct({
  kind: PluginActionKind,
  /** After "Allow the agent to", before a colon and the target: `merge`. The target can also stand within it, as `*`. */
  does: Schema.NonEmptyString,
  /** The whole of that, for targets that mean something by themselves and not to people: `new-branch`. */
  doesTo: Schema.optionalKey(Schema.Record(Schema.String, Schema.NonEmptyString)),
  /** What its `detail` is, where the plugin knows it and it is not the agent's word. */
  detailAs: Schema.optionalKey(Schema.Literals(["command", "diff"])),
});
export type PluginAction = typeof PluginAction.Type;

/** Whether a text is like a pattern, where `*` stands for any text. */
export const matches = (pattern: string, target: string): boolean => {
  const [first = "", ...rest] = pattern.split("*");
  if (rest.length === 0) {
    return pattern === target;
  }
  const last = rest.pop() ?? "";
  if (!target.startsWith(first) || target.length < first.length + last.length || !target.endsWith(last)) {
    return false;
  }
  let from = first.length;
  for (const part of rest) {
    const at = target.indexOf(part, from);
    if (at === -1 || at + part.length > target.length - last.length) {
      return false;
    }
    from = at + part.length;
  }
  return true;
};
