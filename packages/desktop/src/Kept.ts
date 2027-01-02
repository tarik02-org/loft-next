import { Onboarding } from "@loft/domain/Onboarding";
import type { WhereState } from "@loft/domain/Onboarding";
import { Chosen } from "@loft/domain/Theme";
import { UpdateMode, USUAL_MODE } from "@loft/domain/Update";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { Server } from "./address.ts";

const Place = Schema.Struct({
  x: Schema.Int,
  y: Schema.Int,
  width: Schema.Int,
  height: Schema.Int,
  isMaximized: Schema.Boolean,
});
export type Place = typeof Place.Type;

const ServerUsed = Schema.Struct({
  server: Server,
  at: Schema.Finite,
});
export type ServerUsed = typeof ServerUsed.Type;

const Opened = Schema.Struct({
  server: Server,
  /** Of a place in the app. */
  path: Schema.String,
});

/** What the shell remembers. Who is signed in is not here: that is a cookie of the server. */
export const Kept = Schema.Struct({
  /** Their origins. The one that was opened last is the first. */
  servers: Schema.Array(Server),
  /** Servers pinned to the top of the picker, in their dragged order. */
  pinnedServers: Schema.Array(Server).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  /** When each server was last opened (epoch ms), for sorting unpinned servers. */
  lastUsed: Schema.Array(ServerUsed).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  /** Whether to show the server picker when opening the app with several saved servers. */
  askOnLaunch: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(true))),
  /** As the app was last, so that the window has the right frame before the app is there. */
  mode: Chosen.fields.mode,
  /** The hashes of the keys of those that answer TLS with one of their own. No other key is taken in its place. */
  pins: Schema.Array(Schema.Struct({ server: Server, pin: Schema.String })),
  place: Schema.NullOr(Place),
  /** The one of them that this app has installed on this computer. */
  local: Schema.NullOr(Server),
  /** What becomes of a newer version of the app. */
  appUpdates: UpdateMode.pipe(Schema.withDecodingDefaultKey(Effect.succeed(USUAL_MODE))),
  /** The last version that was to take the place of this one. */
  appTried: Schema.NullOr(Schema.String).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
  /** What was open as the app ended for a newer version, and is to be again. */
  reopen: Schema.Array(Opened).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  onboarding: Schema.NullOr(Onboarding),
});
export type Kept = typeof Kept.Type;

const NOTHING: Kept = {
  servers: [],
  pinnedServers: [],
  lastUsed: [],
  askOnLaunch: true,
  mode: "system",
  pins: [],
  place: null,
  local: null,
  appUpdates: USUAL_MODE,
  appTried: null,
  reopen: [],
  onboarding: null,
};

const KeptText = Schema.fromJsonString(Kept);
export const writeKept = Schema.encodeSync(KeptText);
const decodeKept = Schema.decodeUnknownOption(KeptText);
/** Without the file, or with one that cannot be read, the shell begins anew: an address is soon written again. */
export const readKept = (text: string | undefined): Kept => Option.getOrElse(decodeKept(text), () => NOTHING);

export const withWhere = (kept: Kept, where: WhereState): Kept => ({
  ...kept,
  onboarding: { ...kept.onboarding, where },
});

export const withServer = (kept: Kept, origin: Server, at?: number): Kept => ({
  ...withWhere(kept, { _tag: "Done" }),
  servers: [origin, ...kept.servers.filter((other) => other !== origin)],
  lastUsed:
    at === undefined
      ? kept.lastUsed
      : [{ server: origin, at }, ...kept.lastUsed.filter(({ server }) => server !== origin)],
});
export const withoutServer = (kept: Kept, origin: Server): Kept => ({
  ...kept,
  servers: kept.servers.filter((other) => other !== origin),
  pinnedServers: kept.pinnedServers.filter((other) => other !== origin),
  lastUsed: kept.lastUsed.filter(({ server }) => server !== origin),
  // Without any, it is as at the first start.
  onboarding: kept.servers.every((other) => other === origin) ? null : kept.onboarding,
  pins: kept.pins.filter(({ server }) => server !== origin),
  local: kept.local === origin ? null : kept.local,
});
export const withPinnedServers = (kept: Kept, pinned: ReadonlyArray<Server>): Kept => {
  const known = new Set(kept.servers);
  const seen = new Set<Server>();
  const pinnedServers: Array<Server> = [];
  for (const server of pinned) {
    if (known.has(server) && !seen.has(server)) {
      seen.add(server);
      pinnedServers.push(server);
    }
  }
  return { ...kept, pinnedServers };
};
export const withAskOnLaunch = (kept: Kept, askOnLaunch: boolean): Kept => ({
  ...kept,
  askOnLaunch,
});
/** Pinned servers first (in their dragged order), followed by unpinned servers sorted by last used descending. */
export function orderedServers({
  servers,
  pinnedServers,
  lastUsed,
}: Pick<Kept, "servers" | "pinnedServers" | "lastUsed">): {
  readonly pinned: ReadonlyArray<Server>;
  readonly unpinned: ReadonlyArray<Server>;
  readonly all: ReadonlyArray<Server>;
} {
  const known = new Set(servers);
  const pinned: Array<Server> = [];
  const pinnedSet = new Set<Server>();
  for (const server of pinnedServers) {
    if (known.has(server) && !pinnedSet.has(server)) {
      pinnedSet.add(server);
      pinned.push(server);
    }
  }
  const usedAt = new Map(lastUsed.map(({ server, at }) => [server, at]));
  const indexOf = new Map(servers.map((server, index) => [server, index]));
  const unpinned = servers
    .filter((server) => !pinnedSet.has(server))
    .toSorted((left, right) => {
      const leftAt = usedAt.get(left);
      const rightAt = usedAt.get(right);
      if (leftAt !== undefined && rightAt !== undefined && leftAt !== rightAt) {
        return rightAt - leftAt;
      }
      if (leftAt !== undefined && rightAt === undefined) {
        return -1;
      }
      if (leftAt === undefined && rightAt !== undefined) {
        return 1;
      }
      return (indexOf.get(left) ?? 0) - (indexOf.get(right) ?? 0);
    });
  return { pinned, unpinned, all: [...pinned, ...unpinned] };
}
export const pinOf = (kept: Kept, origin: Server): string | undefined =>
  kept.pins.find(({ server }) => server === origin)?.pin;
export const withPin = (kept: Kept, origin: Server, pin: string): Kept => ({
  ...kept,
  pins: [...kept.pins.filter(({ server }) => server !== origin), { server: origin, pin }],
});

export interface Area {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
const USUAL = { width: 1280, height: 820 };
/** How much of the top of a window has to be on a screen, so that a pointer can take it. */
const HANDLE = { width: 120, height: 32 };

const overlap = (from: number, length: number, otherFrom: number, otherLength: number): number =>
  Math.min(from + length, otherFrom + otherLength) - Math.max(from, otherFrom);

/** Where a window goes: where it was, unless the screen that it was on is gone. */
export function boundsFor(place: Place | null, screens: ReadonlyArray<Area>): Partial<Area> & typeof USUAL {
  if (place === null || (place.width <= 360 && place.height <= 320)) {
    return USUAL;
  }
  const { x, y, width, height } = place;
  const isInReach = screens.some(
    (screen) =>
      overlap(x, width, screen.x, screen.width) >= HANDLE.width &&
      overlap(y, HANDLE.height, screen.y, screen.height) >= HANDLE.height,
  );
  return isInReach ? { x, y, width, height } : { width, height };
}
