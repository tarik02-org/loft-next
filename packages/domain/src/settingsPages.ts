import { GLANCE } from "./Glance.ts";
import { settingsParts } from "./SettingsPart.ts";
import type { SettingsPart } from "./SettingsPart.ts";
import type { SettingsTarget } from "./settingsLinks.ts";
import type { SettingsPageName } from "./SettingsPlace.ts";

// What the settings are called, for the app that draws them and for agents that look for one. What plugins add is theirs.

/** What can be said in general, of a zone and of a project. */
export const PLACE = settingsParts({
  instructions: {
    title: "Instructions",
    description: "What agents should know in every thread.",
    words: "system prompt custom AGENTS.md about you",
  },
  models: { title: "Models" },
  newThreads: {
    title: "New threads",
    description: "What they start with. You can change it in any thread.",
    words: "default model effort speed thinking profile",
  },
  subagents: {
    title: "Subagents",
    description: "What they use unless the agent chooses.",
    words: "default model",
  },
  images: {
    title: "What makes images",
    description: "Agents ask this model, whichever model they use themselves.",
    words: "image picture generate draw art generation photo",
  },
  speechModel: {
    title: "What writes down speech",
    description: "For the microphone in the message field.",
    words: "dictation dictate voice microphone transcribe transcription speech to text talk whisper",
  },
  speechInstructions: {
    title: "Dictation instructions",
    description: "Names that come up, and how your words should be written.",
    words: "voice speech prompt cleaning cleanup names vocabulary dictionary spelling keywords hints style",
  },
  handover: {
    title: "Handoff",
    description: "What a harness gets when it takes over a thread.",
    words: "handing over handover switch model engine record return summary brief automatic context",
  },
  level: {
    title: "Permission level",
    description: "What agents may do without asking.",
    words: "permissions access approve ask sandbox read only full autonomy",
  },
  threads: { title: "Threads" },
  settle: {
    title: "Settle automatically",
    description: "After this many days without activity. 0 means never.",
    words: "archive close done old inactive",
  },
  settleWhenDone: {
    title: "Settle when the work is done",
    description: "When all its pull requests are merged or closed, and nothing else happens there.",
    words: "archive close done finished automatically at once minute hour day custom never pr mr merge request outcome",
  },
  minuteWakes: {
    title: "Wake-ups per minute",
    description: "The most that events and other threads can cause.",
    words: "woken limit rate subscriptions agents messages throttle burst",
  },
  hourWakes: {
    title: "Wake-ups per hour",
    words: "woken limit rate subscriptions agents messages throttle",
  },
  startedAtOnce: {
    title: "Started work at once",
    description: "How many threads that one agent started can work together. Others wait for their turn.",
    words: "limit most parallel concurrent queue agents start projects threads running",
  },
  quiet: {
    title: "Muted",
    description: "No notifications from these threads.",
    words: "notifications quiet mute silence push",
  },
  templates: {
    title: "Sandboxes",
    description: "When they sleep, and when they are deleted. A template can have its own times.",
    words: "environments from templates retention sleep limits",
  },
  coolAfterMinutes: {
    title: "Go to sleep",
    description: "After this many minutes with nothing running. 0 means never.",
    words: "idle suspend timeout environment",
  },
  archiveAfterDays: {
    title: "Archive",
    description: "After this many days asleep. Only the folders named in the template are kept. 0 means never.",
    words: "retention environment",
  },
  deleteAfterDays: {
    title: "Delete",
    description: "After this many days in the archive, unless you keep the sandbox for good. 0 means never.",
    words: "retention remove environment",
  },
  longestRunHours: {
    title: "Longest command",
    description: "How many hours a running command can keep a sandbox awake.",
    words: "timeout environment",
  },
  atOnce: {
    title: "Sandboxes awake at once",
    description: "How many sandboxes from here can be awake together. The limits of their server hold as well.",
    words: "limit most parallel environments share",
  },
  providers: { title: "Providers", description: "Threads can use models from these.", words: "allow turn off models" },
  equipment: {
    title: "Equipment",
    description: "What agents can use here, and whether they have it from the start.",
    words: "tools mcp servers skills environments accounts on demand ask off level default",
  },
});

export const COMMITS = settingsParts({
  commits: { title: "Agents' commits", words: "git signed signature verified key" },
  name: { title: "Name", words: "author user.name git" },
  email: { title: "Email", words: "author address email user.email git" },
});

