import { GLANCE } from "@loft/domain/Glance";
import type { Command } from "@loft/plugin/client/Command";

type Listed = Omit<Command, "id">;

export const THREADS = "Threads";
export const MESSAGES = "This thread";
const PROJECTS = "Projects";
export const TABS = "Tabs";
const APP = "App";

/**
 * All that the app does with keys, in the order it is listed. Components say what each does with `useCommands`, and
 * plugins add theirs. Browsers keep some keys to themselves, and give them only to an app in its own window: then there
 * is a second one, and that is the one shown.
 */
const OWN = {
  "thread.new": { title: "New thread", group: THREADS, keys: ["Mod+Alt+N", "Mod+Shift+N"] },
  "thread.newInProject": { title: "New thread in this project", group: THREADS, keys: ["Mod+Shift+O", "Mod+N"] },
  "thread.beside": { title: "New thread beside this one", group: THREADS, keys: [] },
  "thread.fork": { title: "Fork the thread", group: THREADS, keys: [], slash: { word: "fork", takes: "message" } },
  "thread.close": { title: "Settle or reopen the thread", inMenu: "Settle the thread", group: THREADS, keys: [] },
  "thread.openClosed": { title: "Open a settled thread…", group: THREADS, keys: [] },
  "thread.previous": {
    title: "Previous thread",
    group: THREADS,
    keys: ["Mod+Alt+ArrowUp"],
    repeats: true,
  },
  "thread.next": {
    title: "Next thread",
    group: THREADS,
    keys: ["Mod+Alt+ArrowDown"],
    repeats: true,
  },
  "thread.settle": {
    title: "Settle or reopen the project",
    inMenu: "Settle the project",
    group: THREADS,
    keys: ["Mod+Shift+S"],
  },
  "thread.snooze": { title: "Snooze…", group: THREADS, keys: [] },
  "thread.pin": { title: "Pin or unpin", inMenu: "Pin", group: THREADS, keys: [] },
  "thread.origin": { title: "Go to the thread this one came from", group: THREADS, keys: [] },
  // Terminals copy with it.
  "thread.copyLink": {
    title: "Copy a link to the thread",
    group: THREADS,
    keys: ["Mod+Shift+C"],
    where: "elsewhere",
  },
  "projects.open": { title: "All projects", group: PROJECTS, keys: [] },
  "zone.next": { title: "Go to the next zone", group: PROJECTS, keys: ["Mod+Alt+Z"], repeats: true },
  "project.new": { title: "New project…", group: PROJECTS, keys: [] },
  "project.newInside": { title: "New project inside…", group: PROJECTS, keys: [] },
  "project.open": { title: "Project settings", group: PROJECTS, keys: [] },
  "project.rename": { title: "Rename…", group: PROJECTS, keys: [] },
  "project.move": { title: "Move into a project…", group: PROJECTS, keys: [] },
  "composer.focus": { title: "Go to the message field", group: MESSAGES, keys: ["Mod+I"] },
  "message.dictate": {
    title: "Dictate, or have it written down",
    group: MESSAGES,
    words: "voice microphone speak speech record transcribe",
    keys: ["Mod+Shift+L"],
    where: "elsewhere",
  },
  // Only in the message field.
  "message.stash": {
    title: "Move the message to the stash, or take one out",
    group: MESSAGES,
    keys: ["Mod+S"],
    where: "elsewhere",
  },
  // In the message field only while that is empty.
  "message.edit": { title: "Edit your last message", group: MESSAGES, keys: ["Alt+ArrowUp"] },
  // Where a US keyboard has the quotation mark. The list of commands would take the selection away.
  "message.cite": {
    title: "Cite the selection",
    group: MESSAGES,
    keys: ["Mod+Shift+[Quote]"],
    isListed: false,
  },
  "equipment.open": {
    title: "Add or remove equipment…",
    group: MESSAGES,
    keys: [],
    slash: { word: "add", also: "bring", takes: "name", isChoice: true },
  },
  "model.choose": {
    title: "Choose the model",
    group: MESSAGES,
    keys: ["Mod+Shift+M"],
    slash: { word: "model", takes: "name", isChoice: true },
  },
  "agent.choose": {
    title: "Choose the agent",
    group: MESSAGES,
    keys: [],
    slash: { word: "agent", takes: "name", isChoice: true },
  },
  "level.choose": {
    title: "Choose the permission level",
    group: MESSAGES,
    keys: [],
    slash: { word: "level", takes: "name", isChoice: true },
  },
  "thread.handOver": {
    title: "Hand the thread off to another harness",
    group: MESSAGES,
    keys: [],
    slash: { word: "handoff", also: "handover", takes: "to which harness", isChoice: true },
  },
  // Where nobody offers it, such as in terminals, it is the browser's.
  "thread.find": { title: "Find in what is open", group: MESSAGES, keys: ["Mod+F"], where: "elsewhere" },
  "thread.findNext": {
    title: "Next match",
    group: MESSAGES,
    keys: ["Mod+G"],
    where: "elsewhere",
    repeats: true,
  },
  "thread.findPrevious": {
    title: "Previous match",
    group: MESSAGES,
    keys: ["Mod+Shift+G"],
    where: "elsewhere",
    repeats: true,
  },
  "glance.toggle": {
    title: `Show or hide ${GLANCE}`,
    inMenu: GLANCE,
    group: MESSAGES,
    keys: ["Mod+Shift+B"],
    where: "elsewhere",
  },
  "glance.arrange": { title: `Arrange ${GLANCE}…`, group: MESSAGES, keys: [] },
  "thread.view": {
    title: "Choose what threads show…",
    group: MESSAGES,
    words: "view look calm full hide fold steps tool calls thinking price files",
    keys: [],
  },
  "thread.compact": {
    title: "Compact the thread now",
    group: MESSAGES,
    words: "sum up summary shorten context",
    keys: [],
    slash: { word: "compact", also: "sum-up", takes: "what to keep" },
  },
  "thread.context": { title: "See what is in the context", group: MESSAGES, keys: [], slash: { word: "context" } },
  "agent.stop": { title: "Stop the agent", group: MESSAGES, keys: [] },
  "agent.goOn": { title: "Let the agent continue", group: MESSAGES, keys: [] },
  "request.allow": { title: "Allow the agent's request", group: MESSAGES, keys: ["Mod+Shift+Y"] },
  "request.decline": { title: "Decline the agent's request…", group: MESSAGES, keys: ["Mod+Shift+X"] },
  "terminal.toggle": { title: "Show or hide the terminal", inMenu: "Terminal", group: TABS, keys: ["Mod+J"] },
  "terminal.new": { title: "New terminal", group: TABS, keys: [] },
  "terminal.split": { title: "Split the terminal to the right", group: TABS, keys: ["Mod+D"], where: "terminal" },
  "terminal.splitDown": { title: "Split the terminal down", group: TABS, keys: ["Mod+Shift+D"], where: "terminal" },
  "files.open": { title: "Open a file…", group: TABS, keys: ["Mod+P"] },
  "file.save": { title: "Save the file", group: TABS, keys: ["Mod+S"], where: "file" },
  "files.toggle": { title: "Show or hide the files", inMenu: "Files", group: TABS, keys: ["Mod+Shift+E"] },
  "side.toggle": { title: "Show or hide the side panel", inMenu: "Side panel", group: TABS, keys: ["Mod+Alt+B"] },
  "tab.new": { title: "Open something in a tab…", group: TABS, keys: ["Mod+T", "Mod+Alt+T"] },
  "tab.close": { title: "Close the tab", group: TABS, keys: ["Mod+W", "Mod+Alt+W"] },
  "tab.closeOthers": { title: "Close the other tabs", group: TABS, keys: [] },
  "tab.closeRight": { title: "Close the tabs to the right", group: TABS, keys: [] },
  "tab.closeLeft": { title: "Close the tabs to the left", group: TABS, keys: [] },
  "tab.closeAll": { title: "Close all tabs", group: TABS, keys: [] },
  "tab.maximize": {
    title: "Maximize or restore the tab",
    inMenu: "Maximize the tab",
    group: TABS,
    keys: ["Mod+Alt+E"],
  },
  "tab.copyLink": { title: "Copy a link to what the tab shows", group: TABS, keys: [] },
  "tab.keep": { title: "Keep the tab open", group: TABS, keys: [] },
  "tabs.tidy": { title: "Tidy up the panels", group: TABS, keys: [] },
  "tab.split": { title: "Move the tab to the right", group: TABS, keys: ["Mod+\\"] },
  "tab.previous": {
    title: "Previous tab",
    group: TABS,
    keys: ["Mod+Shift+[BracketLeft]", "Control+PageUp", "Control+Shift+Tab", "Mod+Alt+[BracketLeft]"],
    repeats: true,
    isOfWindow: true,
  },
  "tab.next": {
    title: "Next tab",
    group: TABS,
    keys: ["Mod+Shift+[BracketRight]", "Control+PageDown", "Control+Tab", "Mod+Alt+[BracketRight]"],
    repeats: true,
    isOfWindow: true,
  },
  "tab.reopen": {
    title: "Reopen the closed tab",
    group: TABS,
    keys: ["Mod+Shift+T", "Mod+Alt+Shift+T"],
    isOfWindow: true,
  },
  "panel.next": { title: "Go to the next part of the screen", group: TABS, keys: ["F6", "Mod+F6"] },
  "panel.previous": {
    title: "Go to the previous part of the screen",
    group: TABS,
    keys: ["Shift+F6", "Mod+Shift+F6"],
  },
  "tab.menu": { title: "Menu of the tab that has the focus", group: TABS, keys: ["Shift+F10"], isListed: false },
  "search.open": { title: "Search", group: APP, keys: ["Mod+K"] },
  // Firefox opens a private window with the first.
  "commands.open": { title: "List of commands", group: APP, keys: ["Mod+Shift+P", "F1"], isListed: false },
  "keys.show": { title: "Keyboard shortcuts", group: APP, keys: ["Mod+/", "?"] },
  "page.back": { title: "Back", group: APP, keys: ["Mod+[BracketLeft]", "Alt+ArrowLeft"], repeats: true },
  "page.forward": { title: "Forward", group: APP, keys: ["Mod+[BracketRight]", "Alt+ArrowRight"], repeats: true },
  // On a page that is a long list, such as Pull requests or Sandboxes.
  "list.search": { title: "Search the list", group: APP, keys: ["/"], where: "elsewhere", isListed: false },
  // Where Windows and Linux have the menu of a program.
  "menu.open": { title: "Open the menu", group: APP, keys: ["F10"] },
  "sidebar.toggle": { title: "Show or hide the sidebar", inMenu: "Sidebar", group: APP, keys: ["Mod+B"] },
  "appearance.reset": {
    title: "Reset the appearance",
    group: APP,
    keys: [],
    words: "theme colors default unreadable back usual",
  },
  "server.other": { title: "Open another server…", group: APP, keys: [] },
  "settings.open": { title: "Settings", inMenu: "Settings…", group: APP, keys: ["Mod+,"] },
  "updates.open": { title: "Updates…", group: APP, words: "newer version what's new", keys: [] },
  "diagnostics.open": { title: "Diagnostics", group: APP, words: "log problem help", keys: [] },
  "tour.look": { title: "Show me around", group: APP, words: "help tour guide where learn", keys: [] },
  "docs.open": { title: "Documentation", group: APP, words: "help guide manual", keys: [] },
  "settings.search": { title: "Search settings", group: APP, keys: ["/", "Mod+F"], where: "settings" },
} as const satisfies Readonly<Record<string, Listed>>;

