import { DialogTitle } from "@loft/ui/dialog";
import type { ReactNode } from "react";

interface OpenedHeadProps {
  /** What it is, as an icon. */
  readonly mark: ReactNode;
  readonly title: string;
  /** Said of it beside its name. What may be long there is cut with `min-w-0 truncate`. */
  readonly children?: ReactNode;
  /** At the other end, before what closes it. */
  readonly end?: ReactNode;
}

/** Over what is open in a dialog, in one line with what closes that, which stands over its end or its beginning. */
export const OpenedHead = ({ mark, title, children, end }: OpenedHeadProps) => (
  <header className="flex h-12 shrink-0 items-center gap-2 ps-5 pe-12 text-xs text-muted-foreground closes-left:ps-12 closes-left:pe-3 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-icon-muted">
    {mark}
    <DialogTitle className="min-w-16 truncate text-base text-foreground closes-left:ps-0">{title}</DialogTitle>
    {children}
    <div className="ms-auto flex shrink-0 items-center gap-1.5 ps-2">{end}</div>
  </header>
);
