import type { LevelChoice } from "@loft/client/choosing/levelNow";
import type { ModelOption, useModelOptions } from "@loft/client/choosing/modelOptions";
import { FAVORITES, PROFILES } from "@loft/client/choosing/picking";
import type { Opened, Picked, usePicking } from "@loft/client/choosing/picking";
import { useEngineNames } from "@loft/client/queries/engineNames";
import type { EngineId } from "@loft/domain/Engine";
import type { Model } from "@loft/domain/Model";
import type { LimitOf } from "@loft/plugin/client/ModelLimits";
import { MakerMark } from "@loft/ui/MakerMark";
import { SearchField } from "@loft/ui/SearchList";
import { Tip } from "@loft/ui/Tip";
import { Button } from "@loft/ui/button";
import { cn } from "@loft/ui/utils";
import { HistoryIcon, SearchIcon, SlidersHorizontalIcon, StarIcon } from "lucide-react";
import { useId } from "react";
import type { MouseEvent, ReactNode } from "react";

import { nearlyUsed } from "./LimitsOfModels.tsx";
import { EngineMark, ProfileSpeed, ProviderMark, speedMarks } from "./marks.tsx";
import { targetSummary } from "./targetSummary.ts";

type Picking = ReturnType<typeof usePicking>;

export const LAST = "last used";

export const ROW =
  "group flex min-h-7 w-full cursor-pointer items-center gap-2 rounded-sm px-2 py-1 text-start text-sm outline-none hover:bg-foreground/[0.09] data-highlighted:bg-foreground/[0.09]";

/** Searches the `SearchList` that it is in. */
export function ModelSearch({ isFocused }: { readonly isFocused: boolean }) {
  const id = useId();
  return (
    <label htmlFor={id} className="block shrink-0 cursor-text px-3 pt-2.5">
      <span className="relative block border-b border-border/70 pb-1.5 transition-colors focus-within:border-ring">
        <SearchIcon aria-hidden className="absolute top-1.5 left-0 size-4 text-faint-foreground" />
        <SearchField
          id={id}
          autoFocus={isFocused}
          aria-label="Search models"
          placeholder="Search models…"
          className="h-6.5 w-full bg-transparent pl-5 text-sm outline-none placeholder:text-placeholder"
        />
      </span>
    </label>
  );
}

export interface ModelListProps {
  readonly picked: Picked;
  readonly opened: Opened;
  readonly level: LevelChoice | undefined;
  readonly limitOf: LimitOf;
  readonly footer: ReactNode;
  readonly onClose: () => void;
}

interface RailProps {
  readonly picking: Picking;
  readonly hasProfiles: boolean;
  readonly isPhone?: boolean;
  readonly hasLast?: boolean;
}

export function ModelRail({ picking, hasProfiles, isPhone = false, hasLast = false }: RailProps) {
  const { group, searching, show, vendors } = picking;

  const button = (id: string, label: string, mark: ReactNode) => {
    const selected = group === id && (isPhone || !searching);
    const control = (
      <button
        type="button"
        key={id}
        aria-label={label}
        aria-pressed={selected}
        className={
          isPhone
            ? cn(
                "flex h-11 shrink-0 cursor-pointer items-center justify-center rounded-(--control-radius) outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                selected ? "bg-chosen" : "text-muted-foreground active:bg-accent",
              )
            : "relative flex aspect-square w-full shrink-0 cursor-pointer items-center justify-center rounded-md outline-none transition-colors hover:bg-foreground/10 focus-visible:bg-foreground/10"
        }
        onClick={() => show(id)}
      >
        {mark}
        {!isPhone && selected && <span className="absolute -right-1 h-5 w-0.75 bg-primary" />}
      </button>
    );
    return isPhone ? (
      control
    ) : (
      <Tip key={id} says={label} side="left">
        {control}
      </Tip>
    );
  };

  const star = isPhone ? "size-5" : "size-5 shrink-0 fill-current";
  const icon = isPhone ? "size-5" : "size-5 shrink-0";
  return (
    <>
      {button(FAVORITES, "Favorites", <StarIcon aria-hidden className={star} />)}
      {hasLast && button(LAST, "Last used", <HistoryIcon aria-hidden className="size-5" />)}
      {hasProfiles && button(PROFILES, "Profiles", <SlidersHorizontalIcon aria-hidden className={icon} />)}
      {!isPhone && <div className="border-b border-border/70" />}
      {vendors.map((vendor) =>
        button(vendor, vendor, <MakerMark vendor={vendor} className={isPhone ? "size-5.5" : "size-5"} />),
      )}
    </>
  );
}

