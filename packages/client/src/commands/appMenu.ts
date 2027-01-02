import { APP_MENUS, SHELL_DOINGS } from "@loft/domain/Shell";
import type { AppMenu, AppMenuEntry, AppMenuPart, ShellOwn } from "@loft/domain/Shell";
import type { Command, Standing } from "@loft/plugin/client/Command";
import type { HotkeyChord } from "@tanstack/react-hotkeys";

import { MESSAGES, TABS, THREADS } from "#/commands/catalog.ts";
import type { CommandId } from "#/commands/catalog.ts";

// The one description of the menu of the app. The desktop shell has the system draw it, and the web app draws it in the
// menu of the sidebar. What is rare stays in the list of commands.

/** Who draws it. In a browser there is no shell that could do its part. */
export type MenuPlace = "mac" | "system" | "shell" | "browser";

interface OwnEntry {
  readonly label: string;
  readonly key?: HotkeyChord;
  readonly keyOnMac?: HotkeyChord;
}

/** What the shell does itself. */
export const OWN_ENTRIES: Readonly<Record<ShellOwn, OwnEntry>> = {
  about: { label: "About Loft" },
  quit: { label: "Quit Loft" },
  servers: { label: "Servers" },
  services: { label: "Services" },
  hide: { label: "Hide Loft" },
  hideOthers: { label: "Hide Others" },
  showAll: { label: "Show All" },
  newWindow: { label: "New window", key: "Mod+Alt+Shift+N" },
  // Without Shift it closes a tab, and must not take the window along after the last one.
  closeWindow: { label: "Close window", key: "Mod+Shift+W" },
  undo: { label: "Undo", key: "Mod+Z" },
  redo: { label: "Redo", key: "Mod+Shift+Z" },
  cut: { label: "Cut", key: "Mod+X" },
  copy: { label: "Copy", key: "Mod+C" },
  paste: { label: "Paste", key: "Mod+V" },
  pastePlain: { label: "Paste as plain text", key: "Mod+Shift+V", keyOnMac: "Mod+Alt+Shift+V" },
  selectAll: { label: "Select all", key: "Mod+A" },
  substitutions: { label: "Substitutions" },
  speech: { label: "Speech" },
  spelling: { label: "Check spelling while typing" },
  actualSize: { label: "Actual size", key: "Mod+0" },
  zoomIn: { label: "Zoom in", key: "Mod++" },
  zoomOut: { label: "Zoom out", key: "Mod+-" },
  fullScreen: { label: "Full screen", key: "F11", keyOnMac: "Control+Meta+F" },
  reload: { label: "Reload", key: "Mod+R" },
  forceReload: { label: "Force reload", key: "Mod+Shift+R" },
  devTools: { label: "Developer tools", key: "Mod+Shift+I", keyOnMac: "Mod+Alt+I" },
  minimize: { label: "Minimize", key: "Mod+M" },
  zoomWindow: { label: "Zoom" },
  front: { label: "Bring All to Front" },
  licenses: { label: "Licenses" },
};

type Part =
  | CommandId
  | "-"
  | "zones"
  | { readonly _tag: "Own"; readonly own: ShellOwn }
  /** Commands of plugins, by their headings. */
  | { readonly _tag: "Added"; readonly groups: ReadonlyArray<string> }
  /** And those under all other headings, each with a submenu. */
  | { readonly _tag: "AddedApart" };

const own = (one: ShellOwn): Part => ({ _tag: "Own", own: one });
const added = (...groups: ReadonlyArray<string>): Part => ({ _tag: "Added", groups });

/** The headings whose commands of plugins have a place among the app's own. */
const PLACED: ReadonlySet<string> = new Set([THREADS, MESSAGES, TABS]);

const STRUCTURE: Readonly<Record<AppMenu["name"], ReadonlyArray<Part>>> = {
  Loft: [
    own("about"),
    "-",
    "settings.open",
    "updates.open",
    "-",
    own("servers"),
    own("services"),
    "-",
    own("hide"),
    own("hideOthers"),
    own("showAll"),
    "-",
    own("quit"),
  ],
  File: [
    "thread.new",
    "thread.newInProject",
    "project.new",
    "-",
    "files.open",
    "tab.new",
    "terminal.new",
    "file.save",
    "-",
    own("newWindow"),
    "-",
    "tab.reopen",
    "tab.close",
    own("closeWindow"),
  ],
  Edit: [
    own("undo"),
    own("redo"),
    "-",
    own("cut"),
    own("copy"),
    own("paste"),
    own("pastePlain"),
    own("selectAll"),
    "-",
    "thread.find",
    "thread.findNext",
    "thread.findPrevious",
    "-",
    "message.edit",
    "-",
    own("spelling"),
    own("substitutions"),
    own("speech"),
  ],
  View: [
    "sidebar.toggle",
    "side.toggle",
    "terminal.toggle",
    "files.toggle",
    "glance.toggle",
    added(TABS),
    "-",
    "thread.view",
    "tab.maximize",
    "-",
    own("actualSize"),
    own("zoomIn"),
    own("zoomOut"),
    own("fullScreen"),
    "-",
    own("reload"),
    own("forceReload"),
    own("devTools"),
  ],
  Thread: [
    "agent.stop",
    "agent.goOn",
    "-",
    "request.allow",
    "request.decline",
    "-",
    "model.choose",
    "agent.choose",
    "level.choose",
    added(THREADS, MESSAGES),
    { _tag: "AddedApart" },
    "-",
    "project.rename",
    "thread.pin",
    "thread.snooze",
    "thread.settle",
    "thread.close",
    "project.move",
    "-",
    "thread.fork",
    "thread.compact",
    "thread.copyLink",
    "-",
    "project.open",
  ],
  Go: [
    "page.back",
    "page.forward",
    "-",
    "search.open",
    "commands.open",
    "-",
    "projects.open",
    "thread.previous",
    "thread.next",
    "thread.origin",
    "-",
    "zones",
    "zone.next",
    "composer.focus",
  ],
  Window: [
    own("minimize"),
    own("zoomWindow"),
    "-",
    "tab.previous",
    "tab.next",
    "tab.split",
    "tabs.tidy",
    "-",
    own("front"),
  ],
  Help: ["docs.open", "tour.look", "keys.show", "-", "diagnostics.open", own("licenses")],
};

