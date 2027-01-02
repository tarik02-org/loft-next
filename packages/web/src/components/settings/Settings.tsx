import { unheard } from "@loft/utils/answering";
import type { Project } from "@loft/domain/Project";
import type { Group, Page } from "#/components/settings/pages.ts";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { Button } from "@loft/ui/button";
import { DialogBackdrop } from "@loft/ui/dialog";
import { UnsavedAsked, useDialogPresence } from "@loft/ui/dialogs";
import { UnsavedContext, useUnsavedWithin } from "@loft/ui/unsaved";
import { ChangedContext } from "@loft/ui/settingsSearch";
import { Navigate } from "@tanstack/react-router";
import { ShownThing } from "@loft/ui/ShownThing";
import { cn } from "@loft/ui/utils";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";

import { offerOf } from "@loft/client/commands/offers";
import { useZones } from "@loft/client/queries/lists";
import { ProjectDialogs } from "#/components/projects/ProjectDialogs.tsx";
import { elsewhere } from "#/components/settings/elsewhere.ts";
import { ZoneHereContext } from "@loft/plugin/host/zoneHere";
import { KEEPS_SCROLL } from "@loft/ui/pages";
import { bringKeyboard } from "@loft/ui/standIn";
import { bringsKeyboard, useIsPhone } from "@loft/ui/useIsPhone";
import {
  forPreset,
  hasPlaces,
  isByPlace,
  isSameEverywhere,
  ofPhone,
  pageFor,
  TO_COME,
  settingsPages,
} from "#/components/settings/pages.ts";
import {
  ALL_SETTINGS,
  toSettings,
  EVERYWHERE,
  LeavingContext,
  useOpenProjectSettings,
  useOpenSettings,
} from "#/components/frame/SettingsLink.tsx";
import { PAGE, ROOM, SCROLLED, WINDOW } from "#/components/settings/frame.ts";
import { ListHead, NARROW, PageHead } from "#/components/settings/SettingsHead.tsx";
import { PresetBar } from "#/components/settings/PresetDialog.tsx";
import { PresetPlace, useChosenPlace, useChosenPreset, presetPlace } from "#/components/settings/place.tsx";
import { SettingsNav } from "#/components/settings/SettingsNav.tsx";
import { Tour } from "#/components/onboarding/Tour.tsx";
import { SettingsPages } from "#/components/settings/SettingsPages.tsx";
import { useSettingsSearch } from "#/components/settings/useSettingsSearch.ts";
import { useKeptSearch } from "@loft/client/finding/keptSearch";
import { useArePluginsHere, usePlugins } from "#/plugins/plugins.ts";

interface SettingsModalProps {
  readonly section: string;
  /** The key of a thing on that page that somebody came to see, or of a part of it. */
  readonly row?: string | undefined;
  /** A zone ID or a preset key, and neither for Everywhere. */
  readonly place?: string | undefined;
  readonly onClose: () => void;
}

interface ZoneHereProps {
  readonly page: Page;
  readonly place: string | undefined;
  readonly children: ReactNode;
}

/** Tells the page which zone it is shown for: none where one cannot choose it. */
function ZoneHere({ page, place, children }: ZoneHereProps) {
  const chosen = useChosenPlace(place);
  const zones = useZones();
  return (
    <ZoneHereContext value={chosen !== undefined && hasPlaces(page, zones.length) ? chosen.id : undefined}>
      {children}
    </ZoneHereContext>
  );
}

/** Settings over the page there is. */
export function SettingsModal({ section, row, place, onClose }: SettingsModalProps) {
  const { contributed, infos } = usePlugins();
  const arePluginsHere = useArePluginsHere();
  const preset = useChosenPreset(place);
  const isPreset = preset !== undefined;
  const pages = useMemo(() => {
    const all = settingsPages(contributed, infos ?? []);
    if (isPreset) {
      return forPreset(all);
    }
    return bringsKeyboard() ? ofPhone(all) : all;
  }, [contributed, infos, isPreset]);
  const found = pageFor(pages, section, row);
  const isToCome = found.isInstead === true && !arePluginsHere;
  const { page, row: shownRow } = isToCome ? TO_COME : found;
  // One that was removed is none any more, and what is the same everywhere is shown there.
  const zone = useChosenPlace(place);
  if (section === "presets" && row !== undefined) {
    return (
      <Navigate to="." search={(now) => ({ ...now, ...toSettings("general", undefined, presetPlace(row)) })} replace />
    );
  }
  if (place?.startsWith("preset:") && preset === undefined) {
    return <Navigate to="." search={(now) => ({ ...now, ...toSettings("presets", undefined, EVERYWHERE) })} replace />;
  }
  const chosen = preset === undefined ? zone?.id : presetPlace(preset.id);
  return (
    <PresetPlace value={preset}>
      <SettingsWindow
        section={section}
        row={shownRow}
        place={chosen}
        onClose={onClose}
        groups={pages.groups}
        page={page}
        searchedPages={isPreset ? pages.pages : [...pages.pages, ...elsewhere(contributed)]}
        current={isToCome ? section : (page.under?.name ?? page.name)}
      />
    </PresetPlace>
  );
}

