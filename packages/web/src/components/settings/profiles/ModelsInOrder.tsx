import type { ModelId } from "@loft/domain/Model";
import { FieldGroup } from "@loft/ui/fields";
import { PickerField } from "@loft/ui/PickerField";

import { OrderRow } from "#/components/settings/agents/OrderRow.tsx";

import { Available } from "./Targets.tsx";

interface ModelsInOrderProps {
  /** Those that can be chosen. */
  readonly models: ReadonlyArray<{ readonly id: ModelId; readonly name: string; readonly provider: string }>;
  readonly chosen: ReadonlyArray<ModelId>;
  readonly onChange: (chosen: ReadonlyArray<ModelId>) => void;
}

/** Models that are asked one after the other. */
export function ModelsInOrder({ models, chosen, onChange }: ModelsInOrderProps) {
  const available = models.filter(({ id }) => !chosen.includes(id));
  return (
    <FieldGroup label="Models" hint={chosen.length > 1 ? "If one can't do it, the next is asked." : undefined}>
      {chosen.length > 0 && (
        <ol aria-label="Order of models" className="divide-y rounded-lg border">
          {chosen.map((id, at) => {
            const model = models.find((one) => one.id === id);
            const rest = chosen.toSpliced(at, 1);
            const move = (to: number) => () => onChange(rest.toSpliced(to, 0, id));
            return (
              <OrderRow
                key={id}
                at={at}
                name={model?.name ?? id}
                up={at === 0 ? undefined : move(at - 1)}
                down={at === chosen.length - 1 ? undefined : move(at + 1)}
                remove={() => onChange(rest)}
              >
                <div className="min-w-0 flex-1 wrap-anywhere">
                  <div className="text-sm font-medium">{model?.name ?? id}</div>
                  <div className="text-xs text-muted-foreground">{model?.provider ?? "Not available"}</div>
                </div>
              </OrderRow>
            );
          })}
        </ol>
      )}
      <div className="flex">
        <PickerField
          label="Models"
          isLabeled={false}
          shown="Add model"
          isAsking={false}
          isOpen={available.length > 0}
          isUsual={false}
        >
          {(done) => (
            <Available
              label="models"
              placeholder="Search models…"
              targets={available.map(({ id, name, provider }) => ({ value: id, name, detail: provider }))}
              onAdd={(value) =>
                done(() => {
                  if (typeof value === "string") {
                    onChange([...chosen, value]);
                  }
                })
              }
            />
          )}
        </PickerField>
      </div>
    </FieldGroup>
  );
}
