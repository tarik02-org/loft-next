import { mergeProps } from "@base-ui/react/merge-props";
import type { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { useRender } from "@base-ui/react/use-render";
import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import { createContext, useContext } from "react";
import type { ComponentProps, ReactNode } from "react";

import { Popover, PopoverPopup, PopoverTrigger } from "#/base/popover.tsx";
import { Sheet, SHEET_ROW } from "#/base/Sheet.tsx";
import { Tip, titled } from "#/base/Tip.tsx";
import { cn } from "#/base/utils.ts";

const control = cva(
  [
    "relative inline-flex h-7 shrink-0 cursor-pointer items-center justify-center rounded-(--control-radius) border border-transparent whitespace-nowrap outline-none",
    "hover:bg-accent hover:text-foreground data-popup-open:bg-accent data-pressed:bg-accent [&:active:not([aria-haspopup])]:scale-[0.97]",
    "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background focus-visible:ring-inset",
    "disabled:pointer-events-none disabled:opacity-64",
    // It is pressed around itself too, where it is smaller than a finger needs.
    "after:absolute after:size-full after:min-h-[24px] after:min-w-[24px] pointer-coarse:after:min-h-11 pointer-coarse:after:min-w-11",
    "[&_svg]:pointer-events-none [&_svg]:shrink-0",
  ],
  {
    variants: {
      size: {
        /** In the message field. */
        sm: "gap-1.5 px-2 text-base font-medium text-foreground/80 sm:text-sm [&_svg]:-mx-0.5 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-muted-foreground",
        /** In the row under it. */
        xs: "gap-1 px-1.75 text-sm font-normal text-foreground/70 sm:h-6 sm:text-xs dark:text-muted-foreground [&_svg:not([class*='size-'])]:size-4 sm:[&_svg:not([class*='size-'])]:size-3.5",
      },
    },
    defaultVariants: { size: "sm" },
  },
);

/** Set where the controls are rows of a sheet, as on a phone: what closes that. */
export const ControlRowsContext = createContext<(() => void) | undefined>(undefined);

/** The icon, the name, and at the end what is chosen now. */
const ROW =
  "text-muted-foreground *:order-2 *:shrink-99 [&>.lucide-chevron-down]:hidden [&>svg:first-child]:order-none [&>svg:not(:first-child)]:size-4";

type ComposerControlProps = useRender.ComponentProps<"button"> &
  VariantProps<typeof control> & {
    /** What it is, as a row of a sheet. */
    readonly rowName?: string;
    /** Whether it leads away from the page that it is on. */
    readonly leaves?: boolean;
  };

/** A button of the message field, or of the row under it: quieter than others, and close to the one beside it. */
export function ComposerControl({
  size,
  className,
  render,
  rowName,
  leaves = false,
  children,
  ...given
}: ComposerControlProps) {
  const closeRows = useContext(ControlRowsContext);
  const isRow = closeRows !== undefined;
  // It is said by `titled`, and not by the browser.
  const { title: _title, ...props } = given;
  const element = useRender({
    defaultTagName: "button",
    render,
    props: mergeProps<"button">(
      {
        type: render === undefined ? "button" : undefined,
        className: isRow ? cn(SHEET_ROW, ROW) : cn(control({ size }), className),
        children: isRow ? (
          <>
            {children}
            <span className="order-1! me-auto min-w-0 shrink! truncate text-foreground">{rowName}</span>
          </>
        ) : (
          children
        ),
        onClick: leaves ? closeRows : undefined,
      },
      props,
    ),
  });
  return titled(element, given);
}

interface ComposerPickerProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean, details?: PopoverPrimitive.Root.ChangeEventDetails) => void;
  readonly control: Pick<ComposerControlProps, "aria-label" | "className" | "rowName">;
  readonly trigger: ReactNode;
  readonly tip: Pick<ComponentProps<typeof Tip>, "whenCut" | "says">;
  readonly popup: Pick<
    ComponentProps<typeof PopoverPopup>,
    "side" | "align" | "width" | "className" | "finalFocus" | "onKeyDown"
  >;
  readonly sheet: false | Pick<ComponentProps<typeof Sheet>, "label" | "isWhole">;
  readonly children: ReactNode;
}

/** A choice under the message field. The list supplies its own heading and actions on a phone. */
export function ComposerPicker({
  open,
  onOpenChange,
  control: button,
  trigger,
  tip,
  popup,
  sheet,
  children,
}: ComposerPickerProps) {
  return sheet ? (
    <>
      <ComposerControl
        size="xs"
        {...button}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => onOpenChange(true)}
      >
        {trigger}
      </ComposerControl>
      <Sheet {...sheet} open={open} onOpenChange={(next) => onOpenChange(next)}>
        {children}
      </Sheet>
    </>
  ) : (
    <Popover open={open} onOpenChange={onOpenChange}>
      <Tip {...tip}>
        <PopoverTrigger render={<ComposerControl size="xs" {...button} />}>{trigger}</PopoverTrigger>
      </Tip>
      <PopoverPopup padding="none" align="start" side="top" {...popup}>
        {children}
      </PopoverPopup>
    </Popover>
  );
}
