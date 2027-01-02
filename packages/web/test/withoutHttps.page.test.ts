import { openApp } from "./app.ts";

import { ModelId } from "@loft/domain/Model";
import { NewId } from "@loft/domain/newId";
import * as Schema from "effect/Schema";
import { afterAll, expect, it, vi } from "vite-plus/test";

// The whole app at an address such as `http://10.0.0.7:4400`: browsers keep all of this from a page without TLS.

const GONE = ["isSecureContext", "Notification", "PushManager", "PublicKeyCredential", "caches", "VideoDecoder"];
const KEPT = new Set<string | symbol>(["clipboard", "credentials", "locks", "serviceWorker", "storage", "wakeLock"]);
vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto) });
for (const name of GONE) {
  vi.stubGlobal(name, undefined);
}
vi.stubGlobal(
  "navigator",
  new Proxy(navigator, {
    has: (real, name) => !KEPT.has(name) && name in real,
    get: (real, name) => {
      const value: unknown = KEPT.has(name) ? undefined : Reflect.get(real, name, real);
      return typeof value === "function" ? value.bind(real) : value;
    },
  }),
);
afterAll(() => {
  vi.unstubAllGlobals();
});

// What is in the page before the app.
await import("../page/newIds.ts");
const app = await openApp(["Tidewatch"], (server) => {
  server.answer("settings.get", () => ({ speechModel: ModelId.make("cpa/astra") }));
  server.answer("speech.models", () => [
    { id: ModelId.make("cpa/astra"), name: "Astra", vendor: "GPT", provider: "cpa", hears: true, price: null },
  ]);
});
const isNewId = Schema.is(NewId);

it("begins a thread and sends a message, each with an ID of its own", async () => {
  await app.open("Tidewatch");
  await app.pressNew();
  const draft = new URLSearchParams(window.location.search).get("draft");
  expect(isNewId(draft)).toBe(true);
  await app.write("Sound the horn");
  app.send();
  await app.until("the server to be asked", () => app.server.asked("threads.start").length === 1);
  expect(isNewId(app.server.asked("threads.start")[0]?.newId)).toBe(true);
});

it("says of notifications and passkeys what they need, and offers neither", async () => {
  window.history.pushState(null, "", "/?settings=notifications");
  await app.sees("This browser can't notify you");
  expect(document.body.textContent).not.toContain("Turn on");
  window.history.pushState(null, "", "/?settings=security");
  await app.sees("They need HTTPS and a domain name, or localhost");
  expect(document.querySelector('[aria-label="Add to Passkeys"]')).toBeNull();
  expect(document.querySelector('[aria-label^="Add to "]')).not.toBeNull();
});

it("says what the microphone needs, as somebody wants to speak", async () => {
  window.history.pushState(null, "", "/");
  await app.open("Tidewatch");
  await app.press("Dictate");
  await app.until("why not", () => document.body.textContent.includes("The microphone needs HTTPS"));
  expect(document.querySelector('[aria-label="Write it down"]')).toBeNull();
});