export const NOTIFICATIONS = settingsParts({
  devices: { title: "Devices", words: "push browser phone desktop turn on allow" },
  channels: { title: "Channel setup", words: "other ways telegram slack ntfy plugin chat" },
  delivery: { title: "Channels" },
  active: {
    title: "Active channels",
    description: "Only channels turned on in Everywhere can send notifications.",
    words: "telegram slack ntfy chat",
  },
  when: { title: "When" },
  asks: {
    title: "An agent needs you",
    description: "To answer a question, approve something or give a credential.",
    words: "asks request permission",
  },
  failed: { title: "A turn failed", words: "error broke" },
  done: { title: "A turn you started is done", words: "finished ready complete" },
  shown: { title: "What they show" },
  names: {
    title: "Thread title",
    description: "If off, notifications only say that Loft needs you.",
    words: "privacy private lock screen names",
  },
});

export const BACKUPS = settingsParts({
  failover: {
    title: "Automatic failover",
    description:
      "If a model can't answer, threads wait for a short limit. Otherwise they try the rest of their profile, then these backups in order.",
    words: "backup fallback outage rate limit quota wait reset",
  },
  backupProfiles: { title: "Backup profiles", words: "fallback order" },
  allowHarnessSwitch: {
    title: "Allow a different harness",
    description: "Hand off the thread if a backup needs another harness.",
  },
  waitMinutes: {
    title: "Wait for a limit, up to minutes",
    description: "If it takes longer, a backup takes over. 0 means never wait if there's a backup.",
  },
  switchAfterWait: {
    title: "Switch after waiting",
    description: "Use a backup if the model still can't answer. Otherwise the thread waits again.",
  },
  maxFailoversPerTurn: { title: "Maximum switches per turn", description: "0 means never." },
  delaySeconds: {
    title: "Delay before switching, seconds",
    description: "Time to choose something else once a backup is to take over. 0 means switch immediately.",
  },
});

export const HARNESSES = settingsParts({
  agents: {
    title: "Harnesses",
    description: "Which harness runs which models, and how. You can choose another one in any thread.",
    words:
      "agents default engine family claude gpt gemini run on reasoning effort thinking context window size options",
  },
  restrictions: {
    title: "Restrictions",
    description:
      "What can't be used with certain models. Zones and projects can add restrictions, but can't loosen these.",
    words: "agents engine provider only never forbid models allow most limit reasoning effort context window",
  },
});

export const TASKS = settingsParts({
  tasks: {
    title: "Models by task",
    description: "Which model does the small things beside your threads.",
    words: "small cheap title summary approval suggestion memory",
  },
  small: {
    title: "Default",
    description: "For every task that has no model of its own.",
    words: "small model cheap",
  },
});

export const HEALTH = settingsParts({
  providerHealth: {
    title: "Provider health",
    words: "cooldown rate limit failure outage retry reset sign in",
  },
});

export const APPEARANCE = settingsParts({
  mode: { title: "Mode", words: "dark light night day system" },
  theme: { title: "Theme", words: "colors skin style" },
  commands: { title: "Colored command output", words: "terminal ansi bash thread" },
  motion: { title: "Motion", words: "animation reduce smooth transitions" },
  closeButtons: {
    title: "Close buttons",
    words: "left right side x tabs dialogs windows mac in place of the tab's icon",
  },
  rows: {
    title: "Rows & cards",
    description: "Drag a field to move it, or press it for options.",
    words:
      "desktop sidebar mobile home phone project thread layout compact balanced rich card status title truncate wrap time outcome pull request environment threads subagents model zone spacer hidden keep empty lines",
  },
  values: { title: "Colors, fonts and sizes", words: "customize change theme" },
  accent: { title: "Accent", words: "color primary highlight" },
  font: { title: "Font", words: "typeface letters family" },
  size: { title: "Size", words: "zoom scale font size bigger smaller" },
  density: { title: "Density", words: "spacing compact roomy distances rows" },
  text: { title: "Text", words: "font size monospace mono line height weight code font messages" },
  space: { title: "Widths and corners", words: "radius rounded column width sidebar" },
  colors: {
    title: "Colors",
    words: "background contrast lines borders cards sidebar text links good warning danger info success error hue tint",
  },
  code: { title: "Code", words: "syntax highlight diff" },
  terminal: { title: "Terminal", words: "ansi console palette colors" },
  glance: { title: GLANCE, words: "thread details card blocks order hide show arrange move" },
  themes: { title: "Themes", words: "import export json duplicate rename share" },
});

