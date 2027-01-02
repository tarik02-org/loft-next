import type { PluginInfo } from "@loft/domain/Plugin";
import { Switch } from "@loft/ui/switch";
import { cn } from "@loft/ui/utils";

import { isCore, isOn } from "#/components/onboarding/pluginsCatalog.ts";

interface PluginCardProps {
  readonly plugin: PluginInfo;
  readonly isBusy: boolean;
  readonly onTurn: (toOn: boolean) => void;
}

export function PluginCard({ plugin, isBusy, onTurn }: PluginCardProps) {
  const [isTurnedOn, isOwn] = [isOn(plugin), isCore(plugin)];
  return (
    <div
      className={cn(
        "flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 transition-colors",
        isTurnedOn ? "border-primary/40 bg-primary/8" : "border-border/70 bg-background",
      )}
    >
      <div className="min-w-0">
        <div className="flex items-center gap-1.5 text-sm font-medium text-foreground">
          <span className="truncate">{plugin.name}</span>
          {isOwn && (
            <span className="rounded bg-muted px-1.5 py-0.5 text-2xs font-medium text-muted-foreground">Core</span>
          )}
        </div>
        <p className="line-clamp-2 text-xs text-muted-foreground">{plugin.description}</p>
      </div>
      <Switch
        aria-label={plugin.name}
        checked={isTurnedOn}
        disabled={(isOwn && isTurnedOn) || isBusy}
        onCheckedChange={onTurn}
      />
    </div>
  );
}
