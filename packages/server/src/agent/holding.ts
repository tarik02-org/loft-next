import { commandIn } from "@loft/domain/CommandShell";
import { saidBy } from "@loft/domain/Level";
import { isOwnTool, ownCall } from "@loft/domain/OwnTool";
import type { OwnTool } from "@loft/domain/OwnTool";
import type { ThreadId } from "@loft/domain/Thread";
import * as Tool from "@loft/engine/Tool";
import * as Effect from "effect/Effect";

import type { AccessCall } from "../access/Access.ts";
import type { Place } from "./Places.ts";
import { Access } from "../access/Access.ts";
import { Ceilings } from "../threads/Ceilings.ts";
import { Places } from "./Places.ts";
import { InSandbox } from "./sandbox.ts";

/** What a tool of Loft's own is about to do in a place. */
interface Deed {
  readonly kind: "command.run" | "file.read" | "file.write";
  readonly at: string | undefined;
  readonly detail: string;
  readonly about?: string;
}

/**
 * Of those tools that reach files or run commands. The others ask by themselves, or stay in the thread. Nothing where the
 * arguments cannot be read.
 */
const deedsOf = (name: string, given: unknown): ReadonlyArray<Deed> | undefined => {
  const call = ownCall(name, given);
  if (call?.tool === "bash") {
    const { at, command, cwd, shell } = call.given;
    const about = cwd === undefined ? {} : { about: `In ${cwd}` };
    return [{ kind: "command.run", at, detail: commandIn(command, shell), ...about }];
  }
  if (call?.tool === "read" || call?.tool === "save_attachment" || call?.tool === "transcribe") {
    return [{ kind: "file.read", at: call.given.at, detail: call.given.path }];
  }
  if (call?.tool === "look") {
    const { at, path = "." } = call.given;
    return [{ kind: "file.read", at, detail: path }];
  }
  if (call?.tool === "write" || call?.tool === "edit") {
    return [{ kind: "file.write", at: call.given.at, detail: call.given.path }];
  }
  if (call?.tool === "copy") {
    const { from, to } = call.given;
    return [
      { kind: "file.read", at: from.at, detail: from.path },
      { kind: "file.write", at: to.at, detail: `${from.at}: ${from.path} → ${to.at}: ${to.path}` },
    ];
  }
  if (call?.tool === "folder") {
    return [{ kind: "file.write", at: call.given.at, detail: call.given.path }];
  }
  if (call?.tool === "generate_image") {
    const { references = [] } = call.given;
    return references.map(({ at, path }) => ({ kind: "file.read", at, detail: path }));
  }
  if (call?.tool === "tell_thread" || call?.tool === "start_thread" || call?.tool === "finish") {
    const { files = [] } = call.given;
    return files.map(({ at, path }) => ({ kind: "file.read", at, detail: path }));
  }
  return undefined;
};

export const checkDeed = (access: Access["Service"], id: AccessCall, place: Place, deed: Deed) =>
  access.check(id, {
    kind: deed.kind,
    target: place.name,
    detail: deed.detail,
    about: deed.about,
    place: { isWholeComputer: place.isWholeComputer },
  });

/**
 * What holds each of Loft's own back. `deeds` must say what they do, or are not run: one whose arguments nobody can read
 * would pass unseen. The others ask by themselves, or stay in the thread.
 */
const HELD_BY: Readonly<Record<OwnTool, "deeds" | "itself">> = {
  add_plugin: "itself",
  ask_for_credential: "itself",
  ask_person: "itself",
  bash: "deeds",
  change_environment: "itself",
  change_subscription: "itself",
  codemode: "itself",
  connect_mcp: "itself",
  copy: "deeds",
  create_environment: "itself",
  delegate: "itself",
  edit: "deeds",
  end_subscription: "itself",
  equip: "itself",
  find_login: "itself",
  find_settings: "itself",
  finish: "deeds",
  folder: "deeds",
  generate_image: "deeds",
  goes_by: "itself",
  left_call: "itself",
  list_credentials: "itself",
  list_events: "itself",
  list_services: "itself",
  list_subscriptions: "itself",
  look: "deeds",
  make_credential: "itself",
  propose_setting: "itself",
  read: "deeds",
  read_docs: "itself",
  read_mention: "itself",
  read_thread: "itself",
  reveal_credential: "itself",
  run_build: "itself",
  save_attachment: "deeds",
  save_credential: "itself",
  say: "itself",
  search_threads: "itself",
  see_terminal: "itself",
  show_credentials: "itself",
  sign_in: "itself",
  start_options: "itself",
  start_project: "itself",
  start_thread: "deeds",
  stop_thread: "itself",
  subscribe_to_event: "itself",
  tell_thread: "deeds",
  transcribe: "deeds",
  type_in_terminal: "itself",
  wait_for_threads: "itself",
  write: "deeds",
};

/** Holds Loft's own tools to the level that counts. Of what tools of plugins and servers do, `Access` is asked anyway. */
export const makeHolding = Effect.fn("makeHolding")(function* (threadId: ThreadId) {
  const access = yield* Access;
  const ceilings = yield* Ceilings;
  const { named } = yield* Places;

  return (tool: Tool.Tool): Tool.Tool => {
    if (!isOwnTool(tool.name) || HELD_BY[tool.name] === "itself") {
      return tool;
    }
    return {
      ...tool,
      run: Effect.fnUntraced(function* (input, call) {
        const id = { threadId, callId: call.callId };
        const given = tool.repair?.(input) ?? input;
        const deeds = deedsOf(tool.name, given);
        if (deeds === undefined) {
          const levels = yield* ceilings.levels(id);
          const isFree = (["files.read", "files.change", "commands"] as const).every((what) =>
            levels.every((level) => (saidBy(level, what)?.word ?? "allow") === "allow"),
          );
          return isFree
            ? yield* tool.run(input, call)
            : yield* Tool.refused("It does not say clearly what it is about.");
        }
        // All of them first: nobody is to be asked for what cannot work. A command that was begun has its end there.
        const placed = yield* Effect.forEach(
          deeds,
          Effect.fnUntraced(function* (deed) {
            const place = yield* named(threadId, deed.at, tool.name === "folder");
            if (!(yield* place.begun(call.callId))) {
              yield* place.canBeUsed;
            }
            return { deed, place };
          }),
        );
        let at: string | undefined;
        let isInSandbox = false;
        for (const { deed, place } of placed) {
          at = deed.at === undefined ? place.name : at;
          const { inSandbox = false } = yield* checkDeed(access, id, place, deed);
          isInSandbox ||= inSandbox;
        }
        // Where it named no place, the usual one may be another by the time that somebody has allowed it.
        return yield* tool
          .run(at === undefined ? input : Object.assign({}, given, { at }), call)
          .pipe(Effect.provideService(InSandbox, isInSandbox));
      }),
    };
  };
});
