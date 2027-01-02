import { waitingIn } from "@loft/client/projects/waiting";
import { useOfWork } from "@loft/client/queries/together";
import { useIsDeveloperMode } from "@loft/client/queries/updates";
import { cn } from "@loft/ui/utils";
import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { MessagesSquareIcon, SettingsIcon, SquarePenIcon } from "lucide-react";
import type { ReactNode, Ref } from "react";

import { useRowsOfPhone } from "#/components/frame/appRows.ts";
import { WaitingIn, waitingWords } from "#/components/frame/RowLink.tsx";
import { useRowMenu } from "#/components/frame/rowMenu.ts";
import { ALL_SETTINGS, toSettings, useOpenSettings } from "#/components/frame/SettingsLink.tsx";
import { SPOTS } from "#/components/onboarding/spots.ts";
import { Holding } from "#/components/phone/Holding.tsx";
import { goBeside, stepsToPage, THREADS_PAGE } from "#/components/phone/wayBack.ts";
import { useArePluginsHere } from "#/plugins/plugins.ts";

interface BarButtonProps {
  readonly ref?: Ref<HTMLButtonElement>;
  readonly label: string;
  readonly isHere: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}

const BarButton = ({ ref, label, isHere, onClick, children }: BarButtonProps) => (
  <button
    ref={ref}
    type="button"
    aria-label={label}
    aria-current={isHere ? "page" : undefined}
    className={cn(
      "relative flex flex-1 cursor-pointer items-center justify-center rounded-(--control-radius) outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset [&_svg]:size-6",
      isHere ? "bg-chosen text-link" : "text-muted-foreground active:bg-accent",
    )}
    onClick={onClick}
  >
    {children}
  </button>
);

const HELD = "flex min-w-0 flex-1";

const WaitingMark = ({ count }: { readonly count: number | undefined }) =>
  count !== undefined &&
  count > 0 && (
    <span
      aria-hidden
      className="absolute start-1/2 top-1 ms-1.5 min-w-4.5 rounded-full bg-warning px-1 text-center text-2xs font-semibold text-background tabular-nums"
    >
      {count}
    </span>
  );

/** Where it is besides the pages, which are said by their address. */
export const SETTINGS = "settings";

/** Under the first pages and the list of settings, over what is scrolled there: where else to go, and a new thread. */
export function Bar({ at }: { readonly at: string }) {
  const { history } = useRouter();
  const navigate = useNavigate();
  const openSettings = useOpenSettings();
  const isDeveloperMode = useIsDeveloperMode();
  const waiting = useOfWork((lists) => waitingIn(lists).length);
  const { bar, besides } = useRowsOfPhone();
  const { said, ofAll, ofRow } = useRowMenu();
  const arePluginsHere = useArePluginsHere();
  /** Back to it where it was before, so that the way back stays short. */
  const goTo = (path: string, open: () => void) => () => {
    const steps = stepsToPage(path);
    if (at === path) {
      return;
    }
    goBeside();
    if (steps === undefined) {
      open();
    } else {
      history.go(steps);
    }
  };
  return (
    <nav
      aria-label="Loft"
      data-coming={arePluginsHere ? undefined : ""}
      className="absolute inset-x-0 bottom-0 z-40 flex items-center gap-3 bg-linear-to-t from-background from-40% to-transparent px-4 pt-10 pb-[max(var(--safe-bottom),--spacing(4))] in-data-keyboard:hidden"
    >
      <div
        data-planned=""
        className="glass flex h-14 min-w-0 flex-1 rounded-(--control-radius) border border-edge bg-popover/(--glass-opacity) p-1"
      >
        <BarButton
          label={waiting === 0 ? "Threads" : `Threads. ${waiting} need you`}
          isHere={at === THREADS_PAGE}
          onClick={goTo(THREADS_PAGE, () => {
            void navigate({ to: THREADS_PAGE, search: toSettings(undefined), replace: true });
          })}
        >
          <MessagesSquareIcon aria-hidden />
          <WaitingMark count={waiting} />
        </BarButton>
        {bar.map((row) => (
          <Holding key={row.id} title={row.title} entries={() => ofRow(row, besides(row))} className={HELD}>
            {() => (
              <WaitingIn rows={[row]}>
                {(count) => (
                  <BarButton
                    label={`${row.title}${waitingWords(count)}`}
                    isHere={at === row.id}
                    onClick={goTo(row.id, () => {
                      void navigate(row.link);
                    })}
                  >
                    <row.icon />
                    <WaitingMark count={count} />
                  </BarButton>
                )}
              </WaitingIn>
            )}
          </Holding>
        ))}
        {/* Also where every page is hidden, and none is left to be held. */}
        <Holding title="Pages" entries={ofAll} className={HELD}>
          {() => (
            <BarButton
              ref={SPOTS.settings.ref}
              label={isDeveloperMode ? "Settings. Developer mode is on" : "Settings"}
              isHere={at === SETTINGS}
              onClick={() => {
                if (at !== SETTINGS) {
                  goBeside();
                  openSettings(ALL_SETTINGS);
                }
              }}
            >
              <SettingsIcon aria-hidden />
              {isDeveloperMode && (
                <span aria-hidden className="absolute start-1/2 top-2 ms-2 size-2 rounded-full bg-warning" />
              )}
            </BarButton>
          )}
        </Holding>
      </div>
      <Link
        ref={SPOTS.newThread.ref}
        to="/"
        search={toSettings(undefined)}
        aria-label="New"
        className="flex size-14 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:bg-primary/90"
      >
        <SquarePenIcon aria-hidden className="size-6" />
      </Link>
      <p role="status" className="sr-only">
        {said}
      </p>
    </nav>
  );
}
