import { draw } from "./draw.ts";

import { OFFERS } from "@loft/client/commands/offers";
import type { ChangesOf } from "@loft/domain/LineComment";
import { waitUntil } from "@loft/domain/testing/waiting";
import { useFolding } from "@loft/plugin/client/changesView";
import { useViewSet } from "@loft/plugin/client/view";
import type { ViewStore } from "@loft/plugin/client/view";
import { makeWanted } from "@loft/plugin/client/wanted";
import { CommandsContext, ViewsContext } from "@loft/plugin/host/clientContexts";
import { LinesContext } from "@loft/plugin/host/contexts";
import { ChangesLooks } from "@loft/plugin/kit/ChangesLooks";
import { ChangesPane } from "@loft/plugin/kit/ChangesPane";
import { LINES } from "@loft/plugin/client/lineComments";
import type { WantedLines } from "@loft/plugin/client/lineComments";
import type { Lines } from "@loft/plugin/web/Lines";
import * as Effect from "effect/Effect";
import type { ComponentProps } from "react";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";
import { createStore } from "zustand";

import { views } from "./keptViews.ts";

const PULL: ChangesOf = { _tag: "Mentioned", mention: "[@Fix tides](loft:coding/pull/1)" };
const FILE = { path: "src/tide.ts", from: null, kind: "Modified", added: 1, removed: 1 } as const;

const nothing = () => undefined;
const linesWith = (wanted: WantedLines): Lines => ({
  comments: { store: createStore(() => []), add: () => false, change: nothing, remove: nothing },
  wanted,
});

function drawn(
  props: Pick<ComponentProps<typeof ChangesPane>, "files" | "canHideSpaces">,
  { person = views(), wanted = makeWanted() }: { readonly person?: ViewStore; readonly wanted?: WantedLines } = {},
) {
  const { place } = draw(
    <ViewsContext value={{ place: views(), person, tab: "one", path: [] }}>
      <CommandsContext value={OFFERS}>
        <LinesContext value={linesWith(wanted)}>
          {/* Lines are laid out only by a real page, so it stays at what comes before them. */}
          <ChangesPane of={PULL} loaded={new Map()} nothing="No files are changed." isReady={false} {...props} />
        </LinesContext>
      </CommandsContext>
    </ViewsContext>,
  );
  return { place, button: (name: string) => place.querySelector<HTMLElement>(`[aria-label="${name}"]`) };
}

it("wraps long lines or not wherever changes are read, and all of them alike", () => {
  const person = views();
  const pull = drawn({ files: [FILE] }, { person });
  expect(pull.button("Wrap long lines")?.getAttribute("aria-pressed")).toBe("true");
  flushSync(() => {
    pull.button("Wrap long lines")?.click();
  });
  expect(pull.button("Wrap long lines")?.getAttribute("aria-pressed")).toBe("false");
  const repository = drawn({ files: [FILE], canHideSpaces: true }, { person });
  expect(repository.button("Wrap long lines")?.getAttribute("aria-pressed")).toBe("false");
});

it("offers to hide changes of spaces only where they can be left out", () => {
  const pull = drawn({ files: [FILE] });
  const repository = drawn({ files: [FILE], canHideSpaces: true });
  expect(pull.button("Hide changes of spaces")).toBeNull();
  expect(repository.button("Hide changes of spaces")).not.toBeNull();
});

it("hides files of tests wherever changes are read, and says how many", () => {
  const person = views();
  const test = { ...FILE, path: "src/tide.test.ts" };
  const pull = drawn({ files: [test] }, { person });
  expect(pull.place.textContent).not.toContain("1 test hidden");
  flushSync(() => {
    pull.button("Hide tests")?.click();
  });
  expect(pull.place.textContent).toContain("1 test hidden");
  const repository = drawn({ files: [test, test] }, { person });
  expect(repository.place.textContent).toContain("2 tests hidden");
  expect(drawn({ files: [FILE, test] }, { person }).place.textContent).not.toContain("hidden");
});