interface Catalog {
  readonly picking: Picking;
  readonly current: Model | undefined;
  readonly limitOf: LimitOf;
  readonly isPhone?: boolean;
  readonly models?: ReadonlyArray<Model>;
}

export function useModelRows({ picking, current, limitOf, isPhone = false, models }: Catalog) {
  const engineName = useEngineNames();
  const { isChosen, modelOf, shownProfiles, pick, isFavorite, toggleFavorite, severalProviders, providersOf } = picking;

  const profiles = shownProfiles.map((profile) => {
    const route = modelOf(profile);
    return {
      _tag: "Profile" as const,
      item: profile,
      name: profile.name,
      about: [targetSummary(profile), route?.name ?? profile.model].filter(Boolean).join(" · "),
      route,
      mark: (
        <SlidersHorizontalIcon
          aria-hidden
          className={isPhone ? "size-5 shrink-0 text-muted-foreground" : "size-4 shrink-0"}
        />
      ),
      speed: <ProfileSpeed model={route} speed={profile.speed} />,
      isChosen: isChosen(profile),
      pick: () => pick(profile),
    };
  });

  const rows = (picking.isProfiles ? [] : (models ?? picking.inGroup)).map((model) => {
    const selected = isChosen(model);
    const route = selected && current !== undefined ? current : model;
    const shared = picking.showEngine(route);
    const harness = shared ? engineName(route.engine) : undefined;
    const provider = isPhone ? route.provider : model.provider;
    const limit = limitOf(model.id);
    const favorite = isFavorite(model);
    const used = nearlyUsed(limit);

    const star = {
      "aria-label": favorite ? `Remove ${model.name} from favorites` : `Add ${model.name} to favorites`,
      onClick: (event: MouseEvent<HTMLButtonElement>) => {
        event.stopPropagation();
        toggleFavorite(model);
      },
      children: (
        <StarIcon
          aria-hidden
          className={cn(
            isPhone ? "size-4.5" : "size-3",
            favorite
              ? "fill-current text-warning"
              : isPhone
                ? "text-faint-foreground"
                : "opacity-0 group-hover:opacity-100 in-focus-visible:opacity-100 pointer-coarse:opacity-100",
          )}
        />
      ),
    };

    return {
      _tag: "Model" as const,
      item: model,
      isOlder: model.superseded,
      route,
      limit,
      used,
      provider: severalProviders && providersOf(model).size === 1 ? provider : undefined,
      harness,
      name: (
        <>
          {model.name}
          {shared && <span className="sr-only"> via {harness}</span>}
        </>
      ),
      mark: (
        <>
          <MakerMark vendor={model.vendor} className={isPhone ? "size-5" : undefined} />
          {shared && <EngineMark engine={route.engine} />}
        </>
      ),
      star: isPhone ? (
        <button
          type="button"
          className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-(--control-radius) outline-none focus-visible:ring-2 focus-visible:ring-ring active:bg-accent"
          {...star}
        />
      ) : (
        <Button size="icon-xs" variant="ghost-muted" className={cn(used === undefined && "ms-auto")} {...star} />
      ),
      isChosen: selected,
      pick: () => pick(model),
    };
  });

  return [...profiles, ...rows];
}

export interface MarkedOption<Id extends string> extends ModelOption<Id> {
  readonly markOf?: (id: Id) => ReactNode;
  readonly mark?: ReactNode;
  readonly noteTitle?: string | undefined;
}

export function optionRows(
  { speed, context, cache, engine, provider }: ReturnType<typeof useModelOptions>,
  draw: <Id extends string>(
    key: "speed" | "context" | "cache" | "agent" | "through",
    option: MarkedOption<Id>,
  ) => ReactNode,
) {
  return (
    <>
      {speed !== undefined && draw("speed", { ...speed, ...speedMarks(speed) })}
      {context !== undefined && draw("context", context)}
      {cache !== undefined && draw("cache", cache)}
      {engine !== undefined && draw<EngineId>("agent", { ...engine, markOf: (id) => <EngineMark engine={id} /> })}
      {provider !== undefined && draw("through", { ...provider, markOf: (id) => <ProviderMark provider={id} /> })}
    </>
  );
}
