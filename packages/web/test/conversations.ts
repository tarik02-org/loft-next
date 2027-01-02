import { ByHandId } from "@loft/domain/ByHand";
import { mediaKindOf } from "@loft/domain/mimeType";
import type { ByHand } from "@loft/domain/ByHand";
import { CallId } from "@loft/domain/CallId";
import { EnvironmentId, EnvironmentUnavailable } from "@loft/domain/Environment";
import type { Environment } from "@loft/domain/Environment";
import { BranchId, ThreadId } from "@loft/domain/Thread";
import type {
  Item,
  ItemContent,
  Thread,
  ThreadState,
  Turn,
  Unwritten,
  UserItem,
  WaitingMessage,
} from "@loft/domain/Thread";
import { ModelId, NOTHING_KNOWN } from "@loft/domain/Model";
import { EngineId } from "@loft/domain/Engine";
import type { Model } from "@loft/domain/Model";
import { NotFound } from "@loft/domain/error";
import { ProjectId } from "@loft/domain/Project";
import type { DeletedProject, Layout, Project } from "@loft/domain/Project";
import { RequestId } from "@loft/domain/Request";
import type { Ask, Ending, Request } from "@loft/domain/Request";
import { writerOf } from "@loft/domain/Speaker";
import type * as Schema from "effect/Schema";
import { changedBy } from "@loft/domain/SettingsChange";
import { USUAL } from "@loft/domain/Theme";
import { NOTHING_SPENT } from "@loft/domain/Usage";
import type { DraftValue } from "@loft/domain/Draft";
import { ZoneId } from "@loft/domain/Zone";
import type { Zone } from "@loft/domain/Zone";
import type { ViewOwner, ViewValue } from "@loft/domain/View";
import { NO_ZONE } from "@loft/domain/Zones";

import { Refused, standIn } from "./standInServer.ts";
import type { Answers, Asked } from "./standInServer.ts";
import { turnOf } from "@loft/client/testing/turns";

let lastSaid = 0;
/** The number of what the server says of views and drafts: that of what it says later is higher. */
export const saidNext = (): number => {
  lastSaid += 1;
  return lastSaid;
};

// What a server knows of conversations, and what it does with them, as far as the app can tell.

export const MODEL: Model = {
  id: ModelId.make("demo/echo"),
  engine: EngineId.make("demo"),
  name: "Echo",
  vendor: "Demo",
  provider: "demo",
  efforts: ["off"],
  defaultEffort: "off",
  superseded: false,
  facts: NOTHING_KNOWN,
};
// Not a fixed day: projects are settled a week after, and one like 12/25 reads as a version, "2/2".
const NOW = Date.now();
/** As a new Loft has it. */
const PERSONAL: Zone = { id: ZoneId.make("personal"), name: "Personal", isUsual: true, settings: {} };

export const user = (text: string, more: Partial<UserItem> = {}): UserItem => ({ _tag: "User", text, ...more });
export const agent = (text: string): ItemContent => ({
  _tag: "Assistant",
  text,
  thinking: "",
  toolCalls: [],
  error: null,
});
/** The agent begins a call, which runs until something is said of it. */
export const calls = (callId: string, name: string, input: Schema.JsonObject): ItemContent => ({
  _tag: "Assistant",
  text: "",
  thinking: "",
  toolCalls: [{ callId: CallId.make(callId), name, arguments: input }],
  error: null,
});

/** How an agent is: `stopped` by a person, or else as its thread says. */
type AgentState = ThreadState | "stopped";

/** A turn from each message of the person on. */
const turnsOf = ({
  items,
  state,
  cutOff,
  others,
}: Pick<Known, "cutOff" | "items" | "others" | "state">): ReadonlyArray<Turn> => {
  const begins = items.flatMap(({ content }, index) => (content._tag === "User" ? [index] : []));
  return begins.map((from, index) => {
    const isLast = index === begins.length - 1;
    const all = items.slice(from, begins[index + 1]);
    return turnOf(all, {
      ordinal: index + 1,
      ...(isLast ? others : {}),
      ...(all.some(({ position }) => cutOff.has(position)) ? { state: "stopped" } : {}),
      ...(isLast && state !== "idle" ? { state, ...(state === "running" ? { endedAt: null } : {}) } : {}),
    });
  });
};

interface Known {
  /** Who else has a hand in the last turn. */
  others?: Pick<Turn, "askedBy" | "levels" | "heldBy" | "files">;
  thread: Thread;
  state: AgentState;
  items: ReadonlyArray<Item>;
  /** The last things that were said before somebody stopped the agent. */
  cutOff: ReadonlySet<number>;
  branchId: BranchId;
  /** Of the one message that was edited: the position before it, and all of the thread in each version. */
  versions:
    | {
        readonly after: number;
        readonly items: ReadonlyMap<BranchId, ReadonlyArray<Item>>;
        readonly isOfSummary?: boolean;
      }
    | undefined;
  /** How many turns are told at a time, the last ones first. */
  page: number;
}

