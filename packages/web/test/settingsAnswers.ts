import { ChannelId } from "@loft/domain/Notification";
import { PluginId } from "@loft/domain/Plugin";
import { atAddress } from "@loft/domain/McpServer";
import { updatableId } from "@loft/domain/Updatable";
import { ThreadId } from "@loft/domain/Thread";
import * as Auth from "@loft/domain/Auth";
import { builtIn } from "@loft/client/appearance/builtInThemes";
import { LoftRpcs } from "@loft/domain/LoftRpcs";
import { USUAL } from "@loft/domain/Theme";
import { onlyIn } from "@loft/domain/Zones";
import { ZoneId } from "@loft/domain/Zone";
import { Automation } from "@loft/plugin-automation/Automation";
import { CodingRpcs } from "@loft/plugin-coding/CodingRpcs";
import { ContactLine } from "@loft/plugin-contacts/Contact";
import { MemoryRpcs } from "@loft/plugin-memory/MemoryRpcs";
import { ModelsDevRpcs } from "@loft/plugin-models-dev/ModelsDevRpcs";
import { PortalRpcs } from "@loft/plugin-portal/PortalRpcs";
import { PROBLEMS, ProblemLine } from "@loft/plugin-problems/Problem";
import { UsageRpcs } from "@loft/plugin-usage/UsageRpcs";
import { zoneHere } from "@loft/utils/wallClock";
import * as Schema from "effect/Schema";
import type * as Rpc from "effect/rpc/Rpc";
import type * as RpcGroup from "effect/rpc/RpcGroup";

import { KEYS } from "@loft/client/connection/keys";

import { preset } from "./settingsServer.ts";

// What the server answers when the settings are drawn, with something of each kind, as it is sent.

const asked = LoftRpcs.merge(CodingRpcs, MemoryRpcs, ModelsDevRpcs, PortalRpcs, UsageRpcs);
const MEMORIES = ["memory", "memories"];
type Asked = RpcGroup.Rpcs<typeof asked>;
type QueryKey = ReadonlyArray<string | number>;

const kept = <S extends Schema.Codec<unknown, unknown>>(queryKey: QueryKey, schema: S, answer: S["Encoded"]) => {
  const decode = Schema.decodeUnknownSync(schema);
  return { queryKey, data: decode(answer) };
};
const answered = <Tag extends Asked["_tag"]>(
  tag: Tag,
  queryKey: QueryKey,
  answer: Rpc.SuccessEncoded<Extract<Asked, { readonly _tag: Tag }>>,
) => {
  const rpc = asked.requests.get(tag);
  if (rpc === undefined) {
    throw new Error(`Nothing is asked as ${tag}`);
  }
  return kept(queryKey, rpc.successSchema, answer);
};

