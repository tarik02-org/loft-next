import { useEngineNames } from "@loft/client/queries/engineNames";
import type { Model, ModelId } from "@loft/domain/Model";
import type { Chosen, Profile } from "@loft/domain/Profile";
import { Finder, PICKER_LIST, PICKER_ROWS, PickerField } from "@loft/ui/PickerField";
import { SEARCH_ROW, SearchLine, SearchList, SearchRow, SearchRows } from "@loft/ui/SearchList";
import { FieldGroup } from "@loft/ui/fields";
import { Segments } from "@loft/ui/segments";
import * as SearchWords from "@loft/utils/SearchWords";
import { BoxIcon, SlidersHorizontalIcon } from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";

import { useScopeLabel } from "#/components/settings/EntityScopeField.tsx";
import { OrderRow } from "#/components/settings/agents/OrderRow.tsx";

interface Target {
  readonly value: Chosen;
  readonly name: string;
  readonly detail: string;
}

const keyOf = (value: Chosen) => (typeof value === "string" ? `model ${value}` : `profile ${value.profile}`);

export function Available({
  targets,
  label = "targets",
  placeholder = "Search profiles, models or harnesses…",
  onAdd,
}: {
  readonly targets: ReadonlyArray<Target>;
  readonly label?: string;
  readonly placeholder?: string;
  readonly onAdd: (target: Chosen) => void;
}) {
  const [query, setQuery] = useState("");
  const words = SearchWords.of(query);
  const shown = targets.filter(({ name, detail }) => SearchWords.areIn(`${name} ${detail}`, words));

  return (
    <div className={PICKER_LIST}>
      <SearchList items={shown.map(({ value }) => keyOf(value))} words={query} onWords={setQuery}>
        <Finder label={`Search ${label}`} placeholder={placeholder} />
        <SearchRows aria-label={`Available ${label}`} className={PICKER_ROWS}>
          {shown.map(({ value, name, detail }) => (
            <SearchRow key={keyOf(value)} value={keyOf(value)} className={SEARCH_ROW} onClick={() => onAdd(value)}>
              {typeof value === "string" ? (
                <BoxIcon aria-hidden className="size-4 shrink-0 text-icon-muted" />
              ) : (
                <SlidersHorizontalIcon aria-hidden className="size-4 shrink-0 text-icon-muted" />
              )}
              <span className="min-w-0 flex-1 truncate">{name}</span>
              <span className="max-w-3/5 text-end text-xs wrap-anywhere text-muted-foreground">{detail}</span>
            </SearchRow>
          ))}
          {shown.length === 0 && <SearchLine>No results</SearchLine>}
        </SearchRows>
      </SearchList>
    </div>
  );
}

type Strategy = NonNullable<Profile["strategy"]>;
const STRATEGIES = [
  { id: "failover", name: "Failover" },
  { id: "balance", name: "Load balance" },
  { id: "mostLeft", name: "By limits" },
] as const;
const HINTS: Readonly<Record<Strategy, string>> = {
  failover: "Try available targets in order.",
  balance: "Spread new threads across available targets. Each thread stays on its target unless it fails.",
  mostLeft:
    "Start new threads where your account has the most left. Targets whose limits aren't known take turns. Each thread stays on its target unless it fails.",
};

interface TargetsProps {
  readonly profiles: ReadonlyArray<Profile>;
  readonly models: ReadonlyArray<Model>;
  readonly primary: ModelId | undefined;
  readonly children: ReactNode;
  readonly targets: ReadonlyArray<Chosen>;
  readonly onChange: (targets: ReadonlyArray<Chosen>) => void;
  readonly onPromote: (model: ModelId) => void;
  readonly strategy: Strategy;
  readonly onStrategy: (strategy: Strategy) => void;
}

export function Targets({
  profiles,
  models,
  primary,
  children,
  targets,
  onChange,
  onPromote,
  strategy,
  onStrategy,
}: TargetsProps) {
  const engineName = useEngineNames();
  const scopeLabel = useScopeLabel();
  const all = new Map<string, Target>();

  for (const profile of profiles) {
    const { id, name, model, engine } = profile;
    const value = { profile: id };
    all.set(keyOf(value), { value, name, detail: `${scopeLabel(profile)} · ${model} · ${engineName(engine)}` });
  }
  for (const { id, name } of models) {
    all.set(keyOf(id), { value: id, name, detail: id });
  }

  const selected = new Set(targets.map(keyOf));
  const available = [...all.values()].filter(({ value }) => value !== primary && !selected.has(keyOf(value)));

  const next = targets[0];
  const promote =
    typeof next === "string" && primary !== undefined && all.has(keyOf(next)) ? () => onPromote(next) : undefined;

  return (
    <FieldGroup label="Targets" hint={targets.length === 0 ? undefined : HINTS[strategy]}>
      {targets.length === 0 ? (
        children
      ) : (
        <ol aria-label="Target order" className="divide-y rounded-lg border">
          <OrderRow
            at={0}
            name={(primary === undefined ? undefined : all.get(keyOf(primary))?.name) ?? "primary model"}
            up={undefined}
            down={promote}
            remove={undefined}
          >
            {children}
          </OrderRow>
          {targets.map((value, index) => {
            const key = keyOf(value);
            const target = all.get(key);
            const name = target?.name ?? (typeof value === "string" ? value : "Unavailable profile");
            const rest = () => targets.toSpliced(index, 1);
            const move = (to: number) => onChange(rest().toSpliced(to, 0, value));

            return (
              <OrderRow
                key={key}
                name={name}
                at={index + 1}
                up={index === 0 ? promote : () => move(index - 1)}
                down={index === targets.length - 1 ? undefined : () => move(index + 1)}
                remove={() => onChange(rest())}
              >
                <div className="min-w-0 flex-1 wrap-anywhere">
                  <div className="text-sm font-medium">{name}</div>
                  <div className="text-xs text-muted-foreground">{target?.detail ?? "Not available"}</div>
                </div>
              </OrderRow>
            );
          })}
        </ol>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <PickerField
          label="Targets"
          isLabeled={false}
          shown="Add target"
          isAsking={false}
          isOpen={available.length > 0}
          isUsual={false}
        >
          {(done) => <Available targets={available} onAdd={(value) => done(() => onChange([...targets, value]))} />}
        </PickerField>
        {targets.length > 0 && (
          <Segments label="Strategy" options={STRATEGIES} value={strategy} onChange={onStrategy} />
        )}
      </div>
    </FieldGroup>
  );
}