const counted = (text: string, words: string) => text.toLowerCase().split(words.toLowerCase()).length - 1;

/** The turns before a position, as many as are told at a time, or as many as it takes back to `from`. */
const pageOf = ({ page, ...known }: Known, before: number, from = Infinity) => {
  const turns = turnsOf(known).filter(({ first }) => first < before);
  const begins = turns.findLastIndex(({ first }) => first <= from);
  const told = turns.slice(Math.max(0, Math.min(turns.length - page, begins === -1 ? 0 : begins)));
  return { after: (told[0]?.first ?? 1) - 1, turns: told };
};

/** As many turns around a position, or before or after one. */
const windowOf = (
  { page, ...known }: Known,
  where: { readonly around: number } | { readonly before: number } | { readonly after: number },
) => {
  const turns = turnsOf(known);
  const at = "around" in where ? where.around : "before" in where ? where.before - 1 : where.after + 1;
  const index = turns.findLastIndex(({ first }) => first <= at);
  const from = "around" in where ? index - 1 : "before" in where ? index - page + 1 : index;
  const begin = Math.max(0, from);
  const end = "before" in where ? index + 1 : begin + page;
  const told = turns.slice(begin, end);
  const upTo = end < turns.length ? (told.at(-1)?.items.at(-1)?.position ?? null) : null;
  return { after: (told[0]?.first ?? 1) - 1, upTo, goesOn: false, turns: told, later: [] };
};

/** One of this name, as it is at first. */
export const threadOf = (name: string, more: Partial<Thread> = {}): Thread => ({
  id: ThreadId.make(name),
  projectId: ProjectId.make(`project of ${name}`),
  title: name,
  model: MODEL.id,
  engine: MODEL.engine,
  effort: null,
  state: "idle",
  unread: false,
  parent: null,
  forkedFrom: null,
  startedBy: null,
  closedAt: null,
  createdAt: NOW,
  updatedAt: NOW,
  ...more,
});

