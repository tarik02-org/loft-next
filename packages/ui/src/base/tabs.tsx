import { useId } from "react";
import type { ReactNode } from "react";

import { cn } from "#/base/utils.ts";

interface TabsProps<Id extends string> {
  /** What they are about, for who cannot see what stands beside them. */
  readonly label: string;
  readonly options: ReadonlyArray<{ readonly id: Id; readonly name: string }>;
  readonly value: NoInfer<Id>;
  readonly className?: string;
  /** Of each of them. */
  readonly tabClassName?: string;
  readonly onChange: (id: Id) => void;
  /** What the chosen one shows. */
  readonly children: ReactNode;
}

/** Parts of one thing, of which one is shown, with a line under its name on the divider below all of them. */
export function Tabs<Id extends string>({
  label,
  options,
  value,
  className,
  tabClassName,
  onChange,
  children,
}: TabsProps<Id>) {
  const panel = useId();
  return (
    <>
      <div
        role="tablist"
        aria-label={label}
        className={cn("flex shrink-0 gap-1 shadow-[inset_0_-1px_var(--border)]", className)}
      >
        {options.map(({ id, name }, index) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={id === value}
            aria-controls={panel}
            id={`${panel}-${id}`}
            tabIndex={id === value ? 0 : -1}
            className={cn(
              "flex cursor-pointer items-center justify-center border-b-2 px-2 py-2 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
              id === value
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
              tabClassName,
            )}
            onKeyDown={(event) => {
              const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
              const next = (index + step + options.length) % options.length;
              const button = event.currentTarget.parentElement?.children[next];
              if (step !== 0 && button instanceof HTMLButtonElement) {
                event.preventDefault();
                button.focus();
                button.click();
              }
            }}
            onClick={() => {
              onChange(id);
            }}
          >
            {name}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={panel} aria-labelledby={`${panel}-${value}`} className="contents">
        {children}
      </div>
    </>
  );
}
