import { ZoneId } from "@loft/domain/Zone";
import type { PluginInfo } from "@loft/domain/Plugin";
import type { Plugin } from "@loft/plugin/Plugin";
import type { ListedStore, ViewStore } from "@loft/plugin/client/view";
import { LoftProvider } from "@loft/plugin/host/LoftProvider";
import type { LoftProviderProps } from "@loft/plugin/host/LoftProvider";
import { DraftsContext, ViewsContext } from "@loft/plugin/host/clientContexts";
import { OtherHalf } from "@loft/plugin/client/OtherHalf";
import { Others } from "@loft/plugin/Others";
import { isPlugin } from "@loft/plugin/host/isPlugin";
import { Self } from "@loft/plugin/Self";
import type * as PageAppearance from "@loft/ui/appearance";
import { SearchedContext } from "@loft/ui/settingsSearch";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as SearchWords from "@loft/utils/SearchWords";
import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createMemoryHistory, createRootRoute, createRouter } from "@tanstack/react-router";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import type * as React from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { inApp } from "./inApp.tsx";
import { beforeAll, expect, it, vi } from "vite-plus/test";

import type { SettingsEntry } from "../src/components/search/settingsEntry.ts";
import { ModelOptionRow } from "../src/components/plugins/ModelOptionRow.tsx";
import { TextOptionRow } from "../src/components/plugins/TextOptionRow.tsx";
import type * as Diagnostics from "../src/components/settings/useDiagnostics.ts";
import type { Contributed } from "@loft/plugin/host/contributed";
import { makeOpenings } from "@loft/plugin/host/openings";
import type * as Plugins from "../src/plugins/plugins.ts";
import { TIME, known } from "./settingsAnswers.ts";

// Draws every page of the settings, and those that were there before, with something of each kind on it, and looks whether
// the search finds what is there.

const { contributed } = vi.hoisted(() => {
  const location = { href: "http://loft.test/", origin: "http://loft.test", protocol: "http:" };
  const listening = { addEventListener: () => undefined, removeEventListener: () => undefined };
  vi.stubGlobal("window", { location, ...listening, matchMedia: () => ({ matches: false, ...listening }) });
  return { contributed: new Array<Contributed>() };
});
const { infos } = vi.hoisted(() => {
  const more = { needs: [], leaves: null, state: { _tag: "Running" }, problems: [], tools: [], actions: [] };
  return {
    // SAFETY: the IDs are such, which a schema that is not loaded yet would say.
    infos: [
      { ...more, id: "coding", name: "Pull requests", description: "In tabs", isByPlace: false },
      // Agents can do without it in a place, so there is a switch for it.
      {
        ...more,
        id: "notes",
        name: "Notes",
        description: "For agents",
        isByPlace: true,
        // It did not come with Loft, and a person trusts whoever has signed it.
        version: "1.0.0",
        signer: { _tag: "Publisher", name: "Mira", fingerprint: "SHA256:mira" },
      },
      // One where something is set of the plugin itself.
      { ...more, id: "bitwarden", name: "Bitwarden", description: "Logins", isByPlace: false },
    ] as unknown as ReadonlyArray<PluginInfo>,
  };
});
// Pages are drawn to text here, which the app never does itself, so its stores do not say what they have for that.
vi.mock("react", async (original) => ({
  ...(await original<typeof React>()),
  useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
}));
// Those of the app come over a connection to the server, which is not there.
vi.mock("../src/plugins/plugins.ts", async (original) => ({
  ...(await original<typeof Plugins>()),
  usePlugins: () => ({
    infos,
    contributed,
  }),
}));

// The page says on itself how it is worn, and there is none.
vi.mock("@loft/ui/appearance", async (original) => ({
  ...(await original<typeof PageAppearance>()),
  useMode: () => "light",
  useCalm: () => false,
}));

// The server tells it by itself, for as long as somebody looks.
vi.mock("../src/components/settings/useDiagnostics.ts", async (original) => ({
  ...(await original<typeof Diagnostics>()),
  useDiagnostics: () => ({
    version: "1.0.0",
    startedAt: TIME,
    notices: [],
    signals: ["logs", "traces", "metrics"].map((signal) => ({
      signal,
      to: null,
      sentAt: null,
      problem: null,
      dropped: 0,
    })),
    misconfigured: null,
  }),
}));

vi.mock("../src/components/environments/useVitals.ts", () => ({ useVitals: () => new Map() }));

