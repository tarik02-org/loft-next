import { PHONE, sizePage } from "./page.ts";
import { openApp } from "./app.ts";

import { offerOf } from "@loft/client/commands/offers";
import { expect, it } from "vite-plus/test";

import { numberOf } from "../src/components/frame/steps.ts";

sizePage(PHONE);
const app = await openApp(["tides"]);

/** That of the stop that is pointed at: its words are there before. */
const title = () => document.querySelector("[data-slot=spotlight]:not([data-coming]) h2")?.textContent;
const comesTo = (stop: string) => app.until(`the stop “${stop}”`, () => title() === stop);

it("finds what each stop on a phone points at", async () => {
  await app.open("tides");
  const steps = numberOf(window.history.state);
  offerOf("tour.look", false)?.run();

  await comesTo("Your threads and projects");
  expect(window.location.pathname).toBe("/threads");
  await app.press("Next");
  await comesTo("Start a thread");
  await app.press("Next");
  await comesTo("Find anything");
  await app.press("Next");
  await comesTo("Settings, for all or for one project");

  await app.press("Done");
  await app.comesTo("tides");
  // A step back leads to what was before the thread.
  expect(numberOf(window.history.state)).toBe(steps);
});