export const VIEW = settingsParts({
  view: {
    title: "View",
    description: "What of an agent's work threads show. What isn't in sight is one press away.",
    words: "tool calls steps work fold expand thoughts reasoning calm normal full",
  },
  said: { title: "Answers and questions" },
  answers: { title: "Answers", words: "streaming live word by word paragraph chunks whole at once writing fade" },
  questions: { title: "Questions", words: "ask agent tabs list layout one at a time all at once" },
  answeredQuestions: { title: "Answered questions", words: "ask agent answers message quote row line fold" },
});

export const PANELS = settingsParts({
  offered: {
    title: "Open automatically",
    description: "Show what an agent opens or uses without a click.",
    words: "proactive automatic agent pop up quiet",
  },
  kinds: { title: "Each panel", words: "where opens in main side bottom maximized full tabs" },
});

export const SHORTCUTS = settingsParts({
  reset: { title: "Reset all shortcuts", description: "Sets all shortcuts back to their defaults.", words: "default" },
});

export const PERMISSIONS = settingsParts({
  level: {
    title: "Levels",
    description: "Each thread has one.",
    words: "permissions access how far default autonomy usual",
  },
  policies: {
    title: "Policies",
    description: "Apply to every thread in a project, a zone or everywhere.",
    words: "rules allow deny never ask basics",
  },
  byHand: {
    title: "Your answers",
    description: "What you chose when an agent asked.",
    words: "allowed by hand revoke approvals always here allowed take back",
  },
  mayAsk: {
    title: "Others may ask for",
    description: "Agents do this without asking you. Add it here for a tag, and in Contacts for one person.",
    words: "tags groups people bots colleagues contacts deploy leave revoke chat slack telegram",
  },
  given: {
    title: "Credentials given to threads",
    description: "Agents in these threads use them without asking.",
    words: "secrets revoke passwords take back",
  },
  approver: {
    title: "Approver",
    description: "Approves what your own messages ask for.",
    words: "before you are asked automatic approval small model decides automatic allow nobody",
  },
  approverInstructions: {
    title: "Approver instructions",
    description: "What it may approve, and when it has to ask you.",
    words: "prompt custom rules own words automatic approval allow merge always ask",
  },
  unanswered: {
    title: "When you don't answer",
    description:
      "After 2 to 10 minutes, depending on the risk, agents continue with something else. Nothing is allowed by that, and you can still answer.",
    words: "requests approvals timeout wait time block unanswered continue go on allow decline",
  },
});

export const PLUGINS = settingsParts({
  installed: {
    title: "Plugins",
    description: "Turning a plugin off here stops it in all zones and projects.",
  },
  plugins: {
    title: "For agents",
    description: "Tools and instructions agents can use here. This doesn't turn the plugin itself on or off.",
    words: "extensions context",
  },
  publishers: {
    title: "Publishers",
    description: "You trust plugins signed with their keys.",
    words: "signed signature key trust plugin",
  },
});

export const FILES = settingsParts({
  files: { title: "Files", words: "attachments uploads images archives" },
  copyUpToMb: {
    title: "Copy up to, MB",
    description: "Files that agents show, up to this size. Larger ones stay in their environment, except images.",
    words: "link threshold size limit large",
  },
  keepDays: {
    title: "Delete files",
    description: "After this many days, except in pinned projects. 0 means never.",
    words: "retention old age remove clean up attachments",
  },
  cleanThreadsAfterDays: {
    title: "Clean up old threads",
    description: "Deletes the output of tools in settled projects. Messages stay.",
    words: "retention delete remove space database sessions commands terminals",
  },
  storages: {
    title: "Storages",
    description: "Where files from threads and archives of sandboxes are kept.",
    words: "bucket storage backup cloud folder server where move migrate size usage disk space taken",
  },
});

