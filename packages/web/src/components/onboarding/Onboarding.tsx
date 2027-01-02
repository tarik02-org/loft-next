import { startedHere } from "@loft/client/drafts/starting";
import { useFork } from "@loft/plugin/client/effects";
import { DialogPresence } from "@loft/ui/dialogs";
import { makeSpotlightPlace } from "@loft/ui/spotlightPlace";
import { useIsPhone } from "@loft/ui/useIsPhone";
import { useLocation, useSearch } from "@tanstack/react-router";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { useEffect, useEffectEvent } from "react";

import { countStops } from "#/components/onboarding/lookStops.ts";
import { PluginsModal } from "#/components/onboarding/PluginsModal.tsx";
import type { Progress } from "#/components/onboarding/progress.ts";
import { SetupStop, begin, isThereNow, useBegun, useProgress, wasGoing } from "#/components/onboarding/progress.ts";
import { Tour } from "#/components/onboarding/Tour.tsx";
import { hide, runTour, until } from "#/components/onboarding/tour.ts";
import type { Joined, Stop } from "#/components/onboarding/tour.ts";
import { useIsFreshLoft } from "#/components/onboarding/useIsFreshLoft.ts";
import { useLookAround } from "#/components/onboarding/useLookAround.ts";
import { useSetupStops } from "#/components/onboarding/useSetupStops.ts";
import { THREADS_PAGE } from "#/components/phone/wayBack.ts";
import { useArePluginsHere } from "#/plugins/plugins.ts";

/** Whether the app shows one of the pages that it begins with, and nothing over it. */
function useIsAtStart(): boolean {
  const path = useLocation({ select: ({ pathname }) => pathname });
  const { settings, projectSettings } = useSearch({ strict: false });
  return [path === "/" || path === THREADS_PAGE, settings === undefined, projectSettings === undefined].every(Boolean);
}

const isSetupStop = Schema.is(SetupStop);

interface SettingUp {
  readonly from: SetupStop;
  readonly stops: () => ReadonlyArray<Stop<SetupStop>>;
  readonly stopsAfter: number;
  readonly keep: (progress: Progress) => void;
  readonly look: (joined: Joined) => Effect.Effect<void>;
}

/** Goes through the setup, and on from there to look around. */
const setUp = Effect.fn("setUp")(function* ({ from, stops, stopsAfter, keep, look }: SettingUp) {
  const drawnAt = makeSpotlightPlace();
  const { last: before } = startedHere.getState();
  // Whoever skips the rest while the thread is opened has done it all the same.
  const keepStarted = until(() => startedHere.getState().last !== before).pipe(
    Effect.map(() => {
      keep("done");
    }),
    Effect.andThen(Effect.never),
  );
  const end = yield* runTour({
    stops,
    from,
    isThere: isThereNow(),
    before: "Plugins",
    joined: { stopsBefore: 0, drawnAt },
    stopsAfter,
    onStop: keep,
  }).pipe(Effect.raceFirst(keepStarted));
  if (end === "done") {
    keep("done");
    yield* look({ stopsBefore: stops().length, drawnAt });
  }
  begin(end === "before" ? "plugins" : undefined);
}, Effect.ensuring(hide));

/** Leads through what a new Loft needs, its plugins first, and shows what is where to whoever wants to see it. */
export function Onboarding() {
  const [progress, keep] = useProgress();
  const from = useBegun();
  const isFresh = useIsFreshLoft();
  const isAtStart = useIsAtStart();
  const stops = useSetupStops();
  const look = useLookAround();
  const isPhone = useIsPhone();
  const arePluginsHere = useArePluginsHere();

  const isPicking = from === "plugins" || (from === undefined && progress === "new" && isFresh && isAtStart);
  const stopsNow = useEffectEvent(() => stops);
  const keepNow = useEffectEvent(keep);
  const lookNow = useEffectEvent((joined: Joined) => look(joined));
  const stopsAfter = useEffectEvent(() => countStops(isPhone));

  const goOn = useEffectEvent(() => {
    if (from === undefined && wasGoing()) {
      const isThere = stops.find(({ id }) => id === progress)?.isAt?.() === true;
      begin(isThere ? progress : undefined, isThere);
    }
  });
  useEffect(() => {
    if (arePluginsHere) {
      goOn();
    }
  }, [arePluginsHere]);

  useFork(
    () =>
      from === undefined || !isSetupStop(from)
        ? undefined
        : setUp({ from, stops: stopsNow, stopsAfter: stopsAfter(), keep: keepNow, look: lookNow }),
    [from],
  );

  return (
    <>
      <Tour />
      <DialogPresence>
        {isPicking ? (
          <PluginsModal
            onSkip={() => {
              keep("plugins");
              begin(undefined);
            }}
            onStart={() => {
              begin("models");
            }}
          />
        ) : undefined}
      </DialogPresence>
    </>
  );
}
