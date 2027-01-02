import { presets as effectPresets, strict as effectStrict } from "@effect/tsgo/oxlint-presets";
import loft from "@loft/lint";
import { defineConfig } from "vite-plus";

import { textOfScripts } from "./packages/plugin-build/src/textOfScripts.ts";
import { compiled } from "./packages/web/build/compiled.ts";
import { sources } from "./packages/web/build/sources.ts";

// Generic lint categories must not opt into Effect diagnostics beyond its strict preset.
const effectRules = {
  ...Object.fromEntries(
    Object.values(effectPresets).flatMap((preset) =>
      Object.keys(preset.rules ?? {}).map((name) => [name, "off"] as const),
    ),
  ),
  ...effectStrict.rules,
};

/** What is only for tests, whatever it lies beside. */
const tests = ["{packages,plugins}/*/test/**", "**/*.test.{ts,tsx}", "{packages,plugins}/*/src/**/[A-Z]*Test.ts"];

// From the registry of coss ui (THIRD_PARTY_NOTICES.json), and close to it.
const fromRegistry = [
  "packages/ui/src/base/{badge,button,input,input-group,label,menu,popover,scroll-area,spinner,switch,textarea,toggle}.tsx",
];

const TESTS = "{packages,plugins}/*/{src,test}/**/*.test.{ts,tsx}";
/** Their modules keep what the app is at. */
const WITH_STATE = ["client", "ui", "web"].map((name) => TESTS.replace("{packages,plugins}/*", `packages/${name}`));
const WITH_PAGE = "packages/{desktop,web}/test/**/*.page.test.{ts,tsx}";
/** They add the Claude plugin as a person does. */
const WITH_CLAUDE =
  "packages/server/test/{claudeApart,claudeServer,killedInAnswer,killedScripts,quietRestart,twoProcesses}.test.ts";

