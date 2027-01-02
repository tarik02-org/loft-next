import { defineRule } from "vite-plus/lint/plugins";

import { fileOf, isForTests } from "./imports.ts";

const IN_APP = /^packages\/(?:(?:client|ui|web)\/src|desktop\/pages)\//;

/** The files that run effects themselves, each with why nobody can do it for them. */
const RUNS: ReadonlyMap<string, string> = new Map([
  ["packages/client/src/appearance/store.ts", "it saves what was changed also once nobody has it open"],
  ["packages/client/src/connection/bytes.ts", "one client for the page, made as it is loaded"],
  ["packages/client/src/connection/client.ts", "one client for the page, whose queries want promises"],
  ["packages/client/src/connection/kept.ts", "one storage for the page, made as it is loaded"],
  ["packages/client/src/connection/place.ts", "the protocol says by a plain call what it cannot read"],
  ["packages/client/src/connection/rpc.ts", "one connection for the page, made as it is loaded"],
  [
    "packages/client/src/connection/socket.ts",
    "a WebSocket is made by a plain function, with the place that is known then",
  ],
  ["packages/client/src/finding/hovering.ts", "its timers are of a store that no component has"],
  ["packages/client/src/message/composers.ts", "a field is there and goes by plain calls"],
  ["packages/client/src/message/uploads.ts", "a file goes on wherever the person is by then"],
  ["packages/client/src/queries/projects.ts", "tabs are often arranged last as their page closes"],
  ["packages/client/src/speech/dictations.ts", "what somebody said is written down wherever they are by then"],
  ["packages/client/src/speech/dictationsHere.ts", "one store for the page, made as it is loaded"],
  ["packages/client/src/unsaved/unsaved.ts", "it is asked by the router and by a window that closes"],
  ["packages/client/src/views/ownedViews.ts", "a store is opened by plain calls, also of plugins"],
  ["packages/client/src/views/saveQueue.ts", "it saves the rest once nobody has the store open"],
  ["packages/ui/src/base/copying.ts", "a browser copies only within the press"],
  ["packages/ui/src/changes/wholeFiles.ts", "the view of changes wants a promise"],
  ["packages/ui/src/page/pictures.ts", "a browser copies only within the press"],
  ["packages/ui/src/text/drawDiagram.ts", "one that was drawn before is there before the page is painted"],
  ["packages/ui/src/trouble/later.ts", "React waits for a part by its promise"],
  ["packages/web/src/connection/alone.ts", "a browser holds a lock for as long as a promise lasts"],
  ["packages/web/src/connection/upgrade.ts", "the first files and the protocol tell it by plain calls"],
]);

/** The app has one runtime. An effect that something else runs has none of its services, and nobody ends it. */
export const runsByName = defineRule({
  create(context) {
    const file = fileOf(context);
    if (!IN_APP.test(file) || isForTests(file) || RUNS.has(file)) {
      return {};
    }
    return {
      MemberExpression(node) {
        const { object, property } = node;
        if (
          object.type === "Identifier" &&
          object.name === "Effect" &&
          property.type === "Identifier" &&
          /^run(?:Callback|Fork|Promise|Sync)/.test(property.name)
        ) {
          context.report({
            node,
            message:
              "Give it to the app's runtime: `useFork` while a component is there, `useStart` for what a person starts, or the scope of `openApp`. A query takes it by `ask`. Where none of them can, name the file in `packages/lint/src/runsByName.ts`, with the reason.",
          });
        }
      },
    };
  },
});
