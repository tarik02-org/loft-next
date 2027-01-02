import { useOfWork } from "@loft/client/queries/together";
import { waitingIn } from "@loft/client/projects/waiting";
import { ButtonDot } from "@loft/ui/ButtonDot";
import { Button } from "@loft/ui/button";
import { atStart } from "@loft/ui/titleBar";
import { useNavigate, useParams, useRouter, useRouterState, useSearch } from "@tanstack/react-router";
import { ChevronLeftIcon } from "lucide-react";

import { useRowsOfPhone } from "#/components/frame/appRows.ts";
import { listOf } from "#/components/frame/listed.ts";
import { ALL_SETTINGS, toSettings } from "#/components/frame/SettingsLink.tsx";
import { stepsBack, THREADS_PAGE, wentWithin } from "#/components/phone/wayBack.ts";

/** Goes to where this page was opened from, or else does what is said. */
export function useGoBack(otherwise: () => void): () => void {
  const { history } = useRouter();
  return () => {
    const steps = stepsBack();
    if (steps === undefined) {
      otherwise();
    } else {
      history.go(steps);
    }
  };
}

/** In the first corner of each page of a phone but those that are in the bar. What is there keeps clear of it. */
export function BackButton() {
  const navigate = useNavigate();
  // Of the page that is drawn. The address is ahead of it, and the button is in the picture of the page that goes.
  const pathname = useRouterState({ select: ({ location, resolvedLocation = location }) => resolvedLocation.pathname });
  const { threadId } = useParams({ strict: false });
  const { bar, others } = useRowsOfPhone();
  // Whoever looks at the thread sees the question itself.
  const isAsked = useOfWork((lists) => waitingIn(lists).some(({ thread }) => thread.id !== threadId));
  const goBack = useGoBack(() => {
    const list = listOf(pathname);
    if (list !== undefined) {
      void navigate({ to: list, search: toSettings(undefined), replace: true });
      return;
    }
    // It was opened by a link. The browser's own way back leaves the app then, and not to here again.
    const isInSettings = others.some(({ id }) => id === pathname);
    void navigate({ to: THREADS_PAGE, search: toSettings(isInSettings ? ALL_SETTINGS : undefined), replace: true });
  });
  const { section, bot, row } = useSearch({ strict: false });
  const inConnections =
    pathname === "/connections" && (section !== undefined || bot !== undefined || row !== undefined);
  const isFirst = pathname === THREADS_PAGE || bar.some(({ id }) => id === pathname);
  return isFirst && !inConnections ? null : (
    <div
      ref={atStart}
      className="absolute start-(--safe-left) top-(--safe-top) z-10 flex cramped:hidden h-(--strip-height) items-center ps-1"
    >
      <Button
        size="icon"
        variant="ghost-muted"
        data-planned=""
        className="glass size-10 rounded-full border-edge bg-popover/(--glass-opacity)"
        aria-label={isAsked ? "Back. An agent needs you" : "Back"}
        onClick={() => {
          if (inConnections) {
            void navigate({ to: "/connections", search: ({ place }) => ({ place }), replace: true });
          } else if (!wentWithin()) {
            goBack();
          }
        }}
      >
        <span className="relative grid size-7 place-items-center">
          <ChevronLeftIcon className="size-6" />
          {isAsked && <ButtonDot tone="asks" />}
        </span>
      </Button>
    </div>
  );
}
