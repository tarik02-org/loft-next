import { ProjectId } from "@loft/domain/Project";
import { ZoneId } from "@loft/domain/Zone";
import { expect, it } from "vite-plus/test";

import { placesForNew, zoneLeft } from "#/timeline/forwarding.ts";

const [work, home] = [ZoneId.make("work"), ZoneId.make("home")];
const zones = [
  { id: work, name: "Work" },
  { id: home, name: "Home" },
];

it("says where words leave their zone, and nothing where they stay", () => {
  expect(zoneLeft(zones, work, home)).toBe("This moves it from the zone Work to Home.");
  expect(zoneLeft(zones, work, work)).toBeUndefined();
});

const project = (id: string, name: string, parentId: string | null = null) => ({
  id: ProjectId.make(id),
  name,
  parentId: parentId === null ? null : ProjectId.make(parentId),
});

it("offers every project for a new thread but those that are only the place of one", () => {
  const projects = [
    project("api", "API"),
    project("one", "Slow list", "api"),
    project("two", "Tides", "api"),
    project("named", "Harbour"),
    project("empty", "Garden"),
  ];
  const threads = [
    { projectId: ProjectId.make("one"), title: "Slow list" },
    { projectId: ProjectId.make("two"), title: "Tides" },
    { projectId: ProjectId.make("two"), title: "What else" },
    { projectId: ProjectId.make("named"), title: "Lamp" },
  ];
  expect(placesForNew(projects, threads).map(({ id }) => id)).toEqual(["api", "two", "named", "empty"]);
});
