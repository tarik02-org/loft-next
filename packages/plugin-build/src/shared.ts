import { CONTRACT, EFFECT, PLATFORM } from "@loft/plugin/contract";
import plugin from "../../plugin/package.json" with { type: "json" };

/** What the server shares of a package: `./server/Tools` is `@loft/plugin/server/Tools`. */
const exported = ({ name, exports }: { readonly name: string; readonly exports: object }, isShared: RegExp) =>
  Object.keys(exports).flatMap((path) => (isShared.test(path) ? [`${name}${path.slice(1)}`] : []));

/** Nothing of a plugin's half in the server is drawn. */
const { ui: _drawn, ...inServer } = CONTRACT;
/** It brings along a library that only the app needs. */
const ONLY_IN_APP = new Set(["@loft/domain/treeOrder"]);

/** Libraries that have something in common for the whole page, so that two of them would not know of each other. */
const LIBRARIES = ["react", "react/jsx-runtime", "@tanstack/react-query"];

/** What libraries that are made for Effect take beside that. A plugin does not import it itself: `EFFECT` has what is for it. */
const FOR_LIBRARIES = [
  "ByteSize",
  "ConfigProvider",
  "Data",
  "Pipeable",
  "Record",
  "Ref",
  "References",
  "SchemaAST",
  "Tracer",
  "Utils",
  "crypto/Mac",
  "http-api/HttpApi",
  "http-api/HttpApiClient",
  "http-api/HttpApiEndpoint",
  "http-api/HttpApiGroup",
  "http-api/HttpApiMiddleware",
  "http-api/HttpApiSchema",
  "http-api/HttpApiSecurity",
  "http-api/OpenApi",
  "http/FetchHttpClient",
  "http/HttpBody",
  "http/HttpIncomingMessage",
  "http/HttpRouter",
  "http/Url",
  "http/UrlParams",
];

/** The same in the app. */
const FOR_LIBRARIES_IN_APP = [
  "Cause",
  "Clock",
  "FiberSet",
  "ManagedRuntime",
  "Queue",
  "http/FetchHttpClient",
  "http/HttpClient",
  "http/HttpClientResponse",
];

/** It starts a thread from a file beside its code, and looks for a package with the program in it. Loft's bundle has both. */
const PICTURES = "@earendil-works/pi-durable/images/pi-images/node";

/** The same for a plugin's half in the app. All else that it imports, such as icons, it brings along. */
export const SHARED_IN_APP: ReadonlyArray<string> = [
  ...LIBRARIES,
  ...[...EFFECT.everywhere, ...FOR_LIBRARIES_IN_APP].map((name) => `effect/${name}`),
  ...(["domain", "ui", "utils"] as const).flatMap((name) =>
    // What is over Node is only for the server. In a page it breaks as it loads, and all of the app with it.
    CONTRACT[name]
      .filter((module) => !module.startsWith("adapters/") && module !== "ChildProcessUtils")
      .map((module) => `@loft/${name}/${module}`),
  ),
  ...exported(plugin, /^\.\/(?:[A-Z]\w*|statuses|(?:client|web|kit)\/.+)$/),
];

/** What the app has of these in one module, as it has them on its first page in any case. */
export const SHARED_MODULE = "@loft/shared";
/** What the app loads later itself, or only for plugins: each comes by its own name. */
const LATER = new Set([
  "effect/FiberSet",
  "effect/ManagedRuntime",
  "@loft/domain/codeAnchor",
  "@loft/domain/editable",
  "@loft/domain/fileTree",
  "@loft/domain/messageTags",
  "@loft/domain/Passkey",
  "@loft/domain/quietEnd",
  "@loft/domain/sinceSummary",
  "@loft/domain/treeOrder",
  "@loft/ui/anchor",
  "@loft/ui/AnchoredScroll",
  "@loft/ui/CodeEditor",
  "@loft/ui/CodePiece",
  "@loft/ui/EditDiff",
  "@loft/ui/FileView",
  "@loft/ui/FilesHead",
  "@loft/ui/FindBar",
  "@loft/ui/Markdown",
  "@loft/ui/movingTitle",
  "@loft/ui/patch",
  "@loft/ui/PlacesTree",
  "@loft/ui/radios",
  "@loft/ui/rowUnder",
  "@loft/ui/segments",
  "@loft/ui/TerminalText",
  "@loft/ui/TextDiff",
  "@loft/utils/keepLooking",
  "@loft/utils/Pause",
  "@loft/utils/Slug",
  "@loft/utils/TestPath",
  "@loft/plugin/client/Carried",
  "@loft/plugin/client/changesView",
  "@loft/plugin/client/lineComments",
  "@loft/plugin/kit/ChangesLooks",
  "@loft/plugin/kit/ChangesPane",
  "@loft/plugin/kit/changesView",
  "@loft/plugin/kit/Editing",
  "@loft/plugin/kit/find",
  "@loft/plugin/kit/FindRow",
  "@loft/plugin/kit/lineComments",
  "@loft/plugin/kit/useFindOnPage",
  "@loft/plugin/client/Capture",
  "@loft/plugin/web/Choice",
  "@loft/plugin/web/Handover",
  "@loft/plugin/web/ownKeys",
  "@loft/plugin/web/SettingsPage",
  "@loft/plugin/web/Suggested",
]);
export const AT_ONCE: ReadonlySet<string> = new Set(SHARED_IN_APP.filter((name) => !LATER.has(name)));

/**
 * The modules that a plugin which was built apart gets from the server, as there may be only one of each: what both know
 * by a tag or a class has to be the same. What plugins have for each other in their `contract/` each brings along itself.
 */
export const SHARED: ReadonlyArray<string> = [
  ...[...EFFECT.everywhere, ...EFFECT.server, ...FOR_LIBRARIES].map((name) => `effect/${name}`),
  ...PLATFORM.map((name) => `@effect/platform-node/${name}`),
  ...Object.entries(inServer)
    .flatMap(([name, modules]) => modules.map((module) => `@loft/${name}/${module}`))
    .filter((module) => !ONLY_IN_APP.has(module)),
  ...exported(plugin, /^\.\/(?:[A-Z]\w*|statuses|server\/.+)$/),
  PICTURES,
];
