import type { PluginInfo } from "@loft/domain/Plugin";
import { SHOWN_HERE, useChanging } from "@loft/plugin/client/change";
import { Button } from "@loft/ui/button";
import { ViewDialog } from "@loft/ui/dialogs";
import { cn } from "@loft/ui/utils";
import { LaptopIcon, ServerIcon } from "lucide-react";

import { PluginCard } from "#/components/onboarding/PluginCard.tsx";
import { groupsOf, isCore, isInPreset, isOn } from "#/components/onboarding/pluginsCatalog.ts";
import type { Preset } from "#/components/onboarding/pluginsCatalog.ts";
import { turnAll, turnWithNeeds } from "#/components/onboarding/turningPlugins.ts";
import { useIsLocalLoft } from "#/components/onboarding/useIsLocalLoft.ts";
import { usePlugins } from "#/plugins/plugins.ts";

interface PluginsModalProps {
  readonly onSkip: () => void;
  readonly onStart: () => void;
}

interface Turned {
  readonly plugin: PluginInfo;
  readonly toOn: boolean;
}

/** What a new Loft begins with: which of its plugins are on. */
export function PluginsModal({ onSkip, onStart }: PluginsModalProps) {
  const { infos = [] } = usePlugins();
  const isLocal = useIsLocalLoft();
  const groups = groupsOf(infos);
  const plugins = groups.flatMap((group) => group.plugins);

  const turn = useChanging(({ plugin, toOn }: Turned) => turnWithNeeds(plugin, toOn, infos));
  const choose = useChanging((preset: Preset) =>
    turnAll(plugins, (one) => isCore(one) || isInPreset(preset, isLocal, one.id), infos),
  );
  const chosen = choose.isPending ? choose.variables : undefined;
  const isBusy = turn.isPending || choose.isPending;

  const presets = [
    { preset: "recommended", label: isLocal ? "Recommended (Local)" : "Recommended (Remote)" },
    { preset: "minimal", label: "Minimal" },
    { preset: "full", label: "Full kit" },
  ] as const;
  return (
    <ViewDialog
      width="sm:max-w-xl"
      title="Choose which parts of Loft to turn on"
      description={
        <span className="flex flex-col gap-2">
          <span>
            Switches and presets take effect immediately. You can change them later in Settings → All plugins.
          </span>
          <span className="flex flex-wrap items-center gap-1.5 pt-0.5 text-xs">
            <Place isLocal={isLocal} />
            <span className="rounded-full border border-border/70 bg-muted px-2 py-0.5 text-muted-foreground tabular-nums">
              {plugins.filter(isOn).length} of {plugins.length} on
            </span>
          </span>
        </span>
      }
      error={turn.error ?? choose.error}
      refusal={
        <Button variant="ghost" disabled={isBusy} onClick={onSkip}>
          Skip for now
        </Button>
      }
      actions={
        <Button disabled={isBusy} onClick={onStart}>
          Start guided tour
        </Button>
      }
      onClose={onSkip}
    >
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <span>Presets:</span>
        {presets.map(({ preset, label }) => (
          <Button
            key={preset}
            size="xs"
            variant="outline"
            disabled={isBusy}
            onClick={() => {
              choose.mutate(preset, { failed: SHOWN_HERE });
            }}
          >
            {chosen === preset ? "Applying…" : label}
          </Button>
        ))}
      </div>

      <div className="grid gap-4">
        {groups.map(({ title, plugins: together }) => (
          <section key={title} aria-label={title} className="grid gap-2">
            <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{title}</h3>
            <div className="grid gap-2 sm:grid-cols-2">
              {together.map((plugin) => (
                <PluginCard
                  key={plugin.id}
                  plugin={plugin}
                  isBusy={isBusy}
                  onTurn={(toOn) => {
                    turn.mutate({ plugin, toOn }, { failed: SHOWN_HERE });
                  }}
                />
              ))}
            </div>
          </section>
        ))}
      </div>
    </ViewDialog>
  );
}

const Place = ({ isLocal }: { readonly isLocal: boolean }) => (
  <span
    className={cn(
      "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-medium",
      isLocal
        ? "border-success/30 bg-success/12 text-success-foreground"
        : "border-info/30 bg-info/12 text-info-foreground",
    )}
  >
    {isLocal ? <LaptopIcon className="size-3" /> : <ServerIcon className="size-3" />}
    {isLocal ? "This computer (Local)" : "Remote server"}
  </span>
);