export const SECURITY = settingsParts({
  password: { title: "Password", description: "What you sign in with.", words: "change password login" },
  passkeys: {
    title: "Passkeys",
    description: "Sign in with your fingerprint, face or a security key instead of the password.",
    words: "webauthn touch id yubikey biometric",
  },
  sessions: {
    title: "Signed in",
    description: "Browsers signed in to Loft. Each stays signed in for 30 days.",
    words: "sessions devices sign out log out",
  },
  https: {
    title: "HTTPS",
    description: "Loft has no certificate here, so it uses its own key.",
    words: "tls certificate pin encryption",
  },
  tokens: {
    title: "API tokens",
    description: "For scripts and apps. You choose what each one can reach.",
    words: "bearer authorization key script access limits outside",
  },
});

export const UPDATES = settingsParts({
  updates: { title: "Updates", words: "newer version check update now install all plugins loft link sandbox server" },
  loft: { title: "Loft" },
  restart: { title: "Server", words: "restart server soft hard" },
  build: { title: "Agent's build", words: "own custom build go back published version thread" },
  age: {
    title: "Wait before automatic updates",
    words: "minimum release age delay days exceptions pin manual immediate soak",
  },
  mode: { title: "When there is a newer version", words: "automatic self update tell off" },
  from: { title: "Channel", words: "stable nightly edge github address private repository credential token channel" },
  developer: { title: "Developer mode", words: "unsigned signed agents build run_build add_plugin plugins own" },
});

export const DESKTOP = settingsParts({
  local: { title: "This computer", words: "local server service start stop restart uninstall remove log" },
  servers: { title: "Saved servers", words: "profiles switch server launch picker startup add open" },
});

export const DIAGNOSTICS = settingsParts({
  version: { title: "Version", words: "loft release update runs since uptime" },
  notices: {
    title: "Warnings and errors",
    description: "Recent problems in Loft's server and the app.",
    words: "log problems failures debug",
  },
  telemetry: {
    title: "OpenTelemetry export",
    description: "Where logs, traces and metrics are sent. Set by the server's OTEL_* variables.",
    words: "otlp monitoring observability",
  },
  logs: { title: "Logs", description: "What the server and the app are doing." },
  traces: { title: "Traces", description: "The steps of each request or run, and how long they took." },
  metrics: { title: "Metrics", description: "Counts and durations, such as tokens and model calls." },
});

export const LICENSES = settingsParts({
  loft: { title: "Loft", words: "license mit open source copyright" },
  desktop: { title: "Desktop app", words: "license electron chromium notices" },
  others: { title: "Third-party software", words: "licenses notices open source copyright third party packages" },
});

/** Of a project alone. */
export const PROJECT = settingsParts({
  project: { title: "Project" },
  name: { title: "Name" },
  inside: { title: "Inside" },
  zone: {
    title: "Zone",
    description: "Its threads, and those of projects inside, can only reach what is in this zone.",
  },
  work: { title: "Where it works" },
  environments: { title: "Environments", description: "Available in this project's threads." },
  folders: { title: "Folders", description: "Commands start in the default folder." },
  template: {
    title: "Template",
    description: "Agents create sandboxes from this template unless they choose another.",
  },
  repositories: { title: "Repositories", description: "Agents are told that this project works on them." },
  credentials: {
    title: "Credentials",
    description: "Its threads, and those of projects inside, can ask for these. No other project sees its own.",
    words: "secrets tokens passwords logins keys keychain",
  },
});

export interface PageLook {
  readonly title: string;
  readonly words?: string;
  /** Whether zones have settings of their own there. */
  readonly isByPlace?: true;
}