/** As in browsers, the ninth key is for the last one. */
const TAB_PLACES = [
  { place: 1, keys: ["Mod+1"] },
  { place: 2, keys: ["Mod+2"] },
  { place: 3, keys: ["Mod+3"] },
  { place: 4, keys: ["Mod+4"] },
  { place: 5, keys: ["Mod+5"] },
  { place: 6, keys: ["Mod+6"] },
  { place: 7, keys: ["Mod+7"] },
  { place: 8, keys: ["Mod+8"] },
] as const;

/** The first nine threads of the sidebar. */
const JUMPS = [
  { place: 1, keys: ["Mod+Alt+1"] },
  { place: 2, keys: ["Mod+Alt+2"] },
  { place: 3, keys: ["Mod+Alt+3"] },
  { place: 4, keys: ["Mod+Alt+4"] },
  { place: 5, keys: ["Mod+Alt+5"] },
  { place: 6, keys: ["Mod+Alt+6"] },
  { place: 7, keys: ["Mod+Alt+7"] },
  { place: 8, keys: ["Mod+Alt+8"] },
  { place: 9, keys: ["Mod+Alt+9"] },
] as const;

export type CommandId =
  | keyof typeof OWN
  | `thread.go${(typeof JUMPS)[number]["place"]}`
  | `tab.go${(typeof TAB_PLACES)[number]["place"]}`
  | "tab.last";