const views: ViewStore = {
  latest: () => undefined,
  shown: () => undefined,
  set: () => undefined,
  subscribe: () => () => undefined,
  hold: () => () => undefined,
};
const none: ReturnType<ListedStore["all"]> = new Map();
const drafts: ListedStore = { ...views, all: () => none, onAny: () => () => undefined };
const nothing = () => Effect.die("Nobody presses anything here");
const loft: Omit<LoftProviderProps, "projects" | "zones"> = {
  parts: { ModelOptionRow, TextOptionRow, Level: () => null },
  placeEntries: () => [],
  upload: () => Effect.never,
  zoneForNew: () => ZoneId.make("zone"),
  credentials: {
    zones: [],
    credentials: [],
    createCredential: nothing,
    removeCredential: nothing,
    moveCredential: nothing,
    PublicKey: () => null,
    CredentialUsers: () => null,
    CredentialUse: () => null,
    connect: nothing,
    createApp: nothing,
    saveService: nothing,
    startSignIn: nothing,
    finishSignIn: nothing,
    onSignInBack: () => () => undefined,
  },
  threads: [],
  older: { inProjects: [], bring: () => Promise.resolve(), bringOf: () => Promise.resolve() },
  levels: { made: [], visible: [] },
  models: [],
  environments: [],
  equipment: { equipmentIn: () => [], whereElse: () => undefined, bringIn: () => Effect.void },
  connections: { services: [], apps: [], connections: [] },
  turnedOff: { list: [], set: () => {} },
  signedIn: null,
  isAway: false,
  properties: { light: {}, dark: {} },
};

/** A connection that never answers. */
const silent = RpcClient.Protocol.of({
  run: () => Effect.never,
  send: () => Effect.never,
  supportsAck: false,
  supportsTransferables: false,
  codecFor: RpcSerialization.json.codecFor,
});
const contributionsOf = ({ id, name, layer }: Plugin) =>
  Layer.build(layer).pipe(
    Effect.provideContext(makeOpenings((added) => Effect.sync(() => void contributed.push(added)))),
    Effect.provideService(Self, { id, name, tell: () => Effect.void }),
    Effect.provideService(OtherHalf, { connect: () => Effect.succeed(silent) }),
    // Each is alone here: none gives another anything.
    Effect.provideService(Others, { follow: () => Effect.void }),
  );

const load = async () => {
  const [
    { queryClient },
    { pageFor, settingsPages },
    { PageParts },
    { EditingPlace },
    { ProjectDialogs },
    { listedPages, SettingsEntries },
    { CommandsRunning },
    { sources },
    { useProjects, useZones },
  ] = await Promise.all([
    import("@loft/client/connection/client"),
    import("../src/components/settings/pages.ts"),
    import("../src/components/frame/PageParts.tsx"),
    import("../src/components/settings/place.tsx"),
    import("../src/components/projects/ProjectDialogs.tsx"),
    import("../src/components/settings/SettingsEntries.tsx"),
    import("../src/components/commands/CommandsRunning.tsx"),
    import("virtual:plugin-sources"),
    import("@loft/client/queries/lists"),
  ]);
  for (const { queryKey, data } of known) {
    queryClient.setQueryData(queryKey, data);
  }
  const plugins = (await Promise.all(Object.values(sources).map(async (bring) => bring?.()))).flatMap((made) =>
    Predicate.hasProperty(made, "default") && isPlugin(made.default) ? [made.default] : [],
  );
  // SAFETY: what plugins ask for was checked where they were made, and the host has it all.
  // oxlint-disable-next-line effecttsgo/unsafe-effect-type-assertion -- a list of plugins cannot say what each needs
  const build = Effect.forEach(plugins, contributionsOf) as Effect.Effect<unknown>;
  await Effect.runPromise(Effect.scoped(build));

  // Plugins know the same projects and zones as the app.
  const InLoft = ({ children }: { readonly children?: React.ReactNode }) =>
    createElement(LoftProvider, { ...loft, projects: useProjects(), zones: useZones() }, children);
  const draw = async (children: React.ReactNode): Promise<string> => {
    const app = createElement(
      CommandsRunning,
      null,
      createElement(ProjectDialogs, null, createElement(EditingPlace, { value: undefined }, children)),
    );
    const inLoft = createElement(InLoft, null, app);
    const page = createElement(
      ViewsContext,
      { value: { place: views, person: views, tab: "", path: [] } },
      createElement(
        DraftsContext,
        { value: drafts },
        createElement(QueryClientProvider, { client: queryClient }, inLoft),
      ),
    );
    const router = createRouter({
      routeTree: createRootRoute({ component: () => page, validateSearch: () => ({}) }),
      history: createMemoryHistory({ initialEntries: ["/"] }),
    });
    await router.load();
    return renderToStaticMarkup(inApp(createElement(RouterProvider, { router })));
  };
  const all = settingsPages(contributed, infos);
  const pages = listedPages(contributed, infos);
  let entries: ReadonlyArray<SettingsEntry> = [];
  await draw(
    createElement(() =>
      SettingsEntries({
        children: (found) => {
          entries = found;
          return null;
        },
      }),
    ),
  );
  const drawAll = () =>
    Promise.all(pages.map(async (page) => ({ name: page.name, html: await draw(createElement(PageParts, { page })) })));
  // Some load later, and are here once they were drawn.
  const drawn = await Effect.runPromise(
    waitUntil("all pages, and no outline in the place of one", (made: Awaited<ReturnType<typeof drawAll>>) =>
      made.every(({ html }) => !html.includes("data-coming")),
    )(Effect.promise(drawAll)),
  );
  /** What is found on a page by some words, as the dialog draws it. */
  const search = (name: string, words: string) => {
    const page = pages.find((one) => one.name === name);
    return draw(
      createElement(
        SearchedContext,
        { value: { words: SearchWords.of(words), around: "", isWhole: false } },
        page && createElement(PageParts, { page }),
      ),
    );
  };
  return { all, entries, drawn, pages, pageFor, search };
};
let settings: Awaited<ReturnType<typeof load>>;
beforeAll(async () => {
  settings = await load();
});