/** The pages of the settings, by what links call them. */
export const PAGES = {
  general: { name: "general", title: "General", isByPlace: true, words: "defaults everywhere preferences" },
  notifications: {
    name: "notifications",
    title: "Notifications",
    isByPlace: true,
    words: "push alerts sound mute quiet",
  },
  models: { name: "models", title: "Models" },
  apis: {
    name: "apis",
    title: "Providers",
    words: "models api key gateway vendor llm price window anthropic openai google",
  },
  agents: {
    name: "agents",
    title: "Agents",
    words: "agent subagent role persona instructions reviewer delegate custom",
  },
  harnesses: {
    name: "harnesses",
    title: "Harnesses",
    isByPlace: true,
    words: "agents harness engine default restrictions which model runs",
  },
  tasks: { name: "tasks", title: TASKS.tasks.title, isByPlace: true },
  profiles: {
    name: "profiles",
    title: "Profiles",
    words:
      "model harness engine effort thinking speed fast ultrafast compact context steps options preset targets load balance failover fallback",
  },
  skills: { name: "skills", title: "Skills", words: "instructions SKILL.md import repository upload write version" },
  zones: { name: "zones", title: "Zones", words: "boundary separate isolation access" },
  presets: { name: "presets", title: "Presets", words: "shared settings defaults enforced priority zones projects" },
  permissions: { name: "permissions", title: "Permissions", isByPlace: true, words: "access allowed allow ask" },
  keychain: {
    name: "keychain",
    title: "Keychain",
    words: "secrets credentials tokens passwords logins ssh keys oauth sign-in api key vault",
  },
  appearance: {
    name: "appearance",
    title: "Appearance",
    isByPlace: true,
    words: "theme colors dark mode font look design style customize",
  },
  view: { name: "view", title: "Thread view", isByPlace: true, words: "conversation messages timeline chat" },
  panels: { name: "panels", title: "Panels", isByPlace: true, words: "tabs layout workspace dock maximize" },
  shortcuts: { name: "shortcuts", title: "Shortcuts", words: "keys keyboard hotkeys keybindings commands" },
  plugins: {
    name: "plugins",
    title: "Plugins",
    isByPlace: true,
    words: "extensions add-ons turn on off update github",
  },
  files: { name: "files", title: "Storage", words: "attachments files server" },
  security: { name: "security", title: "Sign-in", words: "security sign in login account authentication server" },
  updates: { name: "updates", title: "Updates", words: "loft upgrade new version release" },
  desktop: {
    name: "desktop",
    title: "Desktop app",
    words: "desktop local this computer server switch uninstall remove startup picker",
  },
  diagnostics: {
    name: "diagnostics",
    title: "Diagnostics",
    words: "logs errors telemetry version health status server",
  },
  licenses: { name: "licenses", title: "Licenses", words: "license notices open source copyright third party" },
} as const satisfies { readonly [Name in SettingsPageName]?: PageLook & { readonly name: Name } };
export type KnownPageName = keyof typeof PAGES;

/** What stands on each of them. */
export const PARTS_ON: Readonly<Record<KnownPageName, ReadonlyArray<SettingsPart>>> = {
  general: [
    ...Object.values(PLACE).filter((part) => part !== PLACE.level && part !== PLACE.atOnce),
    ...Object.values(COMMITS),
  ],
  notifications: Object.values(NOTIFICATIONS),
  models: [],
  apis: Object.values(HEALTH),
  agents: [],
  harnesses: [...Object.values(BACKUPS), ...Object.values(HARNESSES)],
  tasks: Object.values(TASKS),
  profiles: [],
  skills: [],
  zones: [],
  presets: [],
  permissions: Object.values(PERMISSIONS),
  keychain: [],
  appearance: Object.values(APPEARANCE),
  view: Object.values(VIEW),
  panels: Object.values(PANELS),
  shortcuts: Object.values(SHORTCUTS),
  plugins: Object.values(PLUGINS),
  files: Object.values(FILES),
  security: Object.values(SECURITY),
  updates: Object.values(UPDATES),
  desktop: Object.values(DESKTOP),
  diagnostics: Object.values(DIAGNOSTICS),
  licenses: Object.values(LICENSES),
};

/** Parts that only projects have. */
export const OF_PROJECTS: ReadonlyArray<SettingsPart> = [
  PROJECT.name,
  PROJECT.zone,
  PROJECT.environments,
  PROJECT.folders,
  PROJECT.template,
  PROJECT.repositories,
  PROJECT.credentials,
];

const isKnownPage = (name: string): name is KnownPageName => Object.hasOwn(PAGES, name);

/** The setting that a link leads to, or its page; nothing for what plugins have, and for a thing that somebody has. */
export const partLinked = ({ page, row }: SettingsTarget): SettingsPart | undefined =>
  isKnownPage(page) && row !== undefined ? [...PARTS_ON[page], ...OF_PROJECTS].find(({ id }) => id === row) : undefined;
export const pageLinked = ({ page }: SettingsTarget): PageLook | undefined =>
  isKnownPage(page) ? PAGES[page] : undefined;

/** What a link to the settings is called. */
export const settingsTitle = (target: SettingsTarget): string | undefined =>
  partLinked(target)?.title ?? (target.row === undefined ? pageLinked(target)?.title : undefined);
