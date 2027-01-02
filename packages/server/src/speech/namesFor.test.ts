import { expect, it } from "vite-plus/test";

import { namesFor } from "./namesFor.ts";

const NONE = { branches: [], project: undefined, thread: undefined, repositories: [] };

it("has the branches before all, and each once", () => {
  expect(
    namesFor({
      branches: ["speech-to-text", "nimbus"],
      project: "Loft",
      thread: "nimbus",
      repositories: ["git@github.com:acme/pier.git", "https://github.com/acme/pier"],
    }),
  ).toEqual(["speech-to-text", "nimbus", "Loft", "pier"]);
});

it("sends no more than a service takes, however much there is", () => {
  const names = namesFor({ ...NONE, branches: Array.from({ length: 100 }, (_, nth) => `${"word ".repeat(10)}${nth}`) });
  expect(names.length).toBeGreaterThan(10);
  expect(names.join("").length).toBeLessThanOrEqual(1500);
  expect(namesFor({ ...NONE, thread: "a\nb ".repeat(100) })[0]?.length).toBeLessThanOrEqual(60);
});