const all = (html: string, pattern: RegExp) => [...html.matchAll(pattern)].map(([, found = ""]) => found);
/** The attribute, and not the classes that speak of it. */
const FOUND = / data-found="/;
/** The rows and sections that were found, by their keys. */
const foundIn = (html: string) => all(html, /data-setting="([^"]*)" data-found/g);

it("lists the settings in groups, in the order that was agreed", () => {
  expect(settings.all.groups.map(({ title, pages }) => [title, pages.map((page) => page.title)])).toEqual([
    ["App", ["General", "Appearance", "Thread view", "Panels", "Shortcuts", "Notifications"]],
    ["Agents", ["Models", "Skills"]],
    ["Access", ["Zones", "Presets", "Permissions", "Keychain", "Portal"]],
    ["Plugins", ["All plugins", "Bitwarden"]],
    ["Loft", ["Storage", "Sign-in", "Updates", "Diagnostics", "Licenses"]],
  ]);
  // Pages of the app, which the search knows too.
  const inSettings = new Set(settings.all.pages.map(({ name }) => name));
  const ofApp = settings.pages.filter(({ name, under }) => !inSettings.has(name) && under === undefined);
  expect(ofApp.slice(5, 13).map(({ title }) => title)).toEqual([
    "Coding",
    "Chats",
    "Aperture",
    "Passwords",
    "MCP",
    "SSH",
    "Kubernetes",
    "Other",
  ]);
  expect(ofApp.slice(0, 5).map(({ title }) => title)).toEqual([
    "Projects",
    "Automations",
    "Environments",
    "Sandboxes",
    "Agents",
  ]);
  expect(
    ofApp
      .slice(13)
      .map(({ title }) => title)
      .toSorted(),
  ).toEqual(["Contacts", "Memory", "Problems", "Usage"]);
});

const titlesOn = (name: string) =>
  settings.pages.find((page) => page.name === name)?.parts.map(({ page }) => page.title);
const drawnOf = (name: string) => settings.drawn.find((page) => page.name === name)?.html ?? "";

it("puts what plugins have where people look for it", () => {
  expect(titlesOn("models")).toEqual(["Providers", "Harnesses", "Models by task", "Profiles", "models.dev"]);
  expect(titlesOn("environments")).toEqual(["Environments", "Templates", "Sandbox providers"]);
});

it("has all that models do beside threads in one place, each with what does it where nobody says", () => {
  const html = drawnOf("models");
  const rows = [...html.matchAll(/aria-label="Model of: ([^"]*)"[^>]*>(?:<[^>]*>)*([^<]*)/g)];
  expect(rows.map(([, task, model]) => [task, model])).toEqual([
    ["Default", "The provider&#x27;s cheapest"],
    ["Approvals", "Default"],
    ["Automatic titles", "Default"],
    ["Handoff summaries", "Default"],
    ["Memory", "Same as new threads"],
    ["Suggestions", "Default"],
  ]);
});

it("has all of a service on the page of what it is for", () => {
  expect(drawnOf("mcp")).toContain('data-setting="tracker"');
  expect(drawnOf("coding")).toContain('data-setting="account"');
});

