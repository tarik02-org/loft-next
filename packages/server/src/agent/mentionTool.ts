import { ask } from "@loft/database/Store";
import * as Tool from "@loft/engine/Tool";
import { AttachmentId } from "@loft/domain/Attachment";
import { ENV, isInstanceRef, kindOf, nameOf, refOf } from "@loft/domain/Equipment";
import { parseMentionLink } from "@loft/domain/Mention";
import type { MentionKind, PluginTarget } from "@loft/domain/Mention";
import type { NotFound } from "@loft/domain/error";
import { TerminalId } from "@loft/domain/Terminal";
import * as Thread from "@loft/domain/Thread";
import { inFamily } from "@loft/domain/projectTree";
import { parseFragmentId } from "@loft/domain/Reference";
import { ProjectId } from "@loft/domain/Project";
import { vitalsText } from "@loft/domain/Vitals";
import { parseSettingsId } from "@loft/domain/settingsLinks";
import { isIn } from "@loft/domain/Zones";
import type { Zones } from "@loft/domain/Zones";
import * as Iso from "@loft/utils/Iso";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Catalog } from "../catalog/Catalog.ts";
import { Equipment } from "../equipment/Equipment.ts";
import { Plugins } from "../plugins/Plugins.ts";
import { keepingIn } from "../files/keeping.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import { Skills } from "../skills/Skills.ts";
import { Terminals } from "../terminals/Terminals.ts";
import { Ceilings } from "../threads/Ceilings.ts";
import { makeReadable } from "../threads/readable.ts";
import { makeFamilyRead } from "./familyAccess.ts";
import type { Asker } from "../threads/readable.ts";
import { Projects } from "../projects/Projects.ts";
import { EnvironmentVitals } from "../vitals/EnvironmentVitals.ts";
import { endKept } from "./endKept.ts";
import { makeConversationReader } from "./conversationReader.ts";
import type { View } from "./conversationReader.ts";
import { makeMentionedPlaces } from "./mentionedPlaces.ts";
import { insideText } from "./mentionTexts.ts";
import { makeSettingsToRead } from "./settingsToRead.ts";
import { skillText } from "./skillText.ts";

/** What the agent of a thread can read. */
export interface Reach {
  readonly project: (id: ProjectId, call: Asker) => Effect.Effect<unknown, NotFound | Tool.ToolFailure>;
  /** Something that is in these zones. */
  readonly zones: (zones: Zones) => Effect.Effect<void, NotFound | Tool.ToolFailure>;
  readonly gone: Tool.ToolFailure;
}