export const TIME = Date.UTC(2026, 11, 25);
const zone = { id: "zone", name: "Work", isUsual: true, settings: {} };
const can = { suspend: true, keepsDisk: true };
const facts = {
  window: 200_000,
  longestInput: null,
  longestAnswer: 8000,
  efforts: ["low"],
  takes: ["text", "image"],
  makes: ["text"],
  price: null,
} as const;
const nobody = {
  name: null,
  protocol: null,
  window: null,
  longestInput: null,
  longestAnswer: null,
  efforts: null,
  takes: null,
  makes: null,
  price: null,
};
/** By what the app keeps it. */
export const known = [
  answered("themes.appearance", KEYS.appearance, {
    revision: 1,
    themes: [{ id: "3f0c1a52-7d0e-4b7e-9a53-5f1f6f0f2a11", name: "Mine", base: "loft", look: builtIn("loft").look }],
    chosen: USUAL,
  }),
  answered("zones.list", KEYS.zones, [zone, { ...zone, id: "own", name: "Own", isUsual: false }]),
  answered("projects.list", KEYS.projects, [
    {
      id: "project",
      parentId: null,
      environmentIds: [],
      name: "Tidewatch",
      isNamed: true,
      zoneId: "zone",
      settings: { instructions: "Heights are in metres" },
      equipment: [],
      pin: null,
      settled: false,
      snoozedUntil: null,
      createdAt: TIME,
      touchedAt: TIME,
      reopenedAt: null,
      settlesOnlyByHand: false,
    },
  ]),
  answered("environments.list", KEYS.environments, [
    { id: "env", name: "nimbus", target: { _tag: "Ssh", host: "nimbus" }, zones: onlyIn(ZoneId.make("zone")) },
  ]),
  answered("providers.models", KEYS.models, []),
  answered("speech.models", [...KEYS.models, "speech"], []),
  answered("licenses.list", [...KEYS.licenses, "list"], {
    loft: "MIT License",
    others: [{ name: "effect", version: "4.2.2", license: "MIT" }],
  }),
  answered("profiles.engines", [...KEYS.models, "engines"], []),
  answered("profiles.list", KEYS.profiles, [
    {
      id: "profile",
      name: "Careful",
      engine: "pi",
      model: "m",
      effort: null,
      compactAt: null,
      maxSteps: null,
      options: {},
    },
  ]),
  answered("agents.list", KEYS.agents, [
    {
      id: "agent",
      name: "Reviewer",
      description: "Reads changes and says what is wrong",
      uses: ["thread", "subagent"],
      settings: { instructions: "Read all of it first.", level: "read", equipment: { "mcp/tracker": "off" } },
    },
  ]),
  answered("settings.get", KEYS.settings, {
    instructions: "Mira writes in Ukrainian. Never deploy on Fridays.",
    engines: { Claude: { engine: "claude" } },
    restrictions: [{ models: "GPT", rule: "never", by: { engine: "claude" } }],
    modelSettings: { GPT: { effort: "high" } },
    limits: [{ models: "Gemini", most: { effort: "low" } }],
  }),
  answered("policies.list", KEYS.policies, []),
  answered("presets.list", KEYS.presets, [
    preset({ isQuiet: true }, { name: "Shipping", holds: [{ _tag: "Zone", zoneId: ZoneId.make(zone.id) }] }),
  ]),
  answered("levels.list", KEYS.levels, []),
  answered("providers.list", KEYS.providers, [
    {
      name: "gateway",
      baseUrl: "https://gateway.example",
      protocol: null,
      credential: null,
      ownsKey: false,
      headers: [],
      offersAll: true,
      variable: null,
      models: [
        {
          id: "opus",
          isTyped: false,
          isOffered: true,
          usual: { name: "Opus", protocol: "anthropic-messages", ...facts },
          from: nobody,
          own: {},
        },
      ],
    },
  ]),
  answered(
    "harnesses.list",
    [...KEYS.providers, "harnesses"],
    [
      {
        name: "account",
        kind: "claude-code",
        environmentId: null,
        folder: "~/account",
        program: null,
        repository: null,
        state: { _tag: "SignedOut", version: "2.1.358" },
        models: [],
        hasPlugin: true,
      },
    ],
  ),
  answered("credentials.list", KEYS.keychain, { stores: ["loft"], credentials: [] }),
  answered("mcp.list", KEYS.mcpServers, [
    {
      name: "tracker",
      title: "tracker",
      at: atAddress("https://tracker.example"),
      signIn: { _tag: "None" },
      zones: onlyIn(ZoneId.make("zone")),
    },
  ]),
  answered("skills.list", KEYS.skills, [
    {
      name: "forms",
      source: { _tag: "Own" },
      current: { digest: "abcdef0123", commit: null, description: "Fills in forms", notes: [] },
      newer: null,
      updatedAt: TIME,
      checkedAt: null,
      problem: null,
    },
  ]),
  answered("threads.list", KEYS.threads, []),
  answered("threads.older", [...KEYS.threads, "older"], []),
  answered("requests.open", KEYS.requests, []),
  answered("threads.waits", KEYS.waits, []),
  answered("projects.outcomes", KEYS.outcomes, []),
  answered(
    "subscriptions.list",
    KEYS.subscriptions,
    ([{ _tag: "Active" }, { _tag: "Ended", at: TIME, reason: "person", detail: null }] as const).map((state) => ({
      id: `subscription ${state._tag}`,
      threadId: "thread",
      server: "tracker",
      event: "merged",
      arguments: {},
      note: "Look at it",
      until: { events: null, at: null },
      by: "person",
      state,
      events: 0,
      lastEventAt: null,
      problem: null,
      createdAt: TIME,
    })),
  ),
  // Two plugins may call something the same.
  kept([PROBLEMS, "problems", "list"], Schema.Array(ProblemLine), [
    {
      id: "5d0c7a1e-2f0b-4c57-9a43-0a4b6f0d1c11",
      zoneId: "zone",
      title: "A sandbox has too little memory",
      links: [],
      state: "open",
      answer: null,
      isByAgent: false,
      workThreadId: null,
      firstAt: TIME,
      lastAt: TIME,
      severity: "blocked",
      tool: "change_environment",
      blocked: [],
      count: 2,
      reports: ["8e1f7c52-93a4-4d0e-8a57-1f6b2c9d3e40", "c4a95d18-6b2f-4e73-9d81-7a3e5f0b2c64"],
    },
  ]),
  kept(["automation", "automations", "list"], Schema.Array(Automation), [
    {
      id: "automation",
      projectId: "project",
      title: "Morning review",
      prompt: "Look at what was merged",
      trigger: { _tag: "Every", minutes: 60 },
      destination: { _tag: "NewProject", environmentIds: [], model: "m", effort: null },
      isOn: true,
      madeBy: null,
      paused: null,
      nextAt: TIME,
      hook: { url: "https://loft.test/hooks/k3ep-this", path: "/hooks/k3ep-this", hasSecret: false },
      lastRun: null,
      looksAt: null,
      problem: null,
      refused: null,
      createdAt: TIME,
    },
  ]),
  answered("machines.list", KEYS.machines, []),
  answered("computers.list", KEYS.computers, []),
  answered("computers.invitation", [...KEYS.computers, "invitation"], { _tag: "None" }),
  answered("computers.waiting", [...KEYS.computers, "waiting"], []),
  answered("machines.templates", KEYS.machineTemplates, [
    {
      id: "template",
      name: "node",
      zones: onlyIn(ZoneId.make("zone")),
      provider: "folders",
      image: "node:26",
      cpus: 2,
      memoryMb: 2048,
      setup: "",
      folders: ["~/work"],
      retention: {},
    },
    {
      id: "stranded",
      name: "stranded",
      zones: onlyIn(ZoneId.make("zone")),
      // The server was removed.
      provider: "microsandbox:gone",
      image: "debian",
      cpus: 2,
      memoryMb: 2048,
      setup: "",
      folders: ["~/work"],
      retention: {},
    },
  ]),
  answered("machines.providers", KEYS.environmentProviders, [
    { id: "folders", name: "Folders", can, gives: [], copies: "always", made: 0, problem: null, since: null },
    // Nothing is made with it, and no template wants it.
    { id: "spare", name: "Spare rooms", can, gives: [], copies: "always", made: 0, problem: null, since: null },
  ]),
  answered("equipment.list", KEYS.equipment, [
    {
      ref: "mcp/tracker",
      kindName: "MCP server",
      about: "Issues of the team",
      zones: onlyIn(ZoneId.make("zone")),
      problem: null,
      usual: null,
      place: { page: "mcp", row: "tracker" },
      canBeMain: false,
      canRename: false,
      isTemporary: false,
    },
  ]),
  answered("notifications.channels", KEYS.channels, [
    {
      id: ChannelId.make("coding"),
      of: PluginId.make("coding"),
      title: "Tide board",
      isReady: true,
      tells: "asks",
      toldAt: null,
    },
    {
      id: ChannelId.make("notes"),
      of: PluginId.make("notes"),
      title: "Pigeons",
      isReady: false,
      tells: null,
      toldAt: null,
    },
  ]),
  answered("turnedOff.list", KEYS.turnedOff, []),
  answered("updates.list", KEYS.updatables, {
    kinds: [{ id: "loft", title: "Loft", mode: "tell" }],
    things: [
      {
        id: updatableId("loft", "loft"),
        kind: "loft",
        name: "Loft",
        at: null,
        version: "0.1.0",
        newer: "0.2.0",
        place: null,
        way: { _tag: "Press" },
        doing: null,
        problem: null,
      },
    ],
  }),
  answered("updates.state", KEYS.updateState, {
    version: "0.1.0",
    restartableServer: "first",
    canUpdate: true,
    newer: "0.2.0",
    isUpdating: false,
    checkedAt: null,
    problem: null,
    build: {
      isApp: false,
      branch: "lights",
      commit: "c0ffee1",
      threadId: ThreadId.make("thread"),
      what: "Lights in the harbour",
      published: "0.1.0",
      isOverSigned: true,
    },
    isDeveloperMode: false,
    canHardRestart: false,
  }),
  answered("storages.list", KEYS.storages, [
    {
      id: "folder",
      name: "Loft's server",
      place: { _tag: "Folder" },
      isAway: false,
      takesNew: true,
      count: 2,
      size: 3_000_000,
      moving: null,
    },
  ]),
  answered("connections.list", KEYS.connections, { services: [], apps: [], connections: [] }),
  answered("secrets.list", KEYS.secrets, {
    secrets: [
      {
        id: "loft/npm",
        kind: "secret",
        name: "loft/npm",
        description: "Publishes packages",
        ref: "loft/npm",
        place: null,
        zones: onlyIn(ZoneId.make("zone")),
        createdAt: TIME,
        expiresAt: null,
        isRenewed: false,
        users: [],
        uses: [],
        troubles: [],
      },
    ],
  }),
  answered("secrets.serverKey", KEYS.serverKey, {
    path: "/data/secrets.key",
    file: "same",
    writtenAt: TIME,
    answersTls: true,
    pin: null,
    seals: [],
  }),
  answered("dreams", ["memory", "dreams", "state"], {
    plan: { every: "night", timeZone: "Europe/Kyiv" },
    nextAt: TIME,
    lastAt: TIME,
    working: 2,
    waiting: 7,
    problem: null,
  }),
  answered(
    "list",
    [...MEMORIES, "list", ""],
    [
      {
        id: "memory",
        version: 1,
        name: "answers-short",
        description: "Short answers",
        type: "user",
        scope: { _tag: "Global" },
        isPinned: true,
        isByAgent: false,
        threadId: null,
        createdAt: TIME,
        changedAt: TIME,
        lastReadAt: null,
        readCount: 0,
      },
      {
        id: "memory of a project",
        version: 1,
        name: "harmonics-first",
        description: "Tides come from harmonics",
        type: "project",
        scope: { _tag: "Project", projectId: "project", zoneId: "zone" },
        isPinned: false,
        isByAgent: true,
        threadId: null,
        createdAt: TIME,
        changedAt: TIME,
        lastReadAt: null,
        readCount: 0,
      },
      {
        id: "memory left behind",
        version: 1,
        name: "left-in-another-zone",
        description: "Said before the project was moved",
        type: "project",
        scope: { _tag: "Project", projectId: "project", zoneId: "own" },
        isPinned: false,
        isByAgent: true,
        threadId: null,
        createdAt: TIME,
        changedAt: TIME,
        lastReadAt: null,
        readCount: 0,
      },
    ],
  ),
  kept(["contacts", "people", "list"], Schema.Array(ContactLine), [
    {
      id: "00000000-0000-4000-8000-000000000001",
      name: "Anna Kovalenko",
      note: "Leads the tide worker",
      isMe: false,
      isBot: false,
      isOnlySeen: false,
      handles: [
        {
          id: "00000000-0000-4000-8000-000000000002",
          who: { service: "github", place: "https://github.com", id: "7", handle: "anna-k", isBot: false },
          serviceName: "GitHub",
          zoneIds: ["zone"],
        },
      ],
    },
  ]),
  answered(
    "history",
    [...MEMORIES, "history"],
    [{ id: "batch", message: "Tidied", steps: [], isByAgent: false, threadId: null, isUndone: false, createdAt: TIME }],
  ),
  answered("days", ["usage", "days", 30, new Intl.DateTimeFormat("en-CA").format(Date.now()), zoneHere()], []),
  answered("limits", ["usage", "limits"], { heard: [], asked: [] }),
  answered("domain", ["portal", "domain"], "pages.example.com"),
  answered(
    "portals",
    ["portal", "portals"],
    [
      {
        id: "portal",
        projectId: "project",
        target: { _tag: "Port", environmentId: "env", port: 5173 },
        name: "Tide tables",
        audience: "link",
        label: "tide-tables-kxwpt",
        url: "https://tide-tables-kxwpt.pages.example.com/.portal/secret",
        until: null,
      },
    ],
  ),
  answered("requests.byHand", KEYS.byHand, [
    {
      id: "approval",
      thing: { _tag: "Tool", tool: "tracker/close" },
      word: "allow",
      place: { _tag: "Project", projectId: "w" },
      endsAt: null,
      saidAt: TIME,
    },
  ]),
  answered("requests.mayAsk", KEYS.mayAsk, [
    {
      id: "00000000-0000-4000-8000-000000000001",
      words: "a deploy to staging of shop",
      whom: { _tag: "Tag", tag: "work" },
      accounts: [{ service: "slack", place: "T0AC", id: "U8" }],
      projectId: "w",
      saidAt: TIME,
      used: 3,
      lastUsed: { at: TIME, threadId: "thread" },
    },
  ]),
  answered("requests.tagged", KEYS.tagged, [
    { tag: "work", name: "Robin", who: { service: "slack", place: "T0AC", id: "U8" } },
  ]),
  kept(KEYS.sessions, Schema.Array(Auth.Session), []),
  kept(KEYS.passkeys, Schema.Array(Auth.Passkey), [
    { id: "passkey", credential: "laptop", name: "Laptop", host: "loft.test", createdAt: TIME, usedAt: null },
  ]),
  kept(KEYS.tokens, Schema.Array(Auth.ApiToken), [
    {
      id: "token",
      name: "backup script",
      limits: null,
      leadsTo: null,
      createdAt: TIME,
      usedAt: null,
      expiresAt: null,
    },
  ]),
  answered("accounts", ["coding", "accounts"], {
    accounts: [
      {
        id: "account",
        name: "mira",
        kind: "github",
        address: "https://git.example",
        credential: "loft/git",
        person: { login: "mira", name: "Mira", avatarUrl: null, isBot: false },
        opens: [],
        problem: null,
      },
    ],
    sites: [{ kind: "github", credential: "loft/git", address: "https://other.example", name: "Other" }],
  }),
  answered("freshness", ["models-dev", "freshness"], {
    isOn: true,
    host: "models.dev",
    services: [],
    taken: "2026-12-25",
    refreshedAt: null,
    problem: null,
  }),
  // Nobody has connected any of these.
  ...[
    ["aperture", "servers"],
    ["bitwarden", "vaults"],
    ["ssh", "hosts"],
    ["kubernetes", "clusters"],
    ["s3", "connections"],
    ["slack", "workspaces"],
    ["slack", "accounts"],
    ["telegram", "bots"],
  ].map((queryKey) => ({ queryKey, data: [] })),
];
