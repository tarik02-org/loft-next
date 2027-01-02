import type { ShellApp } from "@loft/domain/Shell";
import { UPDATES } from "@loft/domain/settingsPages";
import type { UpdateMode } from "@loft/domain/Update";
import { Button } from "@loft/ui/button";
import { Select } from "@loft/ui/select";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { ArrowRightIcon } from "lucide-react";

import { Progress, UPDATE_MODES } from "#/components/settings/updateParts.tsx";
import type { HostDesktop } from "#/host/Host.ts";

const wordsOf = ({ step, problem, newer }: ShellApp) =>
  step === "downloading"
    ? "Downloading"
    : step === "ready"
      ? "Ready. It's installed when you quit Loft"
      : problem !== null
        ? problem
        : newer === null
          ? "Up to date"
          : undefined;

interface DesktopAppUpdatesProps {
  readonly app: ShellApp;
  readonly desktop: HostDesktop;
}

/** The app that this page is open in. It gets its versions by itself, and no server has a say in that. */
export function DesktopAppUpdates({ app, desktop }: DesktopAppUpdatesProps) {
  const { version, newer, mode, step, part } = app;
  const words = wordsOf(app);
  return (
    <SettingsSection {...UPDATES.app}>
      <SettingsRow
        id={null}
        title="Loft on this computer"
        description={
          <span role="status">
            {version}
            {newer !== null && (
              <>
                {" "}
                <ArrowRightIcon aria-label="to" className="inline size-3" /> {newer}
              </>
            )}
            {words !== undefined && ` · ${words}`}
          </span>
        }
        control={
          step === "downloading" ? (
            part !== null && <Progress part={part} />
          ) : newer === null ? null : (
            <Button
              size="xs"
              variant="outline"
              className="min-w-24"
              onClick={() => {
                desktop.updateApp("update");
              }}
            >
              {step === "ready" ? "Restart now" : app.problem === null ? "Update" : "Try again"}
            </Button>
          )
        }
      />
      <SettingsRow
        id={null}
        title="When there is a newer version"
        description={mode === "itself" ? "It's downloaded by itself, and installed when you quit Loft." : undefined}
        control={
          <Select<UpdateMode>
            aria-label="When there is a newer version of the desktop app"
            value={mode}
            options={UPDATE_MODES}
            onChange={desktop.setAppUpdates}
          />
        }
      />
    </SettingsSection>
  );
}