/** How those stand that a message can begin with, before those of plugins: what one is likely to want first. */
export const IN_MESSAGES: ReadonlyArray<string> = [
  "model.choose",
  "agent.choose",
  "level.choose",
  "thread.compact",
  "thread.fork",
  "equipment.open",
  "thread.context",
  "thread.handOver",
] satisfies ReadonlyArray<CommandId>;

const jumps = JUMPS.map(({ place, keys }): Command => ({
  id: `thread.go${place}`,
  title: `Thread ${place} of the sidebar`,
  group: THREADS,
  keys,
  // The search finds threads by their names.
  isListed: false,
}));

const toTab = (id: CommandId, title: string, keys: Command["keys"]): Command => ({
  id,
  title,
  group: TABS,
  keys,
  // The strip is in sight, where one is pressed.
  isListed: false,
  isOfWindow: true,
});
const toTabs = [
  ...TAB_PLACES.map(({ place, keys }) => toTab(`tab.go${place}`, `Tab ${place}`, keys)),
  toTab("tab.last", "Last tab", ["Mod+9"]),
];

export const APP_COMMANDS: ReadonlyArray<Command> = [
  ...Object.entries<Listed>(OWN).map(([id, command]): Command => Object.assign({ id }, command)),
  ...jumps,
  ...toTabs,
];