const DOINGS: ReadonlySet<ShellOwn> = new Set(SHELL_DOINGS);

const has = (place: MenuPlace, one: ShellOwn): boolean => {
  switch (place) {
    case "mac":
      return true;
    case "system":
      return DOINGS.has(one) || one === "servers";
    case "shell":
      return DOINGS.has(one);
    case "browser":
      return false;
  }
};

/** What can be done now, and how it stands. */
export interface MenuNow {
  /** Those of the app and of plugins. One that is missing here is missing in the menu. */
  readonly commands: ReadonlyArray<Command>;
  /** Nothing where it cannot be done now. */
  readonly standingOf: (id: string) => Standing | undefined;
  /** The key to show. */
  readonly keyOf: (command: Command) => HotkeyChord | undefined;
  /** To choose from, where the menu has them in no other place. */
  readonly zones: ReadonlyArray<AppMenuEntry>;
}

/** That of a window without a page that says more, or of no window at all. */
const NOTHING: MenuNow = { commands: [], standingOf: () => undefined, keyOf: () => undefined, zones: [] };

const isSeparator = (part: AppMenuPart | undefined): boolean => part === undefined || part._tag === "Separator";

/** Without separators that part nothing, and without a second entry of the same name: a thread may be all of its project. */
function tidied(parts: ReadonlyArray<AppMenuPart>): ReadonlyArray<AppMenuPart> {
  const labels = new Set<string>();
  const once = parts.filter((part) => {
    if (part._tag !== "Command") {
      return true;
    }
    const isFirst = !labels.has(part.label);
    labels.add(part.label);
    return isFirst;
  });
  return once
    .filter((part, index) => !isSeparator(part) || !isSeparator(once[index + 1]))
    .filter((part, index) => index > 0 || !isSeparator(part));
}

/** One command, as the menu has it. */
export function entryOf(command: Command, { standingOf, keyOf }: Pick<MenuNow, "standingOf" | "keyOf">): AppMenuEntry {
  const standing = standingOf(command.id);
  return {
    _tag: "Command",
    id: command.id,
    label: standing?.label ?? command.inMenu ?? command.title,
    key: keyOf(command) ?? null,
    isEnabled: standing !== undefined,
    isChecked: standing?.isChecked ?? null,
  };
}

export function appMenusOf(place: MenuPlace, now: MenuNow = NOTHING): ReadonlyArray<AppMenu> {
  const byId = new Map(now.commands.map((command) => [command.id, command]));
  // The app's own have no slash in their IDs.
  const ofPlugins = now.commands.filter(({ id, isListed }) => id.includes("/") && isListed !== false);
  const draw = (command: Command) => entryOf(command, now);

  const partsOf = (part: Part): ReadonlyArray<AppMenuPart> => {
    if (part === "-") {
      return [{ _tag: "Separator" }];
    }
    if (part === "zones") {
      return now.zones.length === 0 ? [] : [{ _tag: "Submenu", label: "Zone", entries: now.zones }];
    }
    if (typeof part === "string") {
      const command = byId.get(part);
      return command === undefined ? [] : [draw(command)];
    }
    switch (part._tag) {
      case "Own":
        return has(place, part.own) ? [part] : [];
      case "Added":
        return ofPlugins.filter(({ group }) => part.groups.includes(group)).map(draw);
      case "AddedApart": {
        const apart = ofPlugins.filter(({ group }) => !PLACED.has(group));
        return [...Map.groupBy(apart, ({ group }) => group)].map(([label, commands]) => ({
          _tag: "Submenu",
          label,
          entries: commands.map(draw),
        }));
      }
    }
  };

  return APP_MENUS.map((name) => ({ name, parts: tidied(STRUCTURE[name].flatMap(partsOf)) })).filter(
    ({ parts }) => parts.length > 0,
  );
}
