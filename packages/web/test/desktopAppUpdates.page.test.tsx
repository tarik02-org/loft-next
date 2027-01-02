import { draw } from "./draw.ts";

import type { ShellApp } from "@loft/domain/Shell";
import { Tips } from "@loft/ui/Tip";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";

import { DesktopAppUpdates } from "#/components/settings/DesktopAppUpdates.tsx";

const APP: ShellApp = {
  version: "0.1.0",
  newer: null,
  mode: "tell",
  step: null,
  part: null,
  problem: null,
};

const show = (app: Partial<ShellApp>) => {
  document.body.replaceChildren();
  const asked: Array<string> = [];
  const desktop = {
    heed: () => () => undefined,
    switchServer: () => undefined,
    localAction: () => undefined,
    setAskOnLaunch: () => undefined,
    updateApp: (doing: string) => void asked.push(doing),
    setAppUpdates: (mode: string) => void asked.push(mode),
  };
  flushSync(() => {
    draw(
      <Tips>
        <DesktopAppUpdates app={{ ...APP, ...app }} desktop={desktop} />
      </Tips>,
    );
  });
  const button = document.querySelector<HTMLButtonElement>("button:not([role=combobox])");
  return { asked, button, says: document.querySelector("[role=status]")?.textContent };
};

it("says how the desktop app stands, and has one thing to press for it", () => {
  expect(show({})).toMatchObject({ says: "0.1.0 · Up to date", button: null });

  const { asked, button, says } = show({ newer: "0.2.0" });
  expect(says).toBe("0.1.0  0.2.0");
  expect(button?.textContent).toBe("Update");
  button?.click();
  expect(asked).toEqual(["update"]);

  expect(show({ newer: "0.2.0", step: "downloading", part: 0.5 }).button).toBeNull();
  expect(document.querySelector("[role=progressbar]")?.getAttribute("aria-valuenow")).toBe("50");
  expect(show({ newer: "0.2.0", step: "ready" }).button?.textContent).toBe("Restart now");

  const failed = show({ newer: "0.2.0", problem: "There isn't enough room" });
  expect(failed.says).toContain("There isn't enough room");
  expect(failed.button?.textContent).toBe("Try again");
});
