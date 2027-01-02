import { describe, expect, it } from "vite-plus/test";

import { Server } from "./address.ts";
import {
  boundsFor,
  orderedServers,
  pinOf,
  readKept,
  withAskOnLaunch,
  withoutServer,
  withPin,
  withPinnedServers,
  withServer,
  withWhere,
  writeKept,
} from "./Kept.ts";

const HOME = Server.make("https://loft.example.com");
const NAS = Server.make("http://nas:4400");
const WORK = Server.make("https://work.loft.example.com");
const NOTHING = {
  servers: [],
  mode: "system",
  place: null,
  pinnedServers: [],
  lastUsed: [],
  askOnLaunch: true,
  pins: [],
  local: null,
  appUpdates: "tell",
  appTried: null,
  reopen: [],
  onboarding: null,
} as const;
const place = { x: 100, y: 50, width: 1000, height: 700, isMaximized: false };

describe("what the shell remembers", () => {
  it("is read as it was written", () => {
    const kept = {
      servers: [HOME, NAS],
      pinnedServers: [NAS],
      lastUsed: [
        { server: HOME, at: 200 },
        { server: NAS, at: 100 },
      ],
      askOnLaunch: false,
      mode: "dark",
      pins: [{ server: NAS, pin: "cGlu" }],
      place,
      local: NAS,
      appUpdates: "itself",
      appTried: "0.2.0",
      reopen: [{ server: HOME, path: "/threads/1" }],
      onboarding: { where: { _tag: "Done" } },
    } as const;
    expect(readKept(writeKept(kept))).toEqual(kept);
  });

  it("keeps existing profiles when only the picker settings are missing", () => {
    const saved = {
      servers: [HOME, NAS],
      mode: "dark",
      place,
      pins: [],
      local: NAS,
      onboarding: { where: { _tag: "Done" } },
    };
    expect(readKept(JSON.stringify(saved))).toEqual({ ...NOTHING, ...saved });
    expect(readKept(JSON.stringify({ servers: [HOME], mode: "dark", place }))).toEqual(NOTHING);
  });

  it("knows a server by one key, until it is forgotten", () => {
    const known = withPin(withPin(withServer(NOTHING, NAS), NAS, "b25l"), NAS, "dHdv");
    expect(pinOf(known, NAS)).toBe("dHdv");
    expect(pinOf(withoutServer(known, NAS), NAS)).toBeUndefined();
  });

  it("is nothing if it cannot be trusted", () => {
    expect(readKept(undefined)).toEqual(NOTHING);
    expect(readKept('{"servers": [')).toEqual(NOTHING);
    // Nobody has agreed to an address in the open.
    const exposed = JSON.stringify({ ...NOTHING, servers: ["http://loft.example.com"] });
    expect(readKept(exposed)).toEqual(NOTHING);
  });

  it("begins again once the last server is forgotten", () => {
    const begun = withWhere(NOTHING, { _tag: "There" });
    expect(begun.onboarding).toEqual({ where: { _tag: "There" } });
    const done = { ...withServer(begun, HOME), local: HOME };
    expect(done.onboarding).toEqual({ where: { _tag: "Done" } });
    expect(withoutServer(done, HOME)).toMatchObject({ local: null, onboarding: null });
  });

  it("has each server once, the last one first", () => {
    const both = withServer(withServer(NOTHING, HOME), NAS);
    expect(both.servers).toEqual([NAS, HOME]);
    expect(withServer(both, HOME).servers).toEqual([HOME, NAS]);
    expect(withoutServer(both, NAS).servers).toEqual([HOME]);
  });

  it("orders pinned servers in dragged order first, then unpinned by last used without forcing local first", () => {
    const all = {
      ...withServer(withServer(withServer(NOTHING, NAS, 100), WORK, 200), HOME, 300),
      local: NAS,
    };
    // Local is oldest, so it appears last — never forced to #1.
    expect(orderedServers(all)).toEqual({
      pinned: [],
      unpinned: [HOME, WORK, NAS],
      all: [HOME, WORK, NAS],
    });
    // Pinning WORK then NAS keeps that dragged order ahead of unpinned HOME.
    const pinned = withPinnedServers(all, [WORK, NAS, WORK]);
    expect(orderedServers(pinned)).toEqual({
      pinned: [WORK, NAS],
      unpinned: [HOME],
      all: [WORK, NAS, HOME],
    });
    // Removing a server drops it from pinnedServers and lastUsed too.
    const removed = withoutServer(pinned, WORK);
    expect(removed.pinnedServers).toEqual([NAS]);
    expect(removed.lastUsed.map(({ server }) => server)).toEqual([HOME, NAS]);
    expect(withAskOnLaunch(removed, false).askOnLaunch).toBe(false);
  });
});

describe("where a window goes", () => {
  const laptop = { x: 0, y: 0, width: 1512, height: 944 };
  const beside = { x: 1512, y: 0, width: 2560, height: 1440 };
  const size = { width: 1000, height: 700 };

  it("opens at app size if only the old minimum-size launcher was remembered", () => {
    expect(boundsFor({ ...place, width: 360, height: 320 }, [laptop])).toEqual(boundsFor(null, [laptop]));
  });

  it("is where it was", () => {
    expect(boundsFor(place, [laptop])).toEqual({ x: 100, y: 50, ...size });
    expect(boundsFor({ ...place, x: 2000 }, [laptop, beside])).toEqual({ x: 2000, y: 50, ...size });
  });

  it("is up to the system if the screen is gone, or nobody could take hold of it", () => {
    expect(boundsFor({ ...place, x: 2000 }, [laptop])).toEqual(size);
    expect(boundsFor({ ...place, x: 1500 }, [laptop])).toEqual(size);
    expect(boundsFor({ ...place, y: -400 }, [laptop])).toEqual(size);
  });
});
