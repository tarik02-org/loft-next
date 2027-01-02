import { defineRule } from "vite-plus/lint/plugins";

import { fileOf, isForTests, onImports, targetOf } from "./imports.ts";

/**
 * The folders of `src` from the ground up. Each may take values only from layers below its own, also those that are
 * loaded later, so there is no circle, and each can be understood and tested with what is below it. Types are free.
 */
type Layers = ReadonlyArray<ReadonlyArray<string>>;

const SERVER: Layers = [
  ["cluster", "registry", "site"],
  ["agents", "catalog", "changes", "history", "secrets", "themes"],
  ["auth", "database", "drafts", "projections", "projects", "scripts", "search", "telemetry", "views"],
  ["credentials", "equipment", "references", "rpc"],
  ["blobs", "environments", "git", "providers"],
  ["images", "repositories"],
  ["machines"],
  ["folders"],
  ["files", "ssh", "terminals", "vitals"],
  ["context", "shell", "storages"],
  ["engines"],
  ["profiles"],
  ["asking"],
  ["threads"],
  ["access", "speech", "starting", "updates", "usage"],
  ["notifications"],
  ["mcp"],
  ["commandFiles", "events", "skills"],
  ["plugins"],
  ["agent", "keychain"],
  // What a person does that takes work in many folders.
  ["actions"],
  // What programs outside may do of it.
  ["outside"],
  // `binary` and `launcher` are programs of their own, which start the server. `adapters` is what the machine does for services of ours:
  // only what starts the server, or a test, takes one of those.
  // `service` has the system start it on somebody's own computer.
  ["service"],
  ["adapters", "binary", "http", "launcher"],
];
/** All that is drawn is in `components`, so nothing else goes by how something looks. */
const WEB: Layers = [
  ["commands", "host", "telemetry"],
  ["connection"],
  ["plugins"],
  ["queries"],
  ["appearance", "dock", "message", "start"],
  ["components"],
];
const CLIENT: Layers = [
  ["appearance", "commands", "tabs", "telemetry", "unsaved"],
  ["connection", "models"],
  ["equipment", "plugins", "settings", "timeline", "waking"],
  ["context", "projects", "requests"],
  ["programs", "queries", "search"],
  ["files"],
  ["choosing", "folders", "message", "thread", "views"],
  ["answering", "conversation", "drafts", "glance", "notices", "speech"],
  ["auth", "finding"],
  ["testing"],
];

const PACKAGES: ReadonlyMap<string, Layers> = new Map([
  ["server", SERVER],
  ["web", WEB],
  ["client", CLIENT],
]);
/** What answers requests of the server, in any folder, and what starts it or the app, stands above all. */
const ABOVE_ALL =
  /^server\/src\/(?:[^/]+|.+\/(?:rpcs|routes|api)\.ts)$|^(?:web|client)\/src\/(?:(?:main|app)\.tsx|env\.d\.ts)$/;
/** In the app, these say nothing of what a file is about. */
const NOWHERE = /^(?:web|client)\/src\/(?:components\/)?[^/]+$/;

export const layers = defineRule({
  create(context) {
    const file = fileOf(context).replace(/^packages\//, "");
    const [, name = "", own = ""] = /^([^/]+)\/src\/([^/]+)/.exec(file) ?? [];
    const folders = PACKAGES.get(name);
    if (folders === undefined || ABOVE_ALL.test(file) || isForTests(fileOf(context))) {
      return {};
    }
    const layerOf = (folder: string) => folders.findIndex((layer) => layer.includes(folder));
    const root = `${name}/src/`;
    return {
      Program(node) {
        if (NOWHERE.test(file)) {
          context.report({
            node,
            message: "Put it into the one folder that uses it, or into the folder of its subject.",
          });
        } else if (layerOf(own) === -1) {
          context.report({ node, message: `Say in packages/lint/src/layers.ts which layer \`${own}\` is in.` });
        }
      },
      ...onImports(({ node, from, isOfTypes }) => {
        const target = from.startsWith("#/") ? root + from.slice(2) : from.startsWith(".") ? targetOf(file, from) : "";
        const [folder = "", ...within] = target.startsWith(root) ? target.slice(root.length).split("/") : [];
        if (isOfTypes || within.length === 0 || folder === own || layerOf(folder) < layerOf(own)) {
          return;
        }
        context.report({
          node,
          message: `\`${own}\` is not above \`${folder}\` in packages/lint/src/layers.ts. Move what is needed down, or this up; or let \`${folder}\` be told, and listen to it from above.`,
        });
      }),
    };
  },
});
