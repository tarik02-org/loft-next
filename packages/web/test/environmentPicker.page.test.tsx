import { ZoneId } from "@loft/domain/Zone";
import { draw, typeInto } from "./draw.ts";

import { EnvironmentId } from "@loft/domain/Environment";
import type { FolderAt } from "@loft/domain/Project";
import { ProjectId } from "@loft/domain/Project";
import { FolderId } from "@loft/domain/ProjectFolder";
import type { ProjectFolder } from "@loft/domain/ProjectFolder";
import { waitUntil } from "@loft/domain/testing/waiting";
import { onlyIn } from "@loft/domain/Zones";
import { Tips } from "@loft/ui/Tip";
import { QueryClientProvider } from "@tanstack/react-query";
import * as Effect from "effect/Effect";
import { useState } from "react";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { afterEach, beforeAll, expect, it } from "vite-plus/test";

import { EnvironmentPicker } from "../src/components/equipment/EnvironmentPicker.tsx";
import { newFolders, useMainFolders } from "@loft/client/folders/mainFolders";
import { queryClient, setSignedIn } from "@loft/client/connection/client";
import { KEYS } from "@loft/client/connection/keys";

const [nimbus, studio] = [EnvironmentId.make("nimbus"), EnvironmentId.make("studio")];
/** Only what is in the same zone may be together. */
const HOME = { id: ZoneId.make("home"), name: "Home" };
const project = { id: ProjectId.make("tides"), name: "Tidewatch", isNamed: true };

beforeAll(() => {
  // Or the page would look for a server.
  setSignedIn(false);
});
afterEach(() => {
  queryClient.clear();
});

const folder = (path: string, isMain: boolean): ProjectFolder => ({
  id: FolderId.make(path),
  environmentId: studio,
  path,
  isRepository: true,
  remote: null,
  isMain,
});
const haveFolders = (folders: ReadonlyArray<ProjectFolder>) => {
  queryClient.setQueryData([...KEYS.folders, project.id], folders);
};

function show(children: ReactNode, names: ReadonlyArray<string> = ["nimbus", "studio"], off?: string) {
  queryClient.setQueryData(
    KEYS.environments,
    names.map((name) => ({ id: name, name, zones: onlyIn(HOME.id), ...(name === off ? { isTurnedOff: true } : {}) })),
  );
  queryClient.setQueryData(KEYS.zones, [HOME]);
  queryClient.setQueryData(KEYS.machines, []);
  queryClient.setQueryData(KEYS.computers, []);
  queryClient.setQueryData(KEYS.machineTemplates, []);
  queryClient.setQueryData(KEYS.environmentProviders, []);
  queryClient.setQueryData(KEYS.projects, []);
  return draw(
    <QueryClientProvider client={queryClient}>
      <Tips>{children}</Tips>
    </QueryClientProvider>,
  ).place;
}

interface StartingProps {
  readonly attached?: ReadonlyArray<EnvironmentId>;
  readonly begins?: FolderAt;
}
const NONE: ReadonlyArray<EnvironmentId> = [];

/** The control for a thread that is about to be started. */
function Starting({ attached = NONE, begins }: StartingProps) {
  const [environmentIds, setEnvironmentIds] = useState(attached);
  const [folders, setFolders] = useState<ReadonlyArray<FolderAt>>(begins === undefined ? [] : [begins]);
  return (
    <EnvironmentPicker
      value={{ parentId: null, environmentIds }}
      zoneId={HOME.id}
      folders={newFolders(folders, setFolders)}
      onChange={(next) => {
        setEnvironmentIds(next.environmentIds);
      }}
    />
  );
}

/** The same for a project that there is. */
const OfProject = () => (
  <EnvironmentPicker
    value={{ parentId: null, environmentIds: [studio] }}
    zoneId={HOME.id}
    projectId={project.id}
    folders={useMainFolders(project)}
    onChange={() => undefined}
  />
);

/** What is below the environments, where nothing can be made. */
const NEW = ["Over SSH…", "With Loft Link…"];

const popup = () => document.querySelector("[data-slot=popover-popup]");
/** What can be pressed there, rows and the buttons beside them. */
const buttons = () => [...(popup()?.querySelectorAll<HTMLElement>("button, [role=option]") ?? [])];
const highlighted = () => popup()?.querySelector("[data-highlighted]")?.textContent;
const texts = () => buttons().map(({ textContent }) => textContent);
/** What the popup has once it is as wanted, or in the end. */
const reading = (wanted: ReadonlyArray<string>) =>
  Effect.runPromise(
    waitUntil(
      `the popup has ${wanted.join(", ")}`,
      (found: ReadonlyArray<string>) => found.join("\n") === wanted.join("\n"),
    )(Effect.sync(texts)),
  );
const open = (place: Element) => {
  flushSync(() => {
    place.querySelector("button")?.click();
  });
};
const press = (text: string) => {
  flushSync(() => {
    buttons()
      .find(({ textContent }) => textContent === text)
      ?.click();
  });
};
const key = (name: string) => {
  flushSync(() => {
    (document.activeElement ?? document.body).dispatchEvent(
      new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }),
    );
  });
};
const type = (field: HTMLInputElement, words: string) => {
  flushSync(() => {
    typeInto(field, words);
  });
};

const TIDES = { environmentId: studio, path: "/home/mira/tides" };

it("says where work is in one control, and nothing of a folder that there is not", () => {
  expect(show(<Starting />).textContent).toBe("No environment");
  expect(show(<Starting attached={[nimbus]} />).textContent).toBe("nimbus");
  expect(show(<Starting attached={[studio]} begins={TIDES} />).textContent).toBe("studio · tides");
  const both = show(<Starting attached={[studio, nimbus]} begins={TIDES} />);
  expect(both.textContent).toBe("nimbus+1");
  expect(both.querySelector("button")?.getAttribute("aria-label")).toBe("Environments: nimbus, studio · tides");
});