/** A project for each of these names, with a thread of that name in it. */
export function makeConversations(names: ReadonlyArray<string>) {
  const threads = new Map(
    names.map((name): [string, Known] => [
      name,
      {
        thread: threadOf(name),
        state: "idle",
        items: [],
        cutOff: new Set(),
        branchId: BranchId.make(`${name} 1`),
        versions: undefined,
        page: Infinity,
      },
    ]),
  );
  const projects = new Map(
    names.map((name): [string, Project] => [
      `project of ${name}`,
      {
        id: ProjectId.make(`project of ${name}`),
        parentId: null,
        environmentIds: [],
        name,
        isNamed: true,
        zoneId: PERSONAL.id,
        settings: {},
        equipment: [],
        pin: null,
        settled: null,
        snoozedUntil: null,
        createdAt: NOW,
        touchedAt: NOW,
        reopenedAt: null,
        settlesOnlyByHand: false,
      },
    ]),
  );
  const requests = new Map<string, Request>();
  /** What was said for longer with their answers. */
  let byHand: ReadonlyArray<ByHand> = [];
  /** What went with each project that was deleted. */
  const deleted = new Map<string, ReadonlyArray<Project>>();
  const isDeleted = ({ projectId }: Thread) => [...deleted.values()].flat().some(({ id }) => id === projectId);
  const deletedOf = (id: string | undefined): DeletedProject | undefined => {
    const gone = deleted.get(id ?? "");
    const first = gone?.find((one) => one.id === id);
    return gone === undefined || first === undefined
      ? undefined
      : { id: first.id, name: first.name, inside: gone.length - 1, at: NOW, until: Date.now() + 30 * 24 * 3_600_000 };
  };
  const layouts = new Map<string, Layout>();
  /** What the page keeps of itself, by the project or for the person. */
  const views = new Map<ViewOwner, Map<string, ViewValue>>();
  /** What somebody has begun and not sent. */
  const drafts = new Map<string, DraftValue>();
  const of = (id: string) => {
    const found = threads.get(id);
    if (found === undefined) {
      throw new Error(`There is no thread ${id}`);
    }
    return found;
  };
  const eventsOf = (id: string, from?: number) => {
    const known = of(id);
    return [
      { _tag: "Turns" as const, branchId: known.branchId, ...pageOf(known, Infinity, from) },
      { _tag: "State" as const, state: known.thread.state, waiting: waiting.get(id) ?? [] },
      { _tag: "Live" as const, live: { partial: null, tools: [] } },
    ];
  };

  /** How many tokens those threads have that their provider has forgotten. */
  const forgotten = new Map<string, number>();
  const usageOf = (threadId: string) => ({
    context: forgotten.get(threadId) ?? null,
    window: null,
    dearerAbove: null,
    compactsAt: null,
    canCompact: false,
    sumsUpFirstFrom: forgotten.has(threadId) ? 0 : null,
    total: NOTHING_SPENT,
    subagents: NOTHING_SPENT,
  });
  /** What no agent has taken. */
  const waiting = new Map<string, ReadonlyArray<WaitingMessage>>();
  /** Threads whose agents are slow to begin: they take what is sent once a test says so. */
  const slow = new Set<string>();
  /** Environments over SSH, and whether somebody has trusted their keys. */
  const hosts = new Map<string, { readonly environment: Environment; readonly isTrusted: boolean }>();
  const hostOf = (id: string) => {
    const found = hosts.get(id);
    if (found === undefined) {
      throw new Error(`There is no environment ${id}`);
    }
    return found;
  };
  const fork = (threadId: string, position = Infinity): Thread => {
    const { thread, items } = of(threadId);
    const id = ThreadId.make(`fork-of-${threadId}`);
    const forked = {
      ...thread,
      id,
      title: `Fork of ${thread.title}`,
      forkedFrom: { threadId: thread.id, position: 0 },
      createdAt: Date.now(),
    };
    threads.set(id, {
      thread: forked,
      state: "idle",
      items: items.filter((item) => item.position <= position),
      cutOff: new Set(),
      branchId: BranchId.make(`${id} 1`),
      versions: undefined,
      page: Infinity,
    });
    return forked;
  };
  /** Into a new project, inside the one that it is in. */
  const makeProject = (threadId: string): Project => {
    const { thread, ...rest } = of(threadId);
    const parent = projects.get(thread.projectId);
    if (parent === undefined) {
      throw new Error(`${threadId} is in no project`);
    }
    const id = ProjectId.make(`own project of ${threadId}`);
    const made = { ...parent, id, parentId: parent.id, name: thread.title };
    projects.set(id, made);
    threads.set(threadId, { ...rest, thread: { ...thread, projectId: id } });
    return made;
  };
  const answers: Answers = {
    "changes.watch": () => [[]],
    "views.watch": ({ owner }) => [{ isAll: true, at: saidNext(), values: [...(views.get(owner)?.values() ?? [])] }],
    "views.save": ({ owner, values }) => {
      const kept = views.get(owner) ?? new Map<string, ViewValue>();
      views.set(owner, kept);
      for (const value of values) {
        kept.set(JSON.stringify([value.tab, value.key]), value);
      }
      return { at: saidNext(), otherwise: [] };
    },
    "drafts.watch": () => [{ isAll: true, at: saidNext(), values: [...drafts.values()] }],
    "drafts.save": ({ values }) => {
      for (const { known: _known, ...value } of values) {
        drafts.set(`${value.id} ${value.isOthers}`, value);
      }
      return { at: saidNext(), otherwise: [] };
    },
    "plugins.watch": () => [[]],
    "themes.appearance": () => ({ revision: 1, themes: [], chosen: USUAL }),
    "diagnostics.report": () => ({ spans: false }),
    "updates.list": () => ({ kinds: [], things: [] }),
    "updates.state": () => ({
      version: "dev",
      canUpdate: false,
      newer: null,
      isUpdating: false,
      checkedAt: null,
      problem: null,
      build: null,
      isDeveloperMode: false,
      canHardRestart: false,
    }),
    "settings.get": () => ({}),
    "credentials.list": () => ({ stores: [], credentials: [] }),
    "credentials.given": () => [],
    "connections.list": () => ({ services: [], apps: [], connections: [] }),
    "zones.list": () => [PERSONAL],
    "environments.list": () => [...hosts.values()].map(({ environment }) => environment),
    "environments.vitals": () => [[]],
    "environments.status": ({ environmentId }) => {
      const { environment, isTrusted } = hostOf(environmentId);
      if (!isTrusted) {
        throw new Refused(
          new EnvironmentUnavailable({
            environment: environment.name,
            reason: { _tag: "UnknownHostKey" },
            detail: "not trusted",
          }),
        );
      }
      return { os: "linux", arch: "x64", home: "/home/mira" };
    },
    "environments.hostKey": () => ({ lines: ["a line"], fingerprints: ["SHA256:of-the-host"] }),
    "environments.trustHostKey": ({ environmentId }) => {
      hosts.set(environmentId, { ...hostOf(environmentId), isTrusted: true });
    },
    "providers.models": () => [MODEL],
    "speech.models": () => [],
    "profiles.engines": () => [{ id: MODEL.engine, name: "Demo", options: {} }],
    "profiles.list": () => [],
    "policies.list": () => [],
    "presets.list": () => [],
    "levels.list": () => [],
    "providers.list": () => [],
    "providers.health": () => [],
    "harnesses.list": () => [],
    "providers.marks": () => [],
    "mcp.list": () => [],
    "skills.list": () => [],
    "equipment.list": () => [],
    "requests.byHand": () => byHand,
    "requests.mayAsk": () => [],
    "requests.tagged": () => [],
    "requests.takeBack": ({ byHandId }) => {
      byHand = byHand.filter(({ id }) => id !== byHandId);
    },
    "turnedOff.list": () => [],
    "equipment.offer": () => null,
    "requests.offer": () => null,
    "subscriptions.list": () => [],
    "threads.waits": () => [],
    "projects.outcomes": () => [],
    "machines.list": () => [],
    "computers.list": () => [],
    "machines.templates": () => [],
    "machines.providers": () => [],
    "folders.list": () => [],
    "projectCommands.list": () => [],
    "terminals.shells": () => [],
    "terminals.commands": () => [],
    "projects.list": () => [...projects.values()],
    "projects.some": ({ projectIds }) => projectIds.flatMap((id) => projects.get(id) ?? []),
    "projects.update": ({ projectId, settled, snoozedUntil, pinned, settlesOnlyByHand }) => {
      const known = projects.get(projectId);
      if (known === undefined) {
        throw new Error(`There is no project ${projectId}`);
      }
      const updated = {
        ...known,
        ...(settled === undefined ? {} : { settled }),
        ...(settlesOnlyByHand === undefined ? {} : { settlesOnlyByHand }),
        ...(snoozedUntil === undefined ? {} : { snoozedUntil }),
        ...(pinned === undefined ? {} : { pin: pinned ? 0 : null }),
      };
      projects.set(projectId, updated);
      return updated;
    },
    "projects.configure": ({ projectId, settings }) => {
      const known = projects.get(projectId);
      if (known === undefined) {
        throw new Error(`There is no project ${projectId}`);
      }
      const updated = { ...known, settings: changedBy(known.settings, settings) };
      projects.set(projectId, updated);
      return updated;
    },
    "projects.create": ({ newId, parentId, name, zoneId, settings }) => {
      const id = ProjectId.make(newId ?? name);
      const made: Project = {
        id,
        parentId,
        environmentIds: [],
        name,
        isNamed: true,
        zoneId: zoneId ?? projects.get(parentId ?? "")?.zoneId ?? PERSONAL.id,
        settings,
        equipment: [],
        pin: null,
        settled: null,
        snoozedUntil: null,
        createdAt: Date.now(),
        touchedAt: Date.now(),
        reopenedAt: null,
        settlesOnlyByHand: false,
      };
      projects.set(id, made);
      return made;
    },
    "projects.previewMove": ({ projectId, parentId }) => {
      const from = projects.get(projectId)?.zoneId ?? PERSONAL.id;
      const to = projects.get(parentId ?? "")?.zoneId ?? from;
      return {
        problem: null,
        zone: { from, to },
        comes: [],
        goes: [],
        credentials: { comes: [], goes: [] },
        kept: { comes: [], goes: [], stays: [] },
      };
    },
    "projects.move": ({ projectId, parentId }) => {
      const known = projects.get(projectId);
      if (known === undefined) {
        throw new Error(`There is no project ${projectId}`);
      }
      const moved = { ...known, parentId };
      projects.set(projectId, moved);
      return moved;
    },
    "projects.pin": ({ projectIds }) => {
      for (const [id, project] of projects) {
        const at = projectIds.indexOf(project.id);
        projects.set(id, { ...project, pin: at === -1 ? null : at });
      }
    },
    "projects.remove": ({ projectId, children }) => {
      const gone = [...projects.values()].filter(
        ({ id, parentId }) => id === projectId || (children === "remove" && parentId === projectId),
      );
      deleted.set(projectId, gone);
      for (const { id } of gone) {
        projects.delete(id);
      }
    },
    "projects.deleted": () => [...deleted.keys()].flatMap((id) => deletedOf(id) ?? []),
    "projects.deletedWith": ({ id }) =>
      deletedOf([...deleted.keys()].find((one) => one === id || one === `project of ${id}`)) ?? null,
    "projects.restore": ({ projectId }) => {
      const back = deleted.get(projectId) ?? [];
      deleted.delete(projectId);
      for (const project of back) {
        projects.set(project.id, project);
      }
      const first = back.find(({ id }) => id === projectId);
      if (first === undefined) {
        throw new Error(`There is no deleted project ${projectId}`);
      }
      return first;
    },
    "projects.removeForGood": ({ projectId }) => {
      deleted.delete(projectId);
    },
    "projects.layout": ({ projectId }) => layouts.get(projectId) ?? null,
    "projects.saveLayout": ({ projectId, layout }) => {
      layouts.set(projectId, layout);
    },
    "threads.list": () => [...threads.values()].flatMap(({ thread }) => (isDeleted(thread) ? [] : thread)),
    "threads.older": () => [],
    "threads.ofProject": ({ projectId }) =>
      [...threads.values()].flatMap(({ thread }) =>
        thread.projectId === projectId && thread.parent === null ? [thread.id] : [],
      ),
    "threads.around": ({ threadId }) =>
      [...threads.values()].flatMap(({ thread }) => (thread.parent?.threadId === threadId ? [thread.id] : [])),
    "threads.some": ({ threadIds }) =>
      threadIds.flatMap((id) => {
        const thread = threads.get(id)?.thread;
        return thread === undefined || isDeleted(thread) ? [] : thread;
      }),
    "threads.update": ({ threadId, settled, model, engine, effort, speed, cache }) => {
      const known = of(threadId);
      known.thread = {
        ...known.thread,
        ...(settled === undefined
          ? {}
          : { closedAt: settled ? NOW : null, ...(settled ? {} : { isKeptOpen: true as const }) }),
        ...(typeof model === "string" ? { model } : {}),
        ...(engine === undefined ? {} : { engine }),
        ...(effort === undefined ? {} : { effort }),
        ...(speed === undefined && model === undefined && engine === undefined ? {} : { speed: speed ?? "normal" }),
      };
      if (cache !== undefined) {
        const { cache: _before, ...thread } = known.thread;
        known.thread = cache === null ? thread : { ...thread, cache };
      }
      return known.thread;
    },
    "threads.versions": ({ threadId }) => {
      const { branchId, versions } = of(threadId);
      const branchIds = [...(versions?.items.keys() ?? [])];
      const [, whole] = versions?.items.values() ?? [];
      return {
        branchId,
        places:
          versions === undefined
            ? []
            : [
                {
                  after: versions.after,
                  shown: branchIds.indexOf(branchId),
                  branchIds,
                  ...(versions.isOfSummary ? { isOfSummary: true as const } : {}),
                  ...(versions.isOfSummary && whole?.at(-1)?.position === versions.after
                    ? { isWholeEmpty: true as const }
                    : {}),
                },
              ],
      };
    },
    "threads.events": ({ threadId, from, after, mayBeginAnew }) => {
      if (isDeleted(of(threadId).thread)) {
        throw new Refused(new NotFound({ entity: "Thread", id: threadId }));
      }
      const [turns, ...more] = eventsOf(threadId, from);
      const isTooMuch =
        mayBeginAnew === true && after !== null && turns?._tag === "Turns" && turns.after > after.position;
      return isTooMuch ? [{ ...turns, isAnew: true as const }, ...more] : eventsOf(threadId, from);
    },
    "threads.turns": ({ threadId, before, from }) => pageOf(of(threadId), before, from),
    "threads.window": ({ threadId, ...where }) => windowOf(of(threadId), where),
    "threads.media": ({ threadId }) =>
      turnsOf(of(threadId))
        .flatMap(({ items }) => items)
        .flatMap(({ position, content }) =>
          ("attachments" in content ? (content.attachments ?? []) : [])
            .filter((file) => mediaKindOf(file) !== undefined)
            .map((file) => ({ place: { _tag: "Text" as const, position }, file })),
        ),
    "threads.outline": ({ threadId }) => ({
      after: 0,
      messages: turnsOf(of(threadId)).flatMap(({ first, items }) => {
        const [message] = items;
        const said = items.findLast(({ content }) => content._tag === "Assistant" && content.text !== "")?.content;
        return message?.content._tag === "User"
          ? [
              {
                position: first,
                who: writerOf(message.content),
                beginsTurn: true,
                text: message.content.text,
                answer: said?._tag === "Assistant" ? said.text : "",
              },
            ]
          : [];
      }),
    }),
    "threads.send": (asked) => {
      take(asked);
    },
    "threads.card": ({ threadId }) => {
      const last = of(threadId).items.findLast(({ content }) => content._tag === "Assistant" && content.text !== "");
      return {
        said: last?.content._tag === "Assistant" ? { text: last.content.text, isError: false, isSentOut: false } : null,
        worksSince: null,
        calls: [],
        usage: usageOf(threadId),
      };
    },
    "threads.takeBack": ({ threadId, messageId }) => {
      setWaiting(
        threadId,
        (waiting.get(threadId) ?? []).filter(({ id }) => id !== messageId),
      );
    },
    "threads.lift": ({ threadId, askerId, isLifted }) => {
      const known = of(threadId);
      const askedBy = (known.others?.askedBy ?? []).map(({ id, name, limitsAt, isLifted: was }) => ({
        id,
        name,
        limitsAt,
        isLifted: id === askerId ? isLifted : was,
      }));
      const heldBy = (known.others?.heldBy ?? []).map((one) =>
        one.id === askerId ? { id: one.id, threadId: one.threadId, level: one.level, isLifted } : one,
      );
      known.others = {
        askedBy,
        levels: askedBy.every((one) => one.isLifted) ? [] : ["colleague"],
        heldBy,
      };
      change(threadId, "running", []);
    },
    "threads.stop": ({ threadId }) => {
      change(threadId, "stopped", []);
    },
    "threads.goOn": ({ threadId }) => {
      change(threadId, "running", []);
    },
    "threads.edit": ({ threadId, position, message, newId }) => {
      edit(threadId, position, message.text, { sentAs: `sent:${newId}` });
    },
    "threads.choose": ({ threadId, branchId }) => {
      const known = of(threadId);
      known.items = known.versions?.items.get(branchId) ?? [];
      known.branchId = branchId;
      change(threadId, "idle", []);
    },
    "threads.goOnFromWhole": ({ threadId }) => {
      const known = of(threadId);
      const at = known.items.findIndex(({ content }) => content._tag === "Compaction");
      const before = known.versions?.items ?? new Map([[known.branchId, known.items]]);
      known.branchId = BranchId.make(`${threadId} 2`);
      known.items = known.items.slice(0, at);
      known.versions = { after: known.items.at(-1)?.position ?? 0, items: before, isOfSummary: true };
      change(threadId, "idle", []);
    },
    "threads.fork": ({ threadId, position }) => fork(threadId, position),
    "threads.previewProject": ({ threadId }) => ({
      problem: null,
      files: 2,
      sandboxes: [],
      hasGuests: true,
      pausesRunning: of(threadId).state === "running",
    }),
    "threads.makeProject": ({ threadId }) => makeProject(threadId),
    "handover.preview": () => null,
    "context.pendingInstructions": () => null,
    "notifications.seen": () => undefined,
    "notifications.inSight": () => undefined,
    "requests.hold": () => undefined,
    "search.inThread": ({ threadId, words }) =>
      of(threadId).items.flatMap(({ position, content }) => {
        const count = "text" in content && typeof content.text === "string" ? counted(content.text, words) : 0;
        return count === 0 ? [] : [{ place: { _tag: "Text" as const, position }, count }];
      }),
    "usage.thread": ({ threadId }) => usageOf(threadId),
    "requests.open": () => [...requests.values()].filter(({ answer }) => answer === null),
    "requests.ofThread": ({ threadId }) => [...requests.values()].filter((one) => one.threadId === threadId),
    "requests.givenBefore": () => [],
    "requests.answer": (asked) => {
      settle(asked);
    },
  };
  const server = standIn(answers);

  const tellThread = (id: string) => {
    server.tell("threads.events", eventsOf(id), ({ threadId }) => threadId === id);
    server.tell("changes.watch", [[{ topic: "threads", ids: [ThreadId.make(id)] }]]);
  };
  const change = (id: string, state: AgentState, items: ReadonlyArray<ItemContent>) => {
    const known = of(id);
    known.items = [
      ...known.items,
      ...items.map((content, index) => ({
        position: (known.items.at(-1)?.position ?? 0) + index + 1,
        createdAt: NOW,
        content,
      })),
    ];
    known.state = state;
    if (state === "stopped") {
      known.cutOff = new Set([...known.cutOff, known.items.at(-1)?.position ?? 0]);
    }
    known.thread = { ...known.thread, state: state === "stopped" ? "idle" : state };
    if (known.versions !== undefined) {
      known.versions = {
        ...known.versions,
        items: new Map([...known.versions.items, [known.branchId, known.items]]),
      };
    }
    tellThread(id);
  };
  const setWaiting = (id: string, messages: ReadonlyArray<WaitingMessage>) => {
    const known = of(id);
    const { held: _held, ...thread } = known.thread;
    const held = messages.filter(({ isHeld }) => isHeld === true).length;
    waiting.set(id, messages);
    known.thread = held === 0 ? thread : { ...thread, held };
    tellThread(id);
  };
  /** Another version of the message there, which the agent works on. */
  const edit = (id: string, position: number, text: string, more: Partial<UserItem> = {}) => {
    const known = of(id);
    const before = known.versions?.items ?? new Map([[known.branchId, known.items]]);
    known.branchId = BranchId.make(`${id} ${before.size + 1}`);
    known.items = known.items.filter((item) => item.position < position);
    known.versions = { after: position - 1, items: before };
    change(id, "running", [user(text, more)]);
  };
  /** Takes a message as the server does: once, also when it comes twice. */
  const take = ({ threadId, newId, message }: Asked<"threads.send">) => {
    const sentAs = `sent:${newId}`;
    const { recording } = message;
    if (recording !== undefined) {
      setWaiting(threadId, [
        ...(waiting.get(threadId) ?? []),
        {
          id: `waiting ${newId}`,
          at: NOW,
          content: user(message.text, { sentAs, recording }),
          unwritten: { _tag: "Writing" },
        },
      ]);
      return;
    }
    if (slow.has(threadId)) {
      const known = of(threadId);
      [known.state, known.thread] = ["running", { ...known.thread, state: "running" }];
      setWaiting(threadId, [
        ...(waiting.get(threadId) ?? []),
        { id: `waiting ${newId}`, at: NOW, content: user(message.text, { sentAs }) },
      ]);
      return;
    }
    if (!of(threadId).items.some(({ content }) => content._tag === "User" && content.sentAs === sentAs)) {
      change(threadId, "running", [user(message.text, { sentAs })]);
    }
  };
  /** The first answer counts. */
  const settle = ({ requestId, answer }: Pick<Asked<"requests.answer">, "requestId"> & { readonly answer: Ending }) => {
    if ("longer" in answer) {
      const { things, place, lasting } = answer.longer;
      const threadId = requests.get(requestId)?.threadId ?? ThreadId.make("");
      byHand = [
        ...byHand,
        ...things.map((thing, index) => ({
          id: ByHandId.make(`${requestId} ${index}`),
          thing,
          word: answer._tag === "Declined" ? ("never" as const) : ("allow" as const),
          place:
            place._tag === "Thread"
              ? { _tag: place._tag, threadId }
              : place._tag === "Zone"
                ? { _tag: place._tag, zoneId: PERSONAL.id }
                : place,
          endsAt: lasting._tag === "Until" ? lasting.endsAt : null,
          saidAt: NOW,
        })),
      ];
    }
    const known = requests.get(requestId);
    if (known?.answer === null) {
      requests.set(requestId, { ...known, answer });
    }
    tellRequests();
  };
  const tellRequests = () => {
    server.tell("changes.watch", [["requests"]]);
  };
  /** Something else of a thread is so from now on. One that nobody knew begins with that, in the first project. */
  const know = (id: string, more: Partial<Thread>) => {
    const known = threads.get(id) ?? {
      ...of(names[0] ?? ""),
      items: [],
      versions: undefined,
      branchId: BranchId.make(`${id} 1`),
    };
    const thread = { ...known.thread, id: ThreadId.make(id), title: id, ...more };
    threads.set(id, { ...known, thread, state: thread.state });
    tellThread(id);
  };
  return {
    server,
    /** Something is said in a thread, by whom ever, and its agent works from then on, or rests. */
    say: change,
    take,
    edit,
    /** From now on so many turns are told at a time, and those before them only once they are asked for. */
    tellInPages: (id: string, page: number) => {
      of(id).page = page;
    },
    know,
    /** Begins one with a message, as the server does, and answers with it. */
    begin: (id: string, { newId = "", message }: Pick<Asked<"threads.start">, "newId" | "message">): Thread => {
      know(id, {});
      take({ threadId: ThreadId.make(id), newId, message });
      return of(id).thread;
    },
    /** Its agent works for somebody else than the person, and goes only so far for them. */
    workFor: (id: string, others: Pick<Turn, "askedBy" | "levels" | "heldBy" | "files">) => {
      of(id).others = others;
      change(id, "running", [user("Look at the tide")]);
    },
    /** Its provider has forgotten so many tokens of it, and it is to be summed up before the next message. */
    forget: (id: string, size: number) => {
      forgotten.set(id, size);
    },
    /** The agent of a thread was stopped before it had this. */
    hold: (id: string, text: string) => {
      setWaiting(id, [...(waiting.get(id) ?? []), { id: `held ${text}`, at: NOW, content: user(text), isHeld: true }]);
    },
    /** Something waits for the agent of a thread, whoever wrote it. */
    wait: (id: string, message: WaitingMessage) => {
      setWaiting(id, [...(waiting.get(id) ?? []), message]);
    },
    /** How it stands with the words of what was spoken there. */
    unwritten: (id: string, unwritten: Unwritten) => {
      setWaiting(
        id,
        (waiting.get(id) ?? []).map(({ id: messageId, at, content }) => ({ id: messageId, at, content, unwritten })),
      );
    },
    /** The agent of a thread takes nothing before it is said so. */
    slowDown: (id: string) => {
      slow.add(id);
    },
    /** It takes all that waits, and goes on or fails with that. */
    takeAll: (id: string, state: AgentState = "running", ...more: ReadonlyArray<ItemContent>) => {
      const all = waiting.get(id) ?? [];
      // As the server does, which tells of what was taken before it says what still waits.
      waiting.set(id, []);
      const updated = more.filter(({ _tag }) => _tag === "Instructions");
      const rest = more.filter(({ _tag }) => _tag !== "Instructions");
      change(id, state, [...updated, ...all.map(({ content }) => content), ...rest]);
    },
    /** It is stopped before it has any of that. */
    stopBefore: (id: string) => {
      const known = of(id);
      [known.state, known.thread] = ["idle", { ...known.thread, state: "idle" }];
      setWaiting(
        id,
        (waiting.get(id) ?? []).map(({ id: messageId, at, content }) => ({ id: messageId, at, content, isHeld: true })),
      );
    },
    /** Has a thread work on hosts over SSH, whose keys nobody has trusted. */
    workOn: (id: string, ...places: ReadonlyArray<string>) => {
      const environmentIds = places.map((host) => {
        const environmentId = EnvironmentId.make(host);
        const target = { _tag: "Ssh", host: `${host}.example` } as const;
        hosts.set(host, { environment: { id: environmentId, name: host, target, zones: NO_ZONE }, isTrusted: false });
        return environmentId;
      });
      const projectId = ProjectId.make(`project of ${id}`);
      const project = projects.get(projectId);
      if (project !== undefined) {
        projects.set(projectId, { ...project, environmentIds });
      }
      server.tell("changes.watch", [["environments", { topic: "projects", ids: [projectId] }]]);
    },
    /** Somebody trusts the key of a host on another page. */
    trust: (host: string) => {
      hosts.set(host, { ...hostOf(host), isTrusted: true });
      server.tell("changes.watch", [["environments"]]);
    },
    /** Somebody puts it aside on another page. */
    close: (id: string) => {
      const known = of(id);
      known.thread = { ...known.thread, closedAt: NOW };
      tellThread(id);
    },
    /** Somebody forks it on another page. */
    fork: (id: string) => {
      tellThread(fork(id).id);
    },
    /** Its project enters a zone, by somebody on another page. */
    enter: (id: string, zoneId: ZoneId) => {
      const projectId = ProjectId.make(`project of ${id}`);
      const project = projects.get(projectId);
      if (project !== undefined) {
        projects.set(projectId, { ...project, zoneId });
        server.tell("changes.watch", [[{ topic: "projects", ids: [projectId] }]]);
      }
    },
    /** Somebody removes its project on another page. */
    remove: (id: string) => {
      const projectId = ProjectId.make(`project of ${id}`);
      projects.delete(projectId);
      threads.delete(id);
      server.tell("changes.watch", [
        [
          { topic: "projects", ids: [projectId] },
          { topic: "threads", ids: [ThreadId.make(id)] },
        ],
      ]);
    },
    /** The call of an agent waits for the person with this. */
    ask: (id: string, callId: string, ask: Ask, more: Pick<Request, "goesOnAt" | "held" | "leftAt"> = {}) => {
      const requestId = RequestId.make(`${id} ${callId}`);
      requests.set(requestId, {
        id: requestId,
        threadId: ThreadId.make(id),
        callId: CallId.make(callId),
        ask,
        ...more,
        answer: null,
        createdAt: NOW,
      });
      tellRequests();
    },
    settle,
    /** A person says in another place whether they are done with the project of a thread. */
    settleProject: (name: string, settled: boolean | null) => {
      const id = ProjectId.make(`project of ${name}`);
      const project = projects.get(id);
      if (project !== undefined) {
        projects.set(id, { ...project, settled });
        server.tell("changes.watch", [[{ topic: "projects", ids: [id] }]]);
      }
    },
    /** Somebody puts the project of one thread into that of another. */
    moveUnder: (name: string, other: string) => {
      const id = ProjectId.make(`project of ${name}`);
      const project = projects.get(id);
      if (project !== undefined) {
        projects.set(id, { ...project, parentId: ProjectId.make(`project of ${other}`) });
        server.tell("changes.watch", [[{ topic: "projects", ids: [id] }]]);
      }
    },
  };
}
