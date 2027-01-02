import type { Command } from "@loft/plugin/client/Command";
import { expect, it } from "vite-plus/test";

import { APP_COMMANDS } from "#/commands/catalog.ts";
import { meant, slashCall, slashCommands, slashFor } from "#/commands/slash.ts";

const command = (id: string, slash?: Command["slash"]): Command => ({
  id,
  title: id,
  group: "Conversation",
  keys: [],
  ...(slash === undefined ? {} : { slash }),
});
const ALL = [
  command("thread.compact", { word: "compact", takes: "what to keep" }),
  command("thread.context", { word: "context" }),
  command("thread.pin"),
  command("tides/context", { word: "context", takes: "a harbour" }),
];
const called = (message: string) => {
  const call = slashCall(message, ALL);
  return call && [call.command.id, call.text];
};

const words = (query: string) => slashFor(ALL, query).map(({ slash }) => slash.word);

it("offers those whose word has what was typed, first those that begin with it", () => {
  expect(words("")).toEqual(["compact", "context"]);
  expect(words("Cont")).toEqual(["context"]);
  expect(
    slashFor([command("a", { word: "recall" }), command("b", { word: "call" })], "call").map(({ id }) => id),
  ).toEqual(["b", "a"]);
  expect(words("pin")).toEqual([]);
});

it("finds one by the word that it had before, and calls it by that", () => {
  const [add] = slashFor(APP_COMMANDS, "bring");
  expect(add?.slash.word).toBe("add");
  expect(slashCall("/bring grafana", APP_COMMANDS)).toMatchObject({
    command: { id: "equipment.open" },
    text: "grafana",
  });
});

it("lists those of the app as one is likely to want them, before those of plugins", () => {
  const all = [command("tides/when", { word: "when" }), ...APP_COMMANDS];
  const listed = slashFor(all, "").map(({ slash }) => slash.word);
  expect(listed).toEqual(["model", "agent", "level", "compact", "fork", "add", "context", "handoff", "when"]);
});

const find = (name: string) =>
  meant(["Opus 5", "Opus 5 Fast", "Sonnet 5", "Haiku"], name, (one) => [one, `maker/${one}`]);

it("takes a message for a command only from its very beginning", () => {
  expect(called("/compact")).toEqual(["thread.compact", ""]);
  expect(called("/compact ")).toEqual(["thread.compact", ""]);
  expect(called("/compact keep the tide table,\n\nand why")).toEqual([
    "thread.compact",
    "keep the tide table,\n\nand why",
  ]);
  expect(called(" /compact")).toBeUndefined();
  expect(called("Do /compact")).toBeUndefined();
});

it("leaves what is no command as it is", () => {
  for (const message of ["/", "/usr/bin is full", "/compacted", "/compact/now", "/pin", "/Compact", "// a comment"]) {
    expect(called(message)).toBeUndefined();
  }
  // It takes no text, so this is said to the agent.
  expect(called("/context is what I mean")).toBeUndefined();
});

it("means the app's own where a plugin has the same word", () => {
  expect(slashCommands(ALL).map(({ id }) => id)).toEqual(["thread.compact", "thread.context"]);
});

it("finds the one that a name stands for, and none where several could be meant", () => {
  expect(find("opus 5")).toBe("Opus 5");
  expect(find("FAST")).toBe("Opus 5 Fast");
  expect(find("maker/haiku")).toBe("Haiku");
  expect(find("5 sonnet")).toBe("Sonnet 5");
  for (const name of ["opus", "5", "gull", "", "  "]) {
    expect(find(name)).toBeUndefined();
  }
});
