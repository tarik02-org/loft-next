import { allHere, oneHere, openApp } from "./app.ts";

import { LONG_WORDS, WORDS } from "@loft/client/timeline/waitingWords";
import { says } from "@loft/client/testing/turns";
import { expect, it } from "vite-plus/test";

// What is there while a model is silent.

const app = await openApp(["pier"]);
const heard = () => allHere("main [role=status]").filter(({ textContent }) => textContent === "Thinking");
const words = () => oneHere("main .walker")?.closest("[data-anchor], .min-h-7")?.textContent ?? "";
const isOneOfThem = () => [...WORDS, ...LONG_WORDS].some((one) => words().includes(one));

it("is there before the agent has the message, goes on once it has, and is heard once", async () => {
  await app.open("pier");
  app.slowDown("pier");
  await app.write("Is the light on?");
  app.send();
  await app.until("the words", isOneOfThem);
  expect(heard()).toHaveLength(1);
  expect(oneHere("main .walker")?.closest("[aria-hidden=true]")).not.toBeNull();
  const first = words();

  app.takeAll("pier");
  await app.until("no message that waits", () => oneHere("main [data-anchor^='sent:']") === null);
  expect(words()).toBe(first);
  expect(heard()).toHaveLength(1);
  app.say("pier", "idle", [says("It is on")]);
  await app.sees("It is on");
  expect(heard()).toHaveLength(0);
});
