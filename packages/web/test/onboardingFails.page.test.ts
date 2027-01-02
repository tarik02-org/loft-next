import { openApp, user } from "./app.ts";

import { beforeAll, expect, it } from "vite-plus/test";

import { threadOf } from "./conversations.ts";

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["first"], (server) => {
    server.answer("views.watch", ({ owner }) => [
      {
        isAll: true,
        at: 1,
        values: owner === null ? [{ tab: "", key: "onboarding/tour", value: JSON.stringify("composer") }] : [],
      },
    ]);
  });
});

const aside = () => document.querySelector("[data-slot=spotlight][data-aside] h2")?.textContent;

it("steps aside at once if the first run has failed before its thread was in sight", async () => {
  await app.touch("Resume setup tour");
  await app.until(
    "the message field to be pointed at",
    () => document.querySelector("[data-slot=spotlight]:not([data-coming], [data-aside])") !== null,
  );
  app.know("second", {});
  app.say("second", "failed", [user("Look over the web app")]);
  app.server.answer("threads.start", () => threadOf("second", { state: "failed" }));
  await app.write("Look over the web app");
  app.send();
  await app.until("the tour to step aside", () => aside() === "Your threads and projects");
  expect(window.location.pathname).toBe("/threads/second");
});
