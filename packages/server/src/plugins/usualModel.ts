import { ask } from "@loft/database/Store";
import { Rejected } from "@loft/domain/error";
import { defaultChoice, modelOption } from "@loft/domain/Settings";
import { profileIn } from "@loft/domain/whoRuns";
import * as Effect from "effect/Effect";

import { Profiles } from "../profiles/Profiles.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import { makeSettingsAt } from "./settingsAt.ts";
import type { SettledAt } from "./settingsAt.ts";

/**
 * What the app shows as chosen for a new thread: what settings say, for this option of a plugin first, or else what the
 * person had last.
 */
export const makeUsualModel = Effect.fn("makeUsualModel")(function* () {
  const settingsAt = yield* makeSettingsAt();
  const profiles = yield* Profiles;
  const threadStore = yield* ThreadStore;
  return Effect.fnUntraced(function* (at: SettledAt, option?: string) {
    const settings = yield* settingsAt(at);
    const available = new Set((yield* profiles.list).filter((one) => profileIn(settings, one)).map((one) => one.id));
    for (const said of [option === undefined ? undefined : modelOption(settings, option), settings.model]) {
      if (said !== undefined && (typeof said.value === "string" || available.has(said.value.profile))) {
        return defaultChoice(settings, said.value);
      }
    }
    const last = (yield* ask(threadStore.list)).find(
      ({ parent, profile }) =>
        parent === null && (profile === undefined || profile.id === null || available.has(profile.id)),
    );
    if (last === undefined) {
      return yield* new Rejected({
        reason: { _tag: "Invalid" },
        detail: "No default model is set. Choose one for new threads in Settings.",
      });
    }
    const { profile, model, effort } = last;
    return profile === undefined || profile.id === null
      ? { model, effort }
      : { model: { profile: profile.id }, effort: null };
  });
});
