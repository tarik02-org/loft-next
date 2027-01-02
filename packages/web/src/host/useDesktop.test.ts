import type { ShellDesktop } from "@loft/domain/Shell";
import { describe, expect, it } from "vite-plus/test";

import { makeDesktopStore } from "#/host/desktopStore.ts";

const sample = (state: ShellDesktop["local"]["state"]): ShellDesktop => ({
  servers: [
    { origin: "https://loft.example.com", name: "loft.example.com", isLocal: false, isCurrent: true, isPinned: false },
  ],
  local: { isAvailable: true, state, version: "1.0.0", address: null, data: null, problem: null },
  askOnLaunch: true,
});

describe("makeDesktopStore", () => {
  it("shares one desktop subscription across components and unsubscribes only when the last leaves", () => {
    let starts = 0;
    let stops = 0;
    let emit: ((now: ShellDesktop) => void) | undefined;

    const store = makeDesktopStore({
      heed: (heed) => {
        starts += 1;
        emit = heed;
        return () => {
          stops += 1;
          emit = undefined;
        };
      },
      switchServer: () => undefined,
      localAction: () => undefined,
      setAskOnLaunch: () => undefined,
      updateApp: () => undefined,
      setAppUpdates: () => undefined,
    });

    let sidebarCalls = 0;
    let settingsCalls = 0;
    const unsubSidebar = store.subscribe(() => {
      sidebarCalls += 1;
    });
    const unsubSettings = store.subscribe(() => {
      settingsCalls += 1;
    });

    expect(starts).toBe(1);
    emit?.(sample("running"));
    expect(store.snapshot()?.local.state).toBe("running");
    expect(sidebarCalls).toBe(1);
    expect(settingsCalls).toBe(1);

    // Closing Desktop settings must NOT stop updates for the sidebar menu.
    unsubSettings();
    expect(stops).toBe(0);
    emit?.(sample("stopped"));
    expect(store.snapshot()?.local.state).toBe("stopped");
    expect(sidebarCalls).toBe(2);
    expect(settingsCalls).toBe(1);

    // Only when the last listener unmounts does the IPC subscription stop.
    unsubSidebar();
    expect(stops).toBe(1);
  });
});
