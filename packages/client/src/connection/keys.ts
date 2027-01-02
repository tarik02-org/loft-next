import type { Topic } from "@loft/domain/Change";

// What the answers of the server are kept by. Each kind has a word of its own, and what is asked about something has more
// behind it, as in `[...KEYS.projects, projectId, "offer"]`: whoever reads a kind again reads all that begins so.

/** The server says when they have changed. What it says of is in `READ_WITH`. */
const TOLD = {
  codeNow: ["code-now"],
  zones: ["zones"],
  machines: ["machines"],
  secrets: ["secrets"],
  settings: ["settings"],
  presets: ["presets"],
  policies: ["policies"],
  levels: ["levels"],
  toolWords: ["tool-words"],
  environments: ["environments"],
  environmentStatus: ["environment-status"],
  equipment: ["equipment"],
  fileStates: ["file-states"],
  providers: ["providers"],
  models: ["models"],
  // Told of with models alone: what a thread has used is behind it in the key.
  threadUsage: ["thread-usage"],
  threadCard: ["thread-card"],
  profiles: ["profiles"],
  agents: ["agents"],
  appearance: ["appearance"],
  keychain: ["keychain"],
  givenSecrets: ["given-secrets"],
  connections: ["connections"],
  turnedOff: ["turned-off"],
  mcpServers: ["mcp-servers"],
  skillServers: ["skill-servers"],
  // That a server has others by now is asked for as somebody types.
  serverSkills: ["server-skills"],
  skills: ["skills"],
  skillFiles: ["skill-files"],
  projects: ["projects"],
  folders: ["folders"],
  threads: ["threads"],
  threadContext: ["thread-context"],
  pendingInstructions: ["pending-instructions"],
  waits: ["waits"],
  outcomes: ["outcomes"],
  handover: ["handover"],
  requests: ["requests"],
  byHand: ["byHand"],
  mayAsk: ["may-ask"],
  tagged: ["tagged"],
  allowOffer: ["allow-offer"],
  subscriptions: ["subscriptions"],
  files: ["files"],
  shells: ["shells"],
  runningIn: ["running-in"],
  environmentProviders: ["environment-providers"],
  computers: ["computers"],
  waitingPrograms: ["waiting-programs"],
  visits: ["visits"],
  machineTemplates: ["machine-templates"],
  storages: ["storages"],
  devices: ["devices"],
  channels: ["channels"],
  told: ["told"],
  // Only of the app that an agent has made. Of other versions there is nobody to tell once there is something.
  updateState: ["update-state"],
  updatables: ["updatables"],
} as const;
export type ToldKey = (typeof TOLD)[keyof typeof TOLD];

/** The server says nothing of these. */
const UNTOLD = {
  // Of who is signed in, and of the page itself.
  auth: ["auth"],
  sessions: ["sessions"],
  passkeys: ["passkeys"],
  tokens: ["tokens"],
  pushKey: ["push-key"],
  pushHere: ["push-here"],
  layout: ["layout"],
  // Of this version.
  licenses: ["licenses"],
  // What was said, or is of one state: it never changes.
  content: ["content"],
  turnDiff: ["turn-diff"],
  reference: ["reference"],
  file: ["file"],
  contextPart: ["context-part"],
  contextPiece: ["context-piece"],
  // Of the branch that a thread shows, which its page hears of itself.
  threadVersions: ["thread-versions"],
  threadOutline: ["thread-outline"],
  // Asked anew whenever somebody looks.
  search: ["search"],
  find: ["find"],
  eventSources: ["event-sources"],
  knownFolders: ["known-folders"],
  unreachable: ["unreachable"],
  lookedInFolder: ["looked-in-folder"],
  repositoryRefs: ["repository-refs"],
  skillsThere: ["skills-there"],
  repositoryFolders: ["repository-folders"],
  hostKey: ["host-key"],
  publicKey: ["public-key"],
  pluginData: ["plugin-data"],
  serverKey: ["server-key"],
  fileLinks: ["file-links"],
  providerHealth: ["provider-health"],
  mcpStatus: ["mcp-status"],
  mcpFound: ["mcp-found"],
  projectCommands: ["project-commands"],
  // In environments, where nobody tells of changes: asked again and again while somebody looks.
  folder: ["folder"],
  fileStat: ["file-stat"],
  namedFile: ["named-file"],
  foundFiles: ["found-files"],
  // Of the plugins that run, which are followed by themselves in `plugins.ts`.
  handoverWays: ["handover-ways"],
} as const;

