import { useShortcuts } from "@loft/client/commands/context";
import { useCommands } from "@loft/client/commands/offers";
import { aloneIn } from "@loft/client/projects/listed";
import { branchNow, knownNow } from "@loft/client/queries/together";
import { isAwaited } from "@loft/domain/Request";
import { useFork } from "@loft/plugin/client/effects";
import { isPhoneNow } from "@loft/ui/useIsPhone";
import { useRouter } from "@tanstack/react-router";
import type { RouterHistory } from "@tanstack/react-router";
import * as Effect from "effect/Effect";
import { useEffectEvent } from "react";

import { numberOf } from "#/components/frame/steps.ts";
import { canDo, isShown, isThreadInSight, turn } from "#/components/onboarding/commands.ts";
import { phoneStops, wideStops } from "#/components/onboarding/lookStops.ts";
import { begin, useBegun, useProgress } from "#/components/onboarding/progress.ts";
import { SPOTS } from "#/components/onboarding/spots.ts";
import { hide, runTour, until } from "#/components/onboarding/tour.ts";
import type { Joined } from "#/components/onboarding/tour.ts";
import { THREADS_PAGE } from "#/components/phone/wayBack.ts";
import { docks } from "#/dock/docks.ts";

const PAGE_COMES_WITHIN = "10 seconds";

/**
 * The page to look around on. To open a thread that nobody has read yet would count it as read, and one of several may have
 * no tab any more, as the person has closed it.
 */
function pageToShow(): string {
  const thread = knownNow().threads.findLast(({ id, projectId, unread }) => {
    const branch = branchNow(projectId);
    return !unread && branch !== undefined && aloneIn(branch)?.id === id;
  });
  return thread === undefined ? "/" : `/threads/${thread.id}`;
}

/** What the agent of a thread wants of the person, and a run that has failed. */
function needsOf(pathname: string): ReadonlyArray<string> {
  const { requests, threads } = knownNow();
  const thread = threads.find(({ id }) => pathname === `/threads/${id}`);
  return [
    ...requests.filter((one) => one.threadId === thread?.id && isAwaited(one)).map(({ id }) => id),
    ...(thread?.state === "failed" ? ["failed"] : []),
  ];
}

interface LookingAround {
  readonly history: RouterHistory;
  readonly searchKey: string | undefined;
  /** The setup, if it goes on from there. */
  readonly joined?: Joined;
}

/** Shows what is where in Loft. Once it is over, however it ends, all is as it was before. */
const lookAround = Effect.fn("lookAround")(function* ({ history, searchKey, joined }: LookingAround) {
  const isPhone = isPhoneNow();
  const isAtWork = joined !== undefined && history.location.pathname.startsWith(`${THREADS_PAGE}/`);

  const start = numberOf(history.location.state);
  const isHereAlready = isPhone ? history.location.pathname === THREADS_PAGE : isThreadInSight();
  const began = history.location.pathname;
  // What had waited before is no news.
  const old = new Set(isAtWork ? [] : needsOf(began));
  if (!isHereAlready && !isPhone && !isAtWork) {
    const page = pageToShow();
    history.push(page);
    const isThere = () => (page.startsWith("/threads/") ? isThreadInSight() : !canDo("files.toggle"));
    yield* Effect.timeoutOption(until(isThere), PAGE_COMES_WITHIN);
  }

  const pathname = isPhone ? THREADS_PAGE : history.location.pathname;
  const project = docks.store.getState().shown;
  const hasSidebar = isShown("sidebar.toggle");
  const hasTabs = !isPhone && isThreadInSight();
  const hasFiles = SPOTS.filesTab.isDrawn();
  const isLeft = () => !isPhone && docks.store.getState().shown !== project;

  const putBack = Effect.gen(function* () {
    yield* turn("sidebar.toggle", hasSidebar);
    // The person has gone on from there, and is not brought back.
    if (isLeft()) {
      return;
    }
    if (hasTabs && !hasFiles) {
      yield* turn("files.toggle", false);
    }
    const at = history.location;
    const steps = numberOf(at.state) - start;
    // With a tab in front that is no thread, the address is that of the project.
    if (!isHereAlready && steps > 0 && (at.pathname === pathname || at.pathname.startsWith("/projects/"))) {
      history.go(-steps);
    }
  });

  const stops = isPhone
    ? phoneStops({
        isAtWork,
        opensPage: !isHereAlready,
        go: Effect.sync(() => {
          if (history.location.pathname !== THREADS_PAGE) {
            history.push(THREADS_PAGE);
          }
        }),
        // The thread itself counts too, as it may ask for something.
        isAt: () => [THREADS_PAGE, began].includes(history.location.pathname),
      })
    : wideStops({ isAtWork, hasTabs, hasFiles, searchKey });
  yield* runTour({
    stops: () => stops,
    ...(joined && { joined }),
    needs: () => needsOf(began).filter((one) => !old.has(one)),
  }).pipe(Effect.raceFirst(until(isLeft)), Effect.ensuring(putBack));
});

/**
 * Has it begin from the menu, from the list of commands, or as it is offered after a setup from before, which is once.
 * Answers how the setup goes on with it.
 */
export function useLookAround(): (joined: Joined) => Effect.Effect<void> {
  const [progress, keep] = useProgress();
  const from = useBegun();
  const { history } = useRouter();
  const { labelOf } = useShortcuts();
  const searchKey = labelOf("search.open");
  const isBegun = from === "look";

  const takeOffer = useEffectEvent(() => {
    if (progress === "look") {
      keep("done");
    }
  });
  useFork(() => {
    if (!isBegun) {
      return undefined;
    }
    takeOffer();
    return lookAround({ history, searchKey }).pipe(
      Effect.ensuring(hide),
      Effect.map(() => {
        begin(undefined);
      }),
    );
  }, [isBegun, history, searchKey]);

  useCommands({
    "tour.look":
      from === undefined
        ? () => {
            begin("look");
          }
        : undefined,
  });
  return (joined) => lookAround({ history, searchKey, joined });
}
