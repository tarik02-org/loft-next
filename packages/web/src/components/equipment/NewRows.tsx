import type { KnownEnvironment } from "@loft/client/equipment/environments";
import { machineState } from "@loft/client/equipment/machines";
import type { Template } from "@loft/domain/Template";
import { buttonVariants } from "@loft/ui/button";
import { SearchRow } from "@loft/ui/SearchList";
import { Spinner } from "@loft/ui/spinner";
import { cn } from "@loft/ui/utils";
import * as SearchWords from "@loft/utils/SearchWords";
import { CheckIcon } from "lucide-react";
import { Fragment } from "react";

import { NEW_WAYS, NOT_MADE, OF_TEMPLATE, WAYS } from "#/components/environments/newWays.ts";
import type { NewWay } from "#/components/environments/newWays.ts";
import { CREATE } from "#/components/environments/pastLimit.ts";
import { PickerGroup } from "#/components/equipment/PickerGroup.tsx";
import { ROW } from "#/components/equipment/pickerRow.ts";

/** What became of a press on a template. */
export type Making =
  | { readonly _tag: "Asked" }
  | {
      readonly _tag: "Failed";
      readonly why: string;
      /** Whether a person can have it all the same. */
      readonly mayPass: boolean;
    }
  /** It is attached, and may still be on its way, or not get there. */
  | { readonly _tag: "Made"; readonly environment: KnownEnvironment };

interface Told {
  readonly says: string;
  readonly is: "coming" | "there" | "wrong";
}
const toldOf = (making: Making): Told => {
  switch (making._tag) {
    case "Asked":
      return { says: "Creating", is: "coming" };
    case "Failed":
      return { says: `${NOT_MADE}: ${making.why}`, is: "wrong" };
    case "Made": {
      const { name, machine } = making.environment;
      const tone = machine === undefined ? undefined : machineState(machine).tone;
      return tone === "trouble"
        ? { says: `${name}: ${machine?.problem ?? "Lost"}`, is: "wrong" }
        : tone === "moving"
          ? { says: `Creating ${name}`, is: "coming" }
          : { says: `Added ${name}`, is: "there" };
    }
  }
};

/** It comes below the row that was pressed, which may be the last in sight. */
const bringIntoSight = (row: HTMLElement | null) => {
  row?.scrollIntoView({ block: "nearest" });
};

export interface FreshEnvironments {
  readonly templates: ReadonlyArray<Template>;
  readonly makingOf: (template: Template) => Making | undefined;
  readonly onMake: (template: Template, anyway?: boolean) => void;
  readonly onWay: (way: NewWay) => void;
}

const TITLE = "New environment";

const rowOfTemplate = ({ id }: Template) => `template ${id}`;
const rowPastLimit = ({ id }: Template) => `past limit ${id}`;
const rowOfWay = (way: NewWay) => `way ${way}`;
const mayPass = (making: Making | undefined) => making?._tag === "Failed" && making.mayPass;

/** What a search finds of them, and the rows that it has. */
export function foundNew({ templates, makingOf }: FreshEnvironments, words: ReadonlyArray<string>) {
  const found = templates.filter(({ name }) => SearchWords.areIn(name, words));
  const ways = WAYS.filter((way) => SearchWords.areIn(`${TITLE} ${NEW_WAYS[way].title}`, words));
  return {
    templates: found,
    ways,
    rows: [
      ...found.flatMap((one) =>
        mayPass(makingOf(one)) ? [rowOfTemplate(one), rowPastLimit(one)] : [rowOfTemplate(one)],
      ),
      ...ways.map(rowOfWay),
    ],
  };
}

interface NewRowsProps extends FreshEnvironments {
  readonly ways: ReadonlyArray<NewWay>;
}

/** All that a new environment can be: a press on a template makes a sandbox there and then, and its row says so. */
export function NewRows({ templates, ways, makingOf, onMake, onWay }: NewRowsProps) {
  if (templates.length + ways.length === 0) {
    return null;
  }

  return (
    <PickerGroup title={TITLE}>
      {templates.map((template) => {
        const making = makingOf(template);
        const told = making === undefined ? undefined : toldOf(making);
        // The focus stays on it, which it would not if it were off.
        const isTaken = making !== undefined && making._tag !== "Failed";
        return (
          <Fragment key={template.id}>
            <SearchRow
              value={rowOfTemplate(template)}
              aria-disabled={isTaken}
              className={cn(ROW, "flex-wrap gap-y-0", isTaken && "cursor-default")}
              onClick={() => {
                if (!isTaken) {
                  onMake(template);
                }
              }}
            >
              <OF_TEMPLATE.icon aria-hidden className="size-4 shrink-0 text-icon-muted" />
              <span className="min-w-12 flex-1 truncate">{template.name}</span>
              {told?.is !== "wrong" && (
                <span
                  role="status"
                  className="flex max-w-3/5 min-w-0 items-center gap-1.5 text-xs text-muted-foreground max-md:text-sm"
                >
                  {told?.is === "coming" && <Spinner size="xs" tone="muted" />}
                  {told?.is === "there" && <CheckIcon aria-hidden className="size-3 shrink-0" />}
                  <span className="truncate">{told?.says ?? OF_TEMPLATE.detail}</span>
                </span>
              )}
              {told?.is === "wrong" && (
                <span
                  role="alert"
                  className="w-full ps-6 pb-1.5 text-xs wrap-anywhere text-error-foreground max-md:ps-7"
                >
                  {told.says}
                </span>
              )}
            </SearchRow>
            {mayPass(making) && (
              <SearchRow
                ref={bringIntoSight}
                value={rowPastLimit(template)}
                className={cn(
                  buttonVariants({ size: "xs", variant: "outline" }),
                  "ms-8 mb-1.5 data-highlighted:bg-accent max-md:ms-9 pointer-coarse:h-10",
                )}
                onClick={() => {
                  onMake(template, true);
                }}
              >
                {CREATE}
              </SearchRow>
            )}
          </Fragment>
        );
      })}
      {ways.map((way) => {
        const { title, icon: Icon } = NEW_WAYS[way];
        return (
          <SearchRow
            key={way}
            value={rowOfWay(way)}
            className={ROW}
            onClick={() => {
              onWay(way);
            }}
          >
            <Icon aria-hidden className="size-4 shrink-0 text-icon-muted" />
            {title}
          </SearchRow>
        );
      })}
    </PickerGroup>
  );
}