export const KEYS = { ...TOLD, ...UNTOLD };
export type Key = (typeof KEYS)[keyof typeof KEYS];

/** What is read again when the server says that something changed. */
export const READ_WITH: Readonly<Record<Topic, ReadonlyArray<ToldKey>>> = {
  // When an environment goes to sleep is said by the settings of all places.
  zones: [TOLD.zones, TOLD.machines, TOLD.secrets, TOLD.pendingInstructions],
  settings: [TOLD.settings, TOLD.machines, TOLD.secrets, TOLD.updatables, TOLD.pendingInstructions],
  presets: [TOLD.presets, TOLD.machines, TOLD.secrets, TOLD.handover, TOLD.pendingInstructions],
  policies: [TOLD.policies, TOLD.levels, TOLD.toolWords, TOLD.secrets, TOLD.allowOffer, TOLD.mayAsk, TOLD.tagged],
  environments: [TOLD.environments, TOLD.environmentStatus, TOLD.equipment, TOLD.secrets, TOLD.fileStates],
  // What they say of their models is said of those too, and turns wait for them.
  providers: [TOLD.providers, TOLD.models, TOLD.threadUsage, TOLD.secrets, TOLD.updatables, TOLD.waits],
  models: [TOLD.models, TOLD.threadUsage],
  // They say when a conversation is summed up.
  profiles: [TOLD.profiles, TOLD.threadUsage],
  // Threads say the name and the level of theirs, and have what it gives them.
  agents: [TOLD.agents, TOLD.threads, TOLD.equipment, TOLD.threadCard, TOLD.pendingInstructions],
  themes: [TOLD.appearance],
  // An account of a plugin is in the zones of its credential.
  // A server may let in who signed in again.
  credentials: [
    TOLD.serverSkills,
    TOLD.keychain,
    TOLD.givenSecrets,
    TOLD.connections,
    TOLD.equipment,
    TOLD.secrets,
    TOLD.codeNow,
  ],
  credentialUses: [TOLD.secrets],
  connections: [TOLD.connections, TOLD.secrets],
  // Of a provider, its models are for nobody then. An environment says it itself.
  turnedOff: [
    TOLD.turnedOff,
    TOLD.equipment,
    TOLD.models,
    TOLD.threadUsage,
    TOLD.environments,
    TOLD.environmentStatus,
    TOLD.fileStates,
  ],
  mcpServers: [TOLD.mcpServers, TOLD.skillServers, TOLD.serverSkills, TOLD.equipment, TOLD.secrets],
  skills: [TOLD.skills, TOLD.skillFiles, TOLD.equipment, TOLD.secrets],
  // Only folders in its environments are shown.
  projects: [TOLD.projects, TOLD.folders, TOLD.machines, TOLD.secrets, TOLD.pendingInstructions],
  threads: [TOLD.threads, TOLD.threadCard, TOLD.threadContext, TOLD.pendingInstructions, TOLD.handover, TOLD.waits],
  waits: [TOLD.waits],
  requests: [TOLD.requests, TOLD.byHand, TOLD.waits, TOLD.allowOffer, TOLD.mayAsk],
  subscriptions: [TOLD.subscriptions, TOLD.secrets, TOLD.waits],
  // What is in the checkouts of an environment that sleeps is a part of what is known of a project.
  folders: [TOLD.folders, TOLD.outcomes],
  files: [TOLD.files],
  terminals: [TOLD.runningIn],
  shells: [TOLD.shells],
  // Those who make them say how many they made.
  machines: [TOLD.machines, TOLD.outcomes, TOLD.environmentProviders, TOLD.equipment, TOLD.secrets, TOLD.fileStates],
  computers: [TOLD.computers, TOLD.updatables],
  programs: [TOLD.waitingPrograms],
  visits: [TOLD.visits],
  machineTemplates: [TOLD.machineTemplates, TOLD.secrets],
  // One whose disk is full is told of outside of the app.
  environmentProviders: [TOLD.environmentProviders, TOLD.machines, TOLD.told],
  storages: [TOLD.storages, TOLD.secrets],
  notifications: [TOLD.devices, TOLD.channels, TOLD.told],
  updates: [TOLD.updateState, TOLD.updatables],
};
