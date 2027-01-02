import { useNavigate } from "@tanstack/react-router";
import { wasInProjectSettings } from "#/components/phone/wayBack.ts";
import type { Project } from "@loft/domain/Project";
import { useContext } from "react";
import type { ReactNode } from "react";
import {
  toSettings,
  toProjectSettings,
  ALL_SETTINGS,
  SettingsLink,
  useOpenSettings,
} from "#/components/frame/SettingsLink.tsx";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { Button } from "@loft/ui/button";
import { closeTop } from "@loft/ui/closing";
import { Tip } from "@loft/ui/Tip";
import { cn } from "@loft/ui/utils";
import { ChevronLeftIcon, XIcon } from "lucide-react";

import { ChangedButton } from "#/components/settings/onlyChanged.tsx";
import { PresetPlace, presetPlace } from "#/components/settings/place.tsx";
import { useGoBack } from "#/components/phone/BackButton.tsx";
import { PlacePicker } from "#/components/settings/PlacePicker.tsx";
import type { Page } from "#/components/settings/pages.ts";

/** Below `md` there is room for either the list of pages or one of them. */
export const NARROW = { list: "max-md:hidden", page: "md:hidden" } as const;

const Close = () => (
  <Tip says="Close (Esc)">
    <DialogPrimitive.Close
      aria-label="Close settings"
      // On the left it is in the corner of the window, beside the search over the pages.
      render={
        <Button
          size="icon-sm"
          variant="ghost"
          className={cn(NARROW.list, "closes-left:absolute closes-left:start-3 closes-left:top-2.5")}
        />
      }
    >
      <XIcon />
    </DialogPrimitive.Close>
  </Tip>
);

interface Controls {
  readonly place: string | undefined;
  readonly onlyChanged: boolean;
  readonly onChanged: (() => void) | undefined;
  readonly hasPicker: boolean;
}

function PlaceControls({
  place,
  onlyChanged,
  onChanged,
  hasPicker,
  compact,
}: Controls & { readonly compact?: boolean }) {
  return (
    <>
      {onChanged !== undefined && <ChangedButton isOn={onlyChanged} compact={compact} onToggle={onChanged} />}
      {hasPicker && <PlacePicker of={place} presets />}
    </>
  );
}

/** Over the list of pages, where that has all of the screen. The bar below it leads away. */
export const ListHead = ({
  project,
  controls,
}: {
  readonly project?: Project | undefined;
  readonly controls: Controls | undefined;
}) => (
  <header
    className={cn("flex h-16 shrink-0 items-center gap-1 px-4 text-[1.7rem] font-semibold tracking-tight", NARROW.page)}
  >
    <span className="flex-1 truncate">{project?.name ?? "Settings"}</span>
    {controls !== undefined && <PlaceControls {...controls} />}
    {project !== undefined && (
      <DialogPrimitive.Close aria-label="Close settings" render={<Button size="icon" variant="ghost" />}>
        <XIcon />
      </DialogPrimitive.Close>
    )}
  </header>
);

const Slash = () => (
  <span aria-hidden className="text-icon-muted max-md:hidden">
    /
  </span>
);

/** To where the page was opened from: the list, another page of the settings, or what they lie over. */
function Back({
  to,
  project,
}: {
  readonly project: Project | undefined;
  readonly to: Parameters<ReturnType<typeof useOpenSettings>>[0];
}) {
  const openSettings = useOpenSettings();
  const navigate = useNavigate();
  const preset = useContext(PresetPlace);
  const goBack = useGoBack(() => openSettings(to));
  return (
    <Button
      size="icon"
      variant="ghost-muted"
      aria-label="Back"
      className={cn("glass size-10 rounded-full border-edge bg-popover/(--glass-opacity)", NARROW.page)}
      onClick={() => {
        if (closeTop()) {
          return;
        }
        if (preset !== undefined) {
          void navigate({
            to: ".",
            search: (now) => ({ ...now, ...toSettings(to, undefined, presetPlace(preset.id)) }),
            replace: true,
          });
        } else if (project !== undefined && !wasInProjectSettings(project.id)) {
          void navigate({
            to: ".",
            search: (search) => ({ ...search, ...toProjectSettings(project.id, to) }),
            replace: true,
          });
        } else {
          goBack();
        }
      }}
    >
      <ChevronLeftIcon className="size-6" />
    </Button>
  );
}

interface PageHeadProps {
  readonly project?: Project | undefined;
  readonly actions?: ReactNode;
  readonly page: Page;
  readonly controls: Controls | undefined;
  readonly isSearching: boolean;
}

/** Over a page: where it is, the way back, and what adds to it. */
export function PageHead({ page, controls, isSearching, project, actions }: PageHeadProps) {
  const { title, under } = page;
  return (
    <header
      className={cn(
        "flex h-12 shrink-0 items-center gap-2 border-b ps-5 pe-2 text-sm font-medium max-md:h-(--strip-height) max-md:gap-1 max-md:ps-1 max-md:text-base max-md:font-semibold",
        isSearching && NARROW.list,
      )}
    >
      <Back project={project} to={under?.name ?? ALL_SETTINGS} />
      <span className="max-w-[45%] truncate text-muted-foreground max-md:hidden">{project?.name ?? "Settings"}</span>
      <Slash />
      {under !== undefined && !isSearching && (
        <>
          <SettingsLink
            section={under.name}
            current={false}
            className="rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-md:hidden"
          >
            {under.title}
          </SettingsLink>
          <Slash />
        </>
      )}
      <DialogPrimitive.Title className="flex-1 truncate">
        {isSearching ? (controls?.onlyChanged ? "Changed settings" : "Search") : title}
      </DialogPrimitive.Title>
      {controls !== undefined && <PlaceControls {...controls} compact />}
      {actions}
      <Close />
    </header>
  );
}