it("says of one that it is turned off, and names one that works first", () => {
  const only = show(<Starting attached={[nimbus]} />, ["nimbus", "studio"], "nimbus");
  expect(only.textContent).toBe("nimbus: turned off");
  const both = show(<Starting attached={[nimbus, studio]} />, ["nimbus", "studio"], "nimbus");
  expect(both.textContent).toBe("studio+1");
  expect(both.querySelector("button")?.getAttribute("aria-label")).toBe("Environments: studio, nimbus: turned off");
});

it("follows the main folder of a project that there is", async () => {
  const place = show(<OfProject />);
  expect(place.textContent).toBe("studio");
  haveFolders([folder("/home/mira/tides", true)]);
  const said = await Effect.runPromise(
    waitUntil("it says the folder", (text) => text === "studio · tides")(Effect.sync(() => place.textContent)),
  );
  expect(said).toBe("studio · tides");
});

it("has those that are attached first, attaches more without closing, and leaves the rows where they are", async () => {
  const place = show(<Starting attached={[studio]} />);
  open(place);
  await reading(["studio", "Choose a folder", "nimbus", ...NEW]);
  press("nimbus");
  await reading(["studio", "Choose a folder", "nimbus", "Choose a folder", ...NEW]);
  press("studio");
  await reading(["studio", "nimbus", "Choose a folder", ...NEW]);
  expect(place.textContent).toBe("nimbus");
});

it("has the folders of an environment in the same popup, the main one ticked, and the way to a new one", async () => {
  haveFolders([folder("/home/mira/tides", false), folder("/home/mira/charts", true)]);
  open(show(<OfProject />));
  await reading(["studio", "charts", "nimbus", ...NEW]);
  press("charts");
  const title = "Default folder of Tidewatch on studio";
  await reading([title, "tides/home/mira", "charts/home/mira", "Another folder…"]);
  expect(buttons().map((button) => button.getAttribute("aria-checked"))).toEqual([null, "false", "true", null]);
  press(title);
  await reading(["studio", "charts", "nimbus", ...NEW]);
});

it("comes back to the environments once a folder is chosen, or none", async () => {
  const place = show(<Starting attached={[studio]} begins={TIDES} />);
  open(place);
  press("tides");
  await reading(["Folder on studio", "tides/home/mira", "No folder", "Another folder…"]);
  press("tides/home/mira");
  await reading(["studio", "tides", "nimbus", ...NEW]);
  press("tides");
  press("No folder");
  await reading(["studio", "Choose a folder", "nimbus", ...NEW]);
  expect(place.textContent).toBe("studio");
});

it("is gone through with the keys, and Escape goes one step back before it closes", async () => {
  const place = show(<Starting attached={[studio]} begins={TIDES} />);
  open(place);
  await reading(["studio", "tides", "nimbus", ...NEW]);
  popup()?.querySelector("input")?.focus();
  expect(highlighted()).toBe("studio");
  key("ArrowDown");
  expect(highlighted()).toBe("nimbus");
  // Past what is new, and round.
  for (const _ of NEW) {
    key("ArrowDown");
  }
  key("ArrowDown");
  expect(highlighted()).toBe("studio");
  key("ArrowRight");
  await reading(["Folder on studio", "tides/home/mira", "No folder", "Another folder…"]);
  key("Escape");
  await reading(["studio", "tides", "nimbus", ...NEW]);
  expect(document.activeElement?.textContent).toBe("tides");
  expect(highlighted()).toBe("studio");
  key("ArrowDown");
  expect(document.activeElement).toBe(popup()?.querySelector("input"));
  expect(highlighted()).toBe("nimbus");
  key("Escape");
  const isOpen = await Effect.runPromise(
    waitUntil(
      "it is closed",
      (expanded) => expanded === "false",
    )(Effect.sync(() => place.querySelector("button")?.getAttribute("aria-expanded"))),
  );
  expect(isOpen).toBe("false");
});

it("is searched, where Enter takes the first that is found", async () => {
  const names = Array.from({ length: 9 }, (_, index) => `rack-${index + 1}`);
  const place = show(<Starting />, names);
  open(place);
  await reading([...names, ...NEW]);
  const field = popup()?.querySelector("input");
  if (field === null || field === undefined) {
    throw new Error("There is no field");
  }
  type(field, "7");
  await reading(["rack-7"]);
  field.focus();
  key("Enter");
  await reading(["rack-7", "Choose a folder"]);
  expect(place.textContent).toBe("rack-7");
});

it("is at the environment whose folders were shown, also below others", async () => {
  const rows = ["nimbus", "Choose a folder", "studio", "tides", ...NEW];
  open(show(<Starting attached={[studio, nimbus]} begins={TIDES} />));
  await reading(rows);
  popup()?.querySelector("input")?.focus();
  key("ArrowDown");
  key("ArrowRight");
  await reading(["Folder on studio", "tides/home/mira", "No folder", "Another folder…"]);
  key("Escape");
  await reading(rows);
  expect(document.activeElement?.textContent).toBe("tides");
  expect(highlighted()).toBe("studio");

  // It presses the button that has the focus, and not the row.
  key("Enter");
  expect(popup()?.querySelector("[data-highlighted]")?.getAttribute("aria-checked")).toBe("true");
});

it("asks nobody for folders where they mean nothing", async () => {
  open(
    show(
      <EnvironmentPicker
        value={{ parentId: null, environmentIds: [studio] }}
        zoneId={HOME.id}
        onChange={() => undefined}
      />,
    ),
  );
  const wanted = ["studio", "nimbus", ...NEW];
  expect(await reading(wanted)).toEqual(wanted);
});