export default defineConfig({
  // For the tests; the app has a configuration of its own.
  plugins: [compiled(), sources(), textOfScripts()],
  fmt: {
    printWidth: 120,
    // changesets writes the changelog in its own style.
    ignorePatterns: [
      "**/dist/**",
      "pnpm-lock.yaml",
      "**/CHANGELOG.md",
      // `cargo about` writes the one by the other, and CI compares it.
      "crates/*/THIRD_PARTY_NOTICES.json",
      "crates/*/about.hbs",
      // `pnpm protocol` writes it.
      "crates/microsandbox/protocol.json",
      // A script writes it, with a line for each service.
      "plugins/models-dev/src/server/snapshot.json",
    ],
  },
  lint: {
    extends: [{ ...effectStrict, rules: effectRules }],
    plugins: ["typescript", "unicorn", "oxc", "import", "node", "promise", "react", "jsx-a11y", "vitest"],
    jsPlugins: ["@loft/lint"],
    options: { typeAware: true, typeCheck: true, denyWarnings: true, reportUnusedDisableDirectives: "error" },
    categories: { correctness: "error", suspicious: "error", perf: "error" },
    ignorePatterns: ["**/dist/**", ...fromRegistry],
    rules: {
      // Rules of Effect beyond its strict preset, for tests too.
      "effecttsgo/for-loop-push-to-for-each": "error",
      "effecttsgo/global-console": "error",
      "effecttsgo/missing-effect-service-dependency": "error",
      "effecttsgo/nested-effect-gen-yield": "error",
      "effecttsgo/prefer-schema-tagged-error": "error",
      "effecttsgo/prefer-schema-type-property": "error",
      "effecttsgo/unsafe-effect-type-assertion": "error",
      // Most of Effect that Loft is built on is unstable. Its version is exact, and the types say what a new one breaks.
      "effecttsgo/unstable-api-usage": "off",
      curly: ["error", "all"],
      // All of them: each says itself where it holds.
      ...Object.fromEntries(Object.keys(loft.rules).map((name) => [`loft/${name}`, "error"] as const)),
      eqeqeq: ["error", "always"],
      "import/no-cycle": "error",
      "import/no-duplicates": "error",
      "no-underscore-dangle": ["error", { allow: ["_tag", "_meta"] }],
      "import/no-unassigned-import": ["error", { allow: ["**/*.css", "@wterm/dom/css", "reflect-metadata"] }],
      // The message field is what the app is opened for.
      "jsx-a11y/no-autofocus": "off",
      // Native options and radios hold only text.
      "jsx-a11y/prefer-tag-over-role": "off",
      // Reports `Effect.catch` as a promise's.
      "promise/valid-params": "off",
      "react/react-in-jsx-scope": "off",
      // The system draws it: late, white in the dark, and over menus.
      "react/forbid-dom-props": [
        "error",
        {
          forbid: [
            { propName: "title", message: "Say it with `Tip` of @loft/ui/Tip, or the `title` of a shared part." },
          ],
        },
      ],
      // Render props are called, not mounted.
      "react/no-unstable-nested-components": ["error", { allowAsProps: true }],
      // The React Compiler passes over what breaks one of these, and `compiler.test.ts` fails.
      "react/capitalized-calls": "error",
      "react/exhaustive-effect-dependencies": "error",
      // The one above knows only the effects of React.
      "react/exhaustive-deps": ["error", { additionalHooks: "^(?:useFork|useStream)$" }],
      "react/globals": "error",
      "react/hooks": "error",
      "react/immutability": "error",
      "react/memo-dependencies": "error",
      "react/preserve-manual-memoization": "error",
      "react/purity": "error",
      "react/refs": "error",
      "react/set-state-in-effect": "error",
      "react/set-state-in-render": "error",
      "react/static-components": "error",
      "react/unsupported-syntax": "error",
      // It would have a value of a context remembered by hand.
      "react/jsx-no-constructed-context-values": "off",
      // Reports exhaustive switches; `noImplicitReturns` and `switch-exhaustiveness-check` cover the real cases.
      "typescript/consistent-return": "off",
      // Every assertion says why it holds in a `SAFETY` comment instead.
      "typescript/no-unsafe-type-assertion": "off",
      // `Promise.all` takes effects too, and none of them is run.
      "typescript/await-thenable": "error",
      "typescript/consistent-type-imports": ["error", { fixStyle: "separate-type-imports" }],
      "typescript/no-explicit-any": "error",
      "typescript/no-floating-promises": "error",
      "typescript/no-non-null-assertion": "error",
      "typescript/no-unnecessary-condition": "error",
      "typescript/switch-exhaustiveness-check": "error",
      // Those of `@effect/vitest`.
      "vitest/no-standalone-expect": [
        "error",
        {
          additionalTestBlockFunctions: [
            "it.effect",
            "it.effect.each",
            "it.effect.skipIf",
            "it.live",
            "it.live.each",
            "it.live.skipIf",
            "it.prop",
            "it.effect.prop",
            // What several tests expect.
            "Effect.fnUntraced",
          ],
        },
      ],
    },
    overrides: [
      {
        files: ["{packages,plugins}/*/{src,build,pages,scripts,worker}/**"],
        excludeFiles: tests,
        rules: {
          "effecttsgo/any-unknown-in-error-context": "error",
          "effecttsgo/crypto-random-uuid-in-effect": "error",
          "effecttsgo/extends-native-error": "error",
          "effecttsgo/global-console-in-effect": "error",
          "effecttsgo/global-date-in-effect": "error",
          "effecttsgo/global-fetch-in-effect": "error",
          "effecttsgo/global-json-in-effect": "error",
          "effecttsgo/global-random-in-effect": "error",
          "effecttsgo/global-timers-in-effect": "error",
          "effecttsgo/instance-of-schema": "error",
          "effecttsgo/new-promise": "error",
          "effecttsgo/process-env-in-effect": "error",
          "effecttsgo/promise-all-in-effect": "error",
          "effecttsgo/promise-race-in-effect": "error",
        },
      },
      {
        // What runs in Node, where all that a program does is an Effect. React and its queries want promises.
        files: ["{packages,plugins}/*/{src,build,scripts}/**"],
        excludeFiles: [
          "packages/{client,ui,web}/src/**",
          "packages/plugin/src/{client,kit,web}/**",
          "plugins/*/src/{client,web}/**",
          "**/*.tsx",
          ...tests,
        ],
        rules: {
          "effecttsgo/async-function": "error",
          "effecttsgo/crypto-random-uuid": "error",
          "effecttsgo/global-date": "error",
          "effecttsgo/global-fetch": "error",
          "effecttsgo/global-json": "error",
          "effecttsgo/global-random": "error",
          "effecttsgo/global-timers": "error",
          "effecttsgo/process-env": "error",
        },
      },
      {
        files: ["{packages,plugins}/*/src/testing/**"],
        rules: { "effecttsgo/crypto-random-uuid": "off" },
      },
      {
        files: tests,
        rules: { "effecttsgo/async-function": "error", "effecttsgo/new-promise": "error" },
      },
      {
        // A promise may be handed on there, as to React and its queries. Who waits for one does so in an effect.
        files: [
          "packages/{client,ui,web}/src/**",
          "packages/plugin/src/{client,kit,web}/**",
          "plugins/*/src/{client,web}/**",
        ],
        excludeFiles: tests,
        rules: {
          "effecttsgo/async-function": "error",
          // An effect that a callback answers with, and nobody takes, does nothing. With braces around it, lint sees that.
          "typescript/strict-void-return": "error",
        },
      },
      {
        // React and its queries want promises.
        files: ["packages/{client,web}/{src,test}/**/*.{ts,tsx}"],
        rules: { "effecttsgo/new-promise": "off" },
      },
      {
        // They wait for those as React does.
        files: ["packages/{client,web}/**/*.test.{ts,tsx}", "packages/web/test/**"],
        rules: { "effecttsgo/async-function": "off" },
      },
      {
        // They wait for React, the page and the browser, each in one line with `await`.
        files: ["packages/web/test/**"],
        rules: { "loft/tests-are-effects": "off" },
      },
      {
        // Steps of a scenario run one after another.
        files: [...tests, "{packages,plugins}/*/src/testing/**"],
        rules: { "no-await-in-loop": "off" },
      },
      {
        // An Effect program from its entry on: what Electron promises and tells without a type stays in the services
        // over it, so there is nothing here to write such a type for.
        files: ["packages/desktop/src/**"],
        excludeFiles: tests,
        rules: {
          "promise/prefer-await-to-then": "error",
          "typescript/no-restricted-types": [
            "error",
            {
              types: {
                unknown: "Give it its type, or decode it with a Schema of the contract.",
                Promise: "Make it an Effect in the service over Electron.",
              },
            },
          ],
        },
      },
      {
        // Their texts run in a page or in the sandbox, where there is no Effect, and all they need is within each function.
        files: [
          "packages/server/src/scripts/sandbox/*.ts",
          "packages/web/page/*.ts",
          "plugins/aperture/src/server/page/{commonKind,inFrames,loginFields}.ts",
        ],
        rules: {
          "unicorn/consistent-function-scoping": "off",
          "no-await-in-loop": "off",
          "effecttsgo/async-function": "off",
          "effecttsgo/global-date": "off",
          "effecttsgo/global-json": "off",
          "effecttsgo/global-timers": "off",
        },
      },
    ],
  },
  test: {
    projects: [
      // Most of what a file of tests takes is to load the code. So many of them share a process and what it has loaded:
      // no module has a state of its own, and none of a test starts anything as it is loaded.
      {
        extends: true,
        test: {
          name: "loft",
          include: [TESTS],
          exclude: [...WITH_STATE, WITH_PAGE, WITH_CLAUDE],
          isolate: false,
        },
      },
      {
        extends: true,
        test: {
          name: "claude",
          include: [WITH_CLAUDE],
          isolate: false,
          globalSetup: ["packages/server/test/support/kits/buildClaude.ts"],
        },
      },
      { extends: true, test: { name: "app", include: WITH_STATE, exclude: [WITH_PAGE] } },
      // Libraries look for a page as they are loaded, so it is there before all else. It takes a moment to make.
      { extends: true, test: { name: "page", include: [WITH_PAGE], setupFiles: ["packages/web/test/page.ts"] } },
    ],
    testTimeout: 30_000,
    // Here, as the option of the command line does not reach the projects.
    hookTimeout: 60_000,
    tags: [
      { name: "slow", description: "Runs each night, before a release, and with `pnpm test:all`" },
      {
        name: "database",
        description: "Starts a database or a whole Loft: runs on PostgreSQL, for master and by hand",
      },
    ],
    // The first says what a test waited for when its time is over.
    setupFiles: [
      "packages/domain/test/endWaits.ts",
      "packages/domain/test/setBack.ts",
      "packages/domain/test/hiddenValues.ts",
    ],
    // Style sheets are empty in tests, but for one that a test wears, and those that one reads as text.
    css: { include: [/theme\.css/, /\.css\?raw/] },
  },
});
