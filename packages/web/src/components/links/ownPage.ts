import type { Holding } from "@loft/domain/Policy";
import { ProjectId } from "@loft/domain/ProjectId";
import type { SettingsTarget } from "@loft/domain/settingsLinks";
import { SettingsPageId } from "@loft/domain/SettingsPlace";
import { ZoneId } from "@loft/domain/Zone";
import * as Schema from "effect/Schema";

const isPage = Schema.is(SettingsPageId);

/** The parts of the app that have an address. Others at the same host, such as files, are of the server. */
const PAGES = /^\/(?:$|(?:threads|projects|agents)\/[^/]|(?:projects|environments|agents)\/?$)/;

/** The path within the app that an address leads to, if it is one of this Loft. */
export function ownPath(address: string, origin: string): string | undefined {
  const url = URL.parse(address);
  return url !== null && url.origin === origin && PAGES.test(url.pathname)
    ? `${url.pathname}${url.search}${url.hash}`
    : undefined;
}

/** The thing of a plugin that an address shows on the page of that plugin, as `rowAddress` writes it. */
export function pluginRowAt(address: string) {
  // A parser drops the ends of lines, and would take what follows for a part of it.
  const url = /\s/.test(address) ? null : URL.parse(address);
  const plugin = url === null ? undefined : /^\/pages\/([\w-]+)$/.exec(url.pathname)?.[1];
  const id = url?.searchParams.get("row") ?? "";
  return url === null || plugin === undefined || id === "" ? undefined : { origin: url.origin, plugin, id };
}

/** Whether such a path has settings open, whatever page is behind them: they open over any. */
export function isOfSettings(path: string): boolean {
  const url = URL.parse(path, "http://loft");
  return url !== null && (url.searchParams.has("settings") || url.searchParams.has("projectSettings"));
}

/** The setting that such a path shows. */
export function settingsOfPath(path: string): SettingsTarget | undefined {
  const url = URL.parse(path, "http://loft");
  if (url === null || !isOfSettings(path)) {
    return undefined;
  }
  const said = (name: string) => url.searchParams.get(name) ?? undefined;
  const [project, place, row] = [said("projectSettings"), said("place"), said("row")];
  const page = said("settings") ?? (project === undefined ? undefined : (said("projectPage") ?? "general"));
  if (!isPage(page) || place?.startsWith("preset:")) {
    return undefined;
  }
  const at: Holding =
    project !== undefined && said("settings") === undefined
      ? { _tag: "Project", projectId: ProjectId.make(project) }
      : place !== undefined
        ? { _tag: "Zone", zoneId: ZoneId.make(place) }
        : { _tag: "Everywhere" };
  return { at, page, ...(row === undefined ? {} : { row }) };
}

/** The thread that such a path is of. */
export const threadOfPath = (path: string): string | undefined => /^\/threads\/([\w-]+)/.exec(path)?.[1];