it("has what can be connected where nothing is", () => {
  for (const [page, services] of [
    ["chats", ["Slack", "Slack as you", "Telegram"]],
    ["browsers", ["Aperture"]],
    ["passwords", ["Bitwarden"]],
    ["clusters", ["From a kubeconfig", "Kubernetes cluster"]],
    ["other", ["S3"]],
  ] as const) {
    // In whatever order: those of chats come as their plugins do.
    expect(all(drawnOf(page), /<h3[^>]*>([^<]*)<\/h3>/g).toSorted()).toEqual(services);
    expect(all(drawnOf(page), /<button[^>]* aria-label="([^"]*)"/g).toSorted()).toEqual(
      services.map((service) => `Connect ${service}`),
    );
  }
});

it("has what makes environments below them, but not what somebody neither added nor uses", () => {
  const html = drawnOf("environments");
  expect(html).toContain('data-setting="folders"');
  expect(html).toContain('aria-label="Add to Sandbox providers"');
  expect(html).not.toContain("Spare rooms");
});

it("finds servers for environments by what people call them", async () => {
  expect(await settings.search("environments", "microsandbox")).toMatch(FOUND);
  expect(foundIn(await settings.search("environments", "folders"))).toContain("folders");
});

it("says of a template that its server is gone, and not of the plugin that it does not run", () => {
  const html = drawnOf("environments");
  expect(html).toContain("Server unavailable");
  expect(html).not.toContain("isn't running");
});

it("has the model of dreams beside Dream, and not a second time on General", () => {
  const html = drawnOf("memory");
  expect(html).toContain("Dream model");
  expect(html).toContain("2 at work · 7 to follow");
  expect(drawnOf("general")).not.toContain("The model that tidies up memories");
});

it("leads to the page of a plugin by its ID, also where it has nothing to set, and by its purpose where it has that", () => {
  const cut = [
    ["plugins", undefined, "plugins"],
    ["plugins", "bitwarden", "plugin.bitwarden"],
    ["plugins", "notes", "plugin.notes"],
    ["plugin.notes", undefined, "plugin.notes"],
    ["notes", undefined, "plugin.notes"],
    // It is there no more.
    ["plugin.gone", undefined, "plugins"],
  ] as const;
  expect(cut.map(([name, row]) => [name, row, settings.pageFor(settings.all, name, row).page.name])).toEqual(cut);
  // Whom a person trusts is with all plugins still.
  expect(drawnOf("plugins")).toContain('data-setting="SHA256:mira"');
});

it("leads from the page of a plugin to where people look for what it has", () => {
  const html = drawnOf("plugin.bitwarden");
  expect(html).toContain("Passwords");
  expect(html).toContain('data-setting="part:bitwarden/releases"');
  expect(html).toContain('role="switch"');
});

it("has levels and policies beside what was allowed by hand, and nothing of them on General", () => {
  const html = drawnOf("permissions");
  const places = all(html, /data-setting="([^"]*)"/g);
  expect(places.join()).toBe(
    "part:unanswered,part:level,read,ask,colleague,work,full,part:policies,basics,part:byHand,approval,part:mayAsk,00000000-0000-4000-8000-000000000001",
  );
  for (const gone of ["part:level", "part:usage"]) {
    expect(drawnOf("general")).not.toContain(`data-setting="${gone}"`);
  }

  expect(drawnOf("diagnostics")).toMatch(/data-setting="part:version".*Loft 1\.0\.0/s);
});

it("has something on every page, and each place on it only once", () => {
  expect(settings.drawn.filter(({ html }) => !html.includes("<section")).map(({ name }) => name)).toEqual([]);
  const twice = settings.drawn.flatMap(({ name, html }) => {
    const ids = all(html, /data-setting="([^"]*)"/g);
    return ids.filter((id, index) => ids.indexOf(id) !== index).map((id) => `${name}: ${id}`);
  });
  expect(twice).toEqual([]);
});

it("lists every section and every setting that a page shows for the search over everything", () => {
  const missed = settings.drawn.flatMap(({ name, html }) => {
    const found = new Set(settings.entries.filter(({ page }) => page === name).map(({ row }) => row));
    return all(html, /data-setting="([^"]*)"/g)
      .filter((id) => !found.has(id))
      .map((id) => `${name}: ${id}`);
  });
  // How usual something is on this row, which the thing itself is listed for. Usage is found as a whole, and so are
  // the things that have versions.
  expect(missed).toEqual([
    "general: mcp/tracker",
    "updates: loft/loft",
    "usage: part:byProject",
    "usage: part:byModel",
  ]);
});