/** Lets an agent read what a message links to, within its zone. */
export const makeMentionTool = Effect.fn("makeMentionTool")(function* (
  { id: threadId, projectId }: Pick<Thread.Thread, "id" | "projectId">,
  readOfPlugin: (
    target: PluginTarget,
    call: Tool.ToolCall,
  ) => Effect.Effect<string | Tool.ToolOutput, Tool.ToolFailure>,
) {
  const ceilings = yield* Ceilings;
  const authorize = yield* makeFamilyRead();
  const readable = yield* makeReadable(projectId);
  const threadStore = yield* ThreadStore;
  const terminals = yield* Terminals;
  const projects = yield* Projects;
  const catalog = yield* Catalog;
  const skills = yield* Skills;
  const equipment = yield* Equipment;
  const plugins = yield* Plugins;
  const vitals = yield* EnvironmentVitals;
  const keep = yield* keepingIn(projectId);

  const gone = Tool.failed("It is gone, or in a zone this conversation cannot reach.");
  const reach: Reach = {
    zones: Effect.fnUntraced(function* (zones) {
      const { zoneId } = yield* projects.get(projectId);
      return isIn(zones, zoneId) ? undefined : yield* gone;
    }),
    project: Effect.fnUntraced(function* (id, call) {
      const project = (yield* readable.project(id, call)) ?? (yield* gone);
      yield* authorize(call, project);
      return project;
    }),
    gone,
  };
  const places = yield* makeMentionedPlaces(projectId, reach);
  const settings = yield* makeSettingsToRead(projectId);
  const reader = yield* makeConversationReader();
  const viewOf = (call: Asker): View<Tool.ToolFailure> => ({
    thread: Effect.fnUntraced(function* (id) {
      const thread = (yield* readable.thread(id, call)) ?? (yield* gone);
      yield* authorize(call, thread);
      return thread;
    }),
    items: (items, of) => readable.items(items, of, call),
    isTold: (place) => readable.isTold(place, call),
    isToldAll: Effect.map(ceilings.of(call), (ceiling) => ceiling === undefined),
    way: Effect.fnUntraced(function* (way) {
      const ceiling = yield* ceilings.of(call);
      const visible = ceiling === undefined ? way : yield* ceiling.way(way);
      return yield* Effect.filter(
        visible,
        Effect.fnUntraced(function* (step) {
          const place = parseFragmentId(step.id);
          if (place === undefined) {
            return false;
          }
          const thread = yield* readable.thread(place.threadId, call);
          return thread !== undefined && (yield* Effect.isSuccess(authorize({ threadId }, thread)));
        }),
      );
    }),
    gone,
  });

  const read = Effect.fnUntraced(function* (
    kind: MentionKind,
    id: string,
    call: Asker & Pick<Tool.ToolCall, "callId" | "inScript">,
  ) {
    switch (kind) {
      case "thread":
        return yield* reader(viewOf(call)).thread(Thread.ThreadId.make(id));
      case "message":
        return yield* reader(viewOf(call)).message(id);
      case "terminal": {
        const terminal = yield* terminals.get(TerminalId.make(id));
        yield* reach.project(terminal.projectId, call);
        return `# Terminal: ${terminal.title} (${terminal.state})\n\n${yield* endKept(yield* terminals.text(terminal.id), call, keep)}`;
      }
      case "files":
        return yield* places.files(id, call);
      case "file":
        return yield* places.file(id, call);
      case "attachment":
        return yield* places.attachment(AttachmentId.make(id), call);
      case "capture":
        return yield* Tool.failed("What was captured is only with the message that speaks of it.");
      case "project": {
        const of = ProjectId.make(id);
        yield* reach.project(of, call);
        const { own, parents, environments } = yield* projects.equipped(of, of === projectId ? threadId : undefined);
        const usual = Object.entries(own.settings.equipment ?? {}).flatMap(([ref, level]) =>
          isInstanceRef(ref) && kindOf(ref) === ENV && level === "on" ? [nameOf(ref)] : [],
        );
        const names = new Set([...usual, ...environments.map(({ name }) => name)]);
        const ceiling = yield* ceilings.of(call);
        const reached = ceiling === undefined ? undefined : new Set((yield* ceiling.projects).map((one) => one.id));
        const here = yield* projects.get(projectId);
        const isNamed = (one: typeof here) =>
          (reached === undefined || one.id === projectId || reached.has(one.id)) &&
          (one.id === of || inFamily(here, one));
        const isTold = ceiling === undefined || reached?.has(of);
        const talks = (isTold ? yield* ask(threadStore.list) : []).filter(
          ({ projectId: at, parent }) => at === of && parent === null,
        );
        const inside = (yield* projects.list).filter((one) => one.parentId === of && isNamed(one));
        return [
          `# Project: ${[...parents, own]
            .filter(isNamed)
            .map(({ name }) => name)
            .join(" / ")}`,
          `Environments: ${[...names].join(", ") || "none"}`,
          own.settings.instructions ?? "It has no instructions of its own.",
          ...insideText(talks, inside),
        ].join("\n\n");
      }
      case "settings": {
        const setting = parseSettingsId(id);
        return `# Settings: ${(setting === undefined ? undefined : yield* settings.about(setting, call)) ?? (yield* gone)}`;
      }
      case "skill": {
        return (
          (yield* skillText(id, yield* skills.offeredFiles(projectId, threadId))) ??
          (yield* Tool.failed(
            "This skill is not here. If it is among those that you can bring in, `equip` it. One of an MCP server comes with a message of the person that calls it.",
          ))
        );
      }
      case "equipment": {
        const found = (yield* equipment.of(projectId, threadId)).find(({ instance }) => instance.ref === id);
        // The person's own words brought it in. What they sent away since is as if it were not there.
        return found?.standing === "here" &&
          (found.plugin === undefined || (yield* plugins.isUsedIn(found.plugin, projectId, threadId)))
          ? `# ${id}\n\n${found.instance.kindName}. It is here. \`equip\` it again to read how it is used.`
          : yield* gone;
      }
      case "environment": {
        const environment = (yield* catalog.environments).find((candidate) => candidate.id === id);
        if (environment === undefined) {
          return yield* gone;
        }
        yield* reach.zones(environment.zones);
        const { environmentIds } = yield* projects.get(projectId);
        const attached = environmentIds.includes(environment.id);
        const seen = yield* vitals.of(environment);
        return `# Environment: ${environment.name}\n\n${seen === undefined ? "" : `${vitalsText(seen.vitals)}, at ${Iso.minute(seen.at)} UTC.\n\n`}${attached ? "It is attached: name it in `at`." : `It is not attached. If it is among those that you can bring in, \`equip\` it: \`${refOf(ENV, environment.name)}\`.`}`;
      }
    }
  });

  return Tool.own({
    name: "read_mention",
    description:
      "Read what a `loft:` link points to: a thread, a message in one with what was said around it, a terminal, a project, a file or folder, an environment, a setting, a skill, or something of a plugin such as a pull request.",
    input: Schema.Struct({
      link: Schema.String,
    }),
    resumable: true,
    readOnly: true,
    run: ({ link }, call) => {
      const target = parseMentionLink(link);
      if (target === undefined) {
        return Effect.fail(Tool.failed(`${link} is no link of Loft`));
      }
      return target.plugin === undefined
        ? read(target.kind, target.id, { threadId, callId: call.callId, inScript: call.inScript }).pipe(
            Effect.catchTag("NotFound", () => Effect.fail(gone)),
          )
        : readOfPlugin(target, call);
    },
  });
});
