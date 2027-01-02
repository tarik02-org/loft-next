import { agent, openApp, user } from "./app.ts";

import { expect, it } from "vite-plus/test";

import { placeElsewhere } from "./layout.ts";
import { WIDE } from "./page.ts";

// Changes are drawn only where there is room for them.
const CHANGES = ".overscroll-y-contain.h-full";
placeElsewhere((element) => (element.matches(CHANGES) ? new DOMRect(0, 0, WIDE.width, WIDE.height) : undefined));

const change = (path: string, line: string) => ({
  path,
  added: 1,
  removed: 1,
  text: `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-ebb\n+${line}\n`,
  isTooLong: false,
});

it("finds words in the changes of all files, unfolds the one it goes to, and says what it could not look through", async () => {
  const app = await openApp(["tides"]);
  app.workFor("tides", {
    files: [
      change("a.ts", "the flow"),
      change("b.ts", "a flow"),
      { ...change("long.ts", ""), text: "", isTooLong: true },
    ],
  });
  app.say("tides", "idle", [user("Change the tides"), agent("All done.")]);
  await app.open("tides");
  await app.press("Open diff");
  await app.press("Collapse all files");

  app.key("f", { ctrlKey: true });
  const field = await app.fill("Find in the changes", "flow");
  await app.sees("1/2+");
  await app.button("Collapse a.ts");
  await app.button("Expand b.ts");
  app.key("Enter", { on: field });
  await app.sees("2/2+");
  await app.button("Collapse b.ts");
  await app.until("the mark", () => app.marked("current")[0] === "flow");

  await app.fill("Find in the changes", "B.TS");
  await app.sees("1/1+");
  app.key("Escape", { on: field });
  await app.misses("1/1+");
  expect(app.marked()).toEqual([]);
});