interface WindowProps extends SettingsModalProps {
  readonly groups: ReadonlyArray<Group>;
  readonly page: Page;
  readonly current: string;
  readonly searchedPages: ReadonlyArray<Page>;
  readonly project?: Project;
  readonly actions?: ReactNode;
}

export function SettingsWindow({
  section,
  row: shownRow,
  place: chosen,
  onClose,
  groups,
  page,
  current,
  searchedPages,
  project,
  actions,
}: WindowProps) {
  const { open, onClosed } = useDialogPresence();
  const shownPlace = isSameEverywhere(page, shownRow) ? undefined : chosen;
  const isList = section === ALL_SETTINGS;
  const openSettings = useOpenSettings();
  const openProject = useOpenProjectSettings();
  const popup = useRef<HTMLDivElement>(null);
  const searchField = useRef<HTMLInputElement>(null);
  const [visit, setVisit] = useState(0);
  const preset = useContext(PresetPlace);
  const isPhone = useIsPhone();
  const [changed, setChanged] = useState(false);
  const canFilter = project !== undefined || shownPlace !== undefined;
  const onlyChanged = canFilter && changed;
  const included = !onlyChanged
    ? searchedPages
    : project !== undefined
      ? searchedPages.filter(({ name }) => name !== "events")
      : groups.flatMap((group) => group.pages.filter(isByPlace));
  const looking = useSettingsSearch({
    onlyChanged,
    pages: included,
    shown: page.name,
    onGo: (name, wanted) => {
      setChanged(false);
      setVisit((count) => count + 1);
      const isEverywhere =
        wanted !== undefined &&
        popup.current?.querySelector(`[data-only-everywhere] [data-setting="${CSS.escape(wanted)}"]`) !== null;
      if (project !== undefined) {
        unheard(openProject(project.id, name, wanted));
      } else {
        openSettings(name, wanted, isEverywhere ? EVERYWHERE : chosen);
      }
      popup.current?.focus();
    },
  });
  const { scroller, query, words, isSearching, search, leave: endSearch } = looking;
  const leave = useCallback(() => {
    endSearch();
    setChanged(false);
    setVisit((count) => count + 1);
  }, [endSearch]);
  const cameFor = isSearching ? undefined : shownRow;
  const came = useMemo(() => ({ id: cameFor, visit }), [cameFor, visit]);

  const own = useUnsavedWithin();
  /** What was typed on the page is asked for first. */
  const leavePage = (go: () => void) => {
    if (own === undefined) {
      go();
    } else {
      own.leave({ go });
    }
  };
  const onChanged = canFilter ? () => leavePage(() => setChanged(!onlyChanged)) : undefined;
  const controls = {
    place: shownPlace,
    onlyChanged,
    onChanged,
    hasPicker: project === undefined && (isSearching || isByPlace(page)),
  };
  const [, keepSearch] = useKeptSearch();
  const after = useRef<() => void>(undefined);
  // Not before it is gone: only one dialog may take the keys.
  useEffect(
    () => () => {
      after.current?.();
    },
    [],
  );
  const searchThreads = () => {
    keepSearch((kept) => ({ ...kept, words: query.trim() }));
    // By then the touch is over.
    bringKeyboard("Search threads");
    after.current = () => offerOf("search.open", false)?.run();
    onClose();
  };

  const close = () => {
    // A field is saved when it is left, and one that disappears with the dialog never is.
    flushSync(() => {
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
    });
    leavePage(onClose);
  };

  return (
    <DialogPrimitive.Root
      open={open}
      onOpenChange={(_open, { reason }) => {
        if (reason === "escape-key" && query !== "") {
          // The next one closes the settings.
          search("");
          return;
        }
        close();
      }}
      onOpenChangeComplete={(isShown) => {
        if (!isShown) {
          onClosed();
        }
      }}
    >
      <DialogPrimitive.Portal>
        <DialogBackdrop />
        <DialogPrimitive.Viewport data-slot="dialog-viewport" className={ROOM}>
          <DialogPrimitive.Popup
            ref={popup}
            // Who came for one thing looks at that, and on a phone the keyboard would cover half of the list.
            initialFocus={() =>
              shownRow === undefined && !bringsKeyboard() && searchField.current?.checkVisibility() === true
                ? searchField.current
                : popup.current
            }
            aria-label={project === undefined ? "Settings" : `Project settings: ${project.name}`}
            data-slot="dialog-popup"
            data-by-address=""
            className={cn(
              WINDOW,
              "turns-with-page text-foreground outline-none transition-[opacity,scale] duration-150 ease-out data-ending-style:scale-[0.985] data-ending-style:opacity-0 data-starting-style:scale-[0.985] data-starting-style:opacity-0",
              isSearching && "max-md:flex-col",
            )}
          >
            <UnsavedContext value={own}>
              <LeavingContext value={leave}>
                {/* The search has projects too, and their dialogs open over this one. */}
                <ProjectDialogs>
                  <SettingsNav
                    field={searchField}
                    groups={groups}
                    projectId={project?.id}
                    current={current}
                    query={query}
                    onSearch={(next) => {
                      leavePage(() => {
                        search(next);
                      });
                    }}
                    found={isSearching ? looking.found : undefined}
                    highlighted={isSearching ? looking.highlighted : undefined}
                    onHighlight={looking.highlight}
                    onGo={looking.go}
                    onEnter={looking.goToBest}
                    className={cn(!isList && !isSearching && NARROW.list)}
                    isUncovered={() => popup.current?.hasAttribute("data-nested-dialog-open") === false}
                    header={
                      <ListHead
                        project={project}
                        controls={isPhone && (isList || isSearching) ? controls : undefined}
                      />
                    }
                    inPreset={preset !== undefined}
                  />
                  <ZoneHere page={page} place={isSearching ? undefined : shownPlace}>
                    <div className={cn("flex min-h-0 min-w-0 flex-1 flex-col", isList && !isSearching && NARROW.list)}>
                      <PageHead
                        project={project}
                        actions={actions}
                        page={page}
                        controls={!isPhone || (!isList && !isSearching) ? controls : undefined}
                        isSearching={isSearching}
                      />
                      <div
                        ref={scroller}
                        data-anchor="settings"
                        {...{ [KEEPS_SCROLL]: "settings" }}
                        data-find-marks=""
                        className={SCROLLED}
                      >
                        <div className={PAGE}>
                          {preset !== undefined && !isSearching && <PresetBar preset={preset} />}
                          <ChangedContext value={onlyChanged}>
                            <ShownThing value={came}>
                              <SettingsPages
                                pages={isSearching ? included : [page]}
                                place={shownPlace}
                                words={words}
                                onGo={looking.open}
                                isProject={project !== undefined}
                              />
                            </ShownThing>
                          </ChangedContext>
                          {looking.missed !== undefined && (
                            <div role="status" className="flex flex-col items-center gap-3 py-16 text-sm">
                              <p className="text-center text-pretty wrap-anywhere text-muted-foreground">
                                {onlyChanged
                                  ? looking.missed === ""
                                    ? "No settings changed here."
                                    : `No changed settings match “${looking.missed}”.`
                                  : `No settings match “${looking.missed}”.`}
                              </p>
                              {onlyChanged ? (
                                <Button size="sm" variant="outline" onClick={onChanged}>
                                  Show all settings
                                </Button>
                              ) : (
                                <Button size="sm" variant="outline" onClick={searchThreads}>
                                  Search threads instead
                                </Button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  </ZoneHere>
                </ProjectDialogs>
              </LeavingContext>
              <UnsavedAsked />
            </UnsavedContext>
            <Tour isInSettings onEscape={close} />
          </DialogPrimitive.Popup>
        </DialogPrimitive.Viewport>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
