import { draw } from "./draw.ts";

import { withOwn } from "@loft/client/settings/settingsFor";
import type { Levels } from "@loft/domain/Equipment";
import { groupOf, refOf } from "@loft/domain/Equipment";
import type { Instance } from "@loft/domain/Instance";
import { resolve } from "@loft/domain/Settings";
import type { Source } from "@loft/domain/Settings";
import { ZoneId } from "@loft/domain/Zone";
import { ALL_ZONES, onlyIn } from "@loft/domain/Zones";
import { ViewsContext } from "@loft/plugin/host/clientContexts";
import { OpenSource } from "@loft/ui/settingsLayout";
import { Tips } from "@loft/ui/Tip";
import { QueryClientProvider } from "@tanstack/react-query";
import { flushSync } from "react-dom";
import { afterEach, beforeAll, expect, it } from "vite-plus/test";

import { queryClient, setSignedIn } from "@loft/client/connection/client";
import { views } from "./keptViews.ts";
import { EquipmentTable } from "../src/components/settings/EquipmentTable.tsx";
import { KEYS } from "@loft/client/connection/keys";

// Places may be called alike, and as nobody would expect.

const instance = (name: string): Instance => ({
  ref: refOf("mcp", name),
  kindName: "MCP server",
  about: "",
  zones: ALL_ZONES,
  problem: null,
  usual: null,
  place: { page: "mcp", row: null },
  canBeMain: false,
  canRename: false,
  isTemporary: false,
});
const source = (kind: Source["kind"], id: string, name: string): Source => ({ kind, id, name });

beforeAll(() => {
  // Or the page would look for a server.
  setSignedIn(false);
});
afterEach(() => {
  queryClient.clear();
});

/** The places that the table names, each with the ID of the one that it leads to. */
function placesIn(
  above: ReadonlyArray<readonly [Source, Levels]>,
  own: Levels = {},
  equipment = [instance("grafana"), instance("tracker")],
) {
  const { named, opened } = drawTable(above, own, equipment);
  return named().map((one) => {
    opened.length = 0;
    if (one instanceof HTMLButtonElement) {
      one.click();
    }
    return [one.textContent, opened[0]];
  });
}

function drawTable(
  above: ReadonlyArray<readonly [Source, Levels]>,
  own: Levels,
  equipment: ReadonlyArray<Instance>,
  more: { readonly kind?: "agent"; readonly zoneId?: ZoneId } = {},
) {
  queryClient.setQueryData(KEYS.equipment, equipment);
  const opened: Array<string | null> = [];
  const inherited = resolve(above.map(([from, said]) => ({ source: from, settings: { equipment: said } })));
  const { place } = draw(
    <QueryClientProvider client={queryClient}>
      <ViewsContext value={{ place: views(), person: views(), tab: "one", path: [] }}>
        <Tips>
          <OpenSource
            value={({ id }) => {
              opened.push(id);
            }}
          >
            <EquipmentTable
              part={{ id: "equipment", title: "Equipment" }}
              place={{
                kind: "global",
                settings: { equipment: own },
                local: { equipment: own },
                inherited,
                there: withOwn(inherited, { equipment: own }),
                zoneId: undefined,
                change: () => undefined,
                ...more,
              }}
            />
          </OpenSource>
        </Tips>
      </ViewsContext>
    </QueryClientProvider>,
  );
  const named = () =>
    [...place.querySelectorAll("button, span")].filter(
      ({ children, textContent }) => children.length === 0 && textContent.startsWith("From "),
    );
  /** The rows by what they are of. */
  const rows = () => [...place.querySelectorAll("h3")].map(({ textContent }) => textContent);
  return { place, opened, named, rows };
}

it("leads to the place that says it, where another one is called the same", () => {
  const places = placesIn([
    [source("project", "outer", "App"), { "*": "demand", "mcp/*": "off" }],
    [source("project", "inner", "App"), { "mcp/tracker": "on" }],
  ]);
  expect(places).toEqual([
    ["From project App", "outer"],
    ["From project App, for all MCP servers", "outer"],
    ["From project App, for all MCP servers", "outer"],
    ["From project App", "inner"],
  ]);
});