it("has no section without an entry of its own but the one that its page or part is about", () => {
  const unnamed = settings.drawn.flatMap(({ name, html }) => {
    const services = settings.pages.find((page) => page.name === name)?.services ?? [];
    const titles = new Set([...(titlesOn(name) ?? []), ...services.map(({ title }) => title)]);
    return (
      all(html, /<section aria-label="([^"]*)"(?! data-setting)/g)
        // The table of equipment has one for each kind, which its rows are found in.
        .filter((label) => !titles.has(label) && !(name === "general" && label === "MCP servers"))
        .map((label) => `${name}: ${label}`)
    );
  });
  expect(unnamed).toEqual([]);
});

it("shows everything that it lists", () => {
  const absent = settings.entries
    .filter(({ row }) => row !== undefined)
    .filter(
      ({ page, row }) =>
        !settings.drawn.some(({ name, html }) => name === page && html.includes(`data-setting="${row}"`)),
    )
    .map(({ page, title }) => `${page}: ${title}`);
  // A provider has a list of its models, and a project what is remembered in it: one is here for who came for it.
  expect(absent).toEqual(["models: Opus", "memory: harmonics-first"]);
});

it("finds in the dialog whatever a page shows, by its name, and draws it there", async () => {
  const missed = await Promise.all(
    settings.entries
      .filter(({ kind, row }) => kind !== "page" && row !== undefined && !row.startsWith("page:"))
      .map(async ({ page, title, row = "" }) => {
        const html = await settings.search(page, title);
        return foundIn(html).includes(row) ? [] : [`${page}: ${title}`];
      }),
  );
  expect(missed.flat()).toEqual([]);
});

it("leaves out what was not found, and keeps the controls of what was", async () => {
  const html = await settings.search("models", "opus");
  expect(foundIn(html)).toEqual(["gateway/opus"]);
  expect(html).toContain('aria-label="Offer Opus"');
  expect(html).not.toContain("Careful");
  expect(foundIn(await settings.search("files", "opus"))).toEqual([]);
});

it("finds by what a value or a thing says, and shows the line", async () => {
  expect(foundIn(await settings.search("models", "gateway.example"))).toEqual(["gateway"]);
  expect(foundIn(await settings.search("mcp", "tracker.example"))).toEqual(["tracker"]);
  const general = await settings.search("general", "fridays");
  expect(foundIn(general)).toEqual(["part:instructions"]);
  expect(general).toContain("Never deploy on Fridays");
  expect(general).not.toContain("Settle automatically");
  const access = await settings.search("permissions", "tracker/close");
  expect(foundIn(access)).toEqual(["approval"]);
});

it("finds the usage by its name, and asks for none of it", async () => {
  expect(drawnOf("usage")).toContain("By project");
  const html = await settings.search("usage", "cost");
  expect(html).toMatch(FOUND);
  expect(html).not.toContain("By project");
  expect(html).not.toContain("Period");
});

it("finds nothing by what is secret", async () => {
  expect(foundIn(await settings.search("automations", "k3ep-this"))).toEqual([]);
});

it("finds projects by what they say, and what is remembered in them", async () => {
  const projects = await settings.search("projects", "metres");
  expect(foundIn(projects)).toEqual(["project"]);
  expect(projects).toContain("Heights are in metres");
  expect(foundIn(await settings.search("automations", "merged"))).toContain("automation");
  expect(foundIn(await settings.search("memory", "harmonics"))).toEqual(["memory of a project"]);
});

it("leaves what is remembered in a project to its page, unless that does not show it", () => {
  const html = settings.drawn.find(({ name }) => name === "memory")?.html ?? "";
  expect(html).toContain('data-setting="memory"');
  expect(html).not.toContain("harmonics-first");
  expect(html).toContain("left-in-another-zone");
});

it("finds a service that is not connected by its name, on the page of what it is for", async () => {
  expect(await settings.search("passwords", "bitwarden")).toMatch(FOUND);
  expect(await settings.search("browsers", "browsers")).toMatch(FOUND);
  expect(await settings.search("browsers", "aperture")).toMatch(FOUND);
  expect(await settings.search("coding", "jira")).toMatch(FOUND);
  expect(await settings.search("chats", "jira")).not.toMatch(FOUND);
});

it("needs all words, some of them from the names around", async () => {
  expect(foundIn(await settings.search("keychain", "keychain npm"))).toEqual(["loft/npm"]);
  expect(foundIn(await settings.search("keychain", "npm opus"))).toEqual([]);
});
