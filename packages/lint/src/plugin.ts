import { definePlugin } from "vite-plus/lint/plugins";

import { addressesByUrlPath } from "./addressesByUrlPath.ts";
import { clientDrawsNothing } from "./clientDrawsNothing.ts";
import { contractKeepsNothing } from "./contractKeepsNothing.ts";
import { errorsByName } from "./errorsByName.ts";
import { globals } from "./globals.ts";
import { helpersAreCalled } from "./helpersAreCalled.ts";
import { intlEverywhere } from "./intlEverywhere.ts";
import { layers } from "./layers.ts";
import { makersByFn } from "./makersByFn.ts";
import { migrationByItself } from "./migrationByItself.ts";
import { nodeInAdapters } from "./nodeInAdapters.ts";
import { packageByName } from "./packageByName.ts";
import { pluginContract } from "./pluginContract.ts";
import { pluginsByEffect } from "./pluginsByEffect.ts";
import { runsByName } from "./runsByName.ts";
import { schemaOnce } from "./schemaOnce.ts";
import { sdkInItsPlace } from "./sdkInItsPlace.ts";
import { servicesByName } from "./servicesByName.ts";
import { sharedIntervals } from "./sharedIntervals.ts";
import { castOnce, typedRows, wholeIds } from "./statements.ts";
import { statusesByMatch } from "./statusesByMatch.ts";
import { suppressionSaysWhy } from "./suppressionSaysWhy.ts";
import { testsAreEffects } from "./testsAreEffects.ts";
import { testsWait } from "./testsWait.ts";
import { timeFromClock } from "./timeFromClock.ts";
import { typedBoundaries } from "./typedBoundaries.ts";
import { uiByItself } from "./uiByItself.ts";
import { voidOfPromises } from "./voidOfPromises.ts";

export default definePlugin({
  meta: { name: "loft" },
  rules: {
    "addresses-by-url-path": addressesByUrlPath,
    "cast-once": castOnce,
    "client-draws-nothing": clientDrawsNothing,
    "contract-keeps-nothing": contractKeepsNothing,
    "errors-by-name": errorsByName,
    globals,
    "helpers-are-called": helpersAreCalled,
    "intl-everywhere": intlEverywhere,
    layers,
    "makers-by-fn": makersByFn,
    "migration-by-itself": migrationByItself,
    "node-in-adapters": nodeInAdapters,
    "package-by-name": packageByName,
    "plugin-contract": pluginContract,
    "plugins-by-effect": pluginsByEffect,
    "runs-by-name": runsByName,
    "schema-once": schemaOnce,
    "sdk-in-its-place": sdkInItsPlace,
    "services-by-name": servicesByName,
    "shared-intervals": sharedIntervals,
    "statuses-by-match": statusesByMatch,
    "suppression-says-why": suppressionSaysWhy,
    "tests-are-effects": testsAreEffects,
    "tests-wait": testsWait,
    "time-from-clock": timeFromClock,
    "typed-rows": typedRows,
    "typed-boundaries": typedBoundaries,
    "ui-by-itself": uiByItself,
    "void-of-promises": voidOfPromises,
    "whole-ids": wholeIds,
  },
});