it("says that lines have no changes any more, also where no file has", () =>
  Effect.gen(function* () {
    const wanted: WantedLines = makeWanted();
    const line = { side: "new", number: 3 } as const;
    wanted.want(LINES, {
      _tag: "Lines",
      of: PULL,
      path: FILE.path,
      first: line,
      last: line,
      lines: [],
      count: 1,
      above: [],
      below: [],
    });
    const { place } = drawn({ files: [] }, { wanted });
    const said = yield* waitUntil(
      "a word on the lines",
      (text: string | null | undefined) => typeof text === "string",
    )(Effect.sync(() => place.querySelector("[role=status]")?.textContent));
    expect(said).toBe("src/tide.ts no longer has changes.");
    flushSync(() => {
      place.querySelector<HTMLButtonElement>('[aria-label="Dismiss notice"]')?.click();
    });
    expect(place.querySelector("[role=status]")).toBeNull();
    expect(place.textContent).toContain("No files are changed.");
  }).pipe(Effect.runPromise));

it("folds what nobody has to read until the person opens it, alone or with all others", () => {
  const files = [FILE, { ...FILE, path: "yarn.lock", folds: "generated" }] as const;
  let names: ReadonlyArray<string> = [];
  let toggle: (path: string) => void = nothing;
  const Folding = () => {
    const folding = useFolding(useViewSet("folded"), files);
    names = [...folding.names];
    ({ toggle } = folding);
    return <ChangesLooks files={files} />;
  };
  const { place } = draw(
    <ViewsContext value={{ place: views(), person: views(), tab: "one", path: [] }}>
      <Folding />
    </ViewsContext>,
  );
  const press = (label: string) => {
    flushSync(() => {
      place.querySelector<HTMLElement>(`[aria-label="${label}"]`)?.click();
    });
    return names;
  };
  expect(names).toEqual(["yarn.lock"]);
  flushSync(() => {
    toggle("yarn.lock");
  });
  expect(names).toEqual([]);
  expect(press("Collapse all files")).toEqual([FILE.path, "yarn.lock"]);
  expect(press("Expand all files")).toEqual([]);
});

it("folds a file that was seen until the person opens it, and shows one that has changed since", () => {
  const place = views();
  const folding = (seen: ReadonlyArray<string>) => {
    let now: ReturnType<typeof useFolding> | undefined;
    const Folding = () => {
      now = useFolding(useViewSet("folded"), [{ path: "a.ts" }, { path: "b.ts" }], (path) => seen.includes(path));
      return null;
    };
    draw(
      <ViewsContext value={{ place, person: views(), tab: "one", path: [] }}>
        <Folding />
      </ViewsContext>,
    );
    return {
      names: () => [...(now?.names ?? [])],
      toggle: (path: string) => {
        flushSync(() => now?.toggle(path));
      },
      forget: (path: string) => {
        flushSync(() => now?.forget(path));
      },
    };
  };
  const seen = folding(["a.ts"]);
  expect(seen.names()).toEqual(["a.ts"]);
  seen.toggle("a.ts");
  expect(seen.names()).toEqual([]);
  // It was open as it was marked, and is not folded once it has changed.
  expect(folding([]).names()).toEqual([]);
  expect(folding(["a.ts"]).names()).toEqual([]);
  seen.forget("a.ts");
  expect(folding(["a.ts"]).names()).toEqual(["a.ts"]);
  seen.toggle("b.ts");
  expect(seen.names()).toEqual(["a.ts", "b.ts"]);
});

it("says above all files when most of the change is left out, and shows it with a press", () => {
  const files = [
    FILE,
    { ...FILE, path: "src/tide.test.ts", added: 30, removed: 0 },
    { ...FILE, path: "yarn.lock", added: 400, removed: 2, folds: "generated" as const },
  ];
  const { place, button } = drawn({ files });
  expect(place.textContent).toContain("Only 32 of 434 changed lines are shown");
  flushSync(() => {
    button("Hide tests")?.click();
  });
  expect(place.textContent).toContain("Only 2 of 434 changed lines are shown");
  flushSync(() => {
    [...place.querySelectorAll("button")].find(({ textContent }) => textContent === "Show all")?.click();
  });
  expect(place.textContent).not.toContain("changed lines are shown");
  expect(button("Hide tests")?.getAttribute("aria-pressed")).toBe("false");
});

it("opens folded files without a word on tests where none is hidden", () => {
  const files = [FILE, { ...FILE, path: "yarn.lock", added: 400, folds: "generated" as const }];
  const { place, button } = drawn({ files });
  flushSync(() => {
    button("Hide tests")?.click();
  });
  flushSync(() => {
    [...place.querySelectorAll("button")].find(({ textContent }) => textContent === "Show all")?.click();
  });
  expect(place.textContent).not.toContain("changed lines are shown");
  expect(button("Hide tests")?.getAttribute("aria-pressed")).toBe("true");
});