it("does not take a place that is called “here” for this one", () => {
  const places = placesIn([[source("zone", "z", "here"), { "mcp/grafana": "off" }]], { "mcp/*": "demand" });
  expect(places).toEqual([
    // The one that the zone names is said here again, by its kind: the narrower place has the word.
    ["From here, for all MCP servers", undefined],
    ["From here, for all MCP servers", undefined],
  ]);
  const others = placesIn([[source("zone", "z", "here"), { "mcp/grafana": "off" }]]);
  expect(others).toEqual([["From zone here", "z"]]);
});

it("says of a thing what is worded for people, where there is that", () => {
  const forAgents = { about: "browsers that the person watches, on aperture.example as Loft bot" };
  const { place } = drawTable([], {}, [
    { ...instance("tracker"), about: "Issues: search, create" },
    { ...instance("loft-bot"), ...forAgents, shownAs: "aperture.example · Loft bot" },
  ]);
  expect(place.textContent).toContain("Issues: search, create");
  expect(place.textContent).toContain("aperture.example · Loft bot");
  expect(place.textContent).not.toContain("the person");
});

const TIDES = { key: groupOf("skill", "git.example/tides/skills"), name: "tides/skills" };
const skill = (name: string): Instance => ({
  ...instance(name),
  ref: refOf("skill", name),
  kindName: "Skill",
  group: TIDES,
});

it("says once where the level of a source is from, and at a skill only what is said of that", () => {
  const skills = [skill("charts"), skill("knots"), skill("moor")];
  const places = placesIn(
    [
      [source("global", "all", ""), { [TIDES.key]: "off", "skill/knots": "on" }],
      [source("zone", "z", "Harbour"), { "skill/charts": "demand" }],
    ],
    {},
    skills,
  );
  expect(places).toEqual([
    ["From Everywhere", "all"],
    ["From zone Harbour", "z"],
    ["From Everywhere", "all"],
  ]);
});

it("folds the skills of a source away, and leaves its row", () => {
  const { place, rows } = drawTable([], {}, [skill("charts"), skill("knots")]);
  expect(rows()).toEqual(["Everything", "All Skills", "tides/skills", "charts", "knots"]);
  const head = [...place.querySelectorAll("button")].find(({ textContent }) => textContent === "tides/skills");
  const press = () => {
    flushSync(() => head?.click());
  };
  press();
  expect(rows()).toEqual(["Everything", "All Skills", "tides/skills"]);
  press();
  expect(rows()).toHaveLength(5);
});

const HARBOUR = ZoneId.make("harbour");
const rowOf = (place: Element, title: string) =>
  [...place.querySelectorAll("[data-find]")].find((row) => row.querySelector("h3")?.textContent === title);

it("says that what the project of an agent has off stays so, whatever the agent says", () => {
  const above = [[source("project", "shop", "Shop"), { "mcp/grafana": "off" }]] as const;
  const inShop = { kind: "agent", zoneId: HARBOUR } as const;
  const both = [instance("grafana"), instance("tracker")];

  const all = drawTable(above, { "*": "on" }, both, inShop);
  expect(rowOf(all.place, "grafana")?.textContent).toContain("From project Shop");
  expect(rowOf(all.place, "grafana")?.querySelector("[aria-label='For agents: grafana']")?.textContent).toBe("Off");
  expect(rowOf(all.place, "tracker")?.textContent).toContain("From here, for everything");

  const one = drawTable(above, { "mcp/grafana": "on" }, both, inShop);
  expect(rowOf(one.place, "grafana")?.textContent).toContain("Off where it works");
  expect(one.place.querySelectorAll("[aria-label='Reset grafana']")).toHaveLength(1);
  expect(rowOf(one.place, "tracker")?.textContent).not.toContain("Off where it works");
});

it("shows what is said of something that is not available here, so that it can be taken back", () => {
  const { place } = drawTable(
    [],
    { "mcp/far": "off", "skill/*": "on", "mcp/gone": "off" },
    [instance("grafana"), { ...instance("far"), zones: onlyIn(ZoneId.make("sea")) }],
    { zoneId: HARBOUR },
  );
  expect(rowOf(place, "far")?.textContent).toContain("Not available here.");
  expect(rowOf(place, "skill/*")?.textContent).toContain("Not available here.");
  expect(rowOf(place, "gone")).toBeUndefined();
  expect(rowOf(place, "mcp/gone")?.textContent).toContain("hasn't been added yet");
  expect(place.querySelectorAll("[aria-label^='Reset ']")).toHaveLength(3);
});
