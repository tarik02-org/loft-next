import { cn } from "@loft/ui/utils";
import { CheckIcon } from "lucide-react";

/** Before a row of which several can be chosen: whether it is. */
export const Ticked = ({ isOn }: { readonly isOn: boolean }) => (
  <span
    aria-hidden
    className={cn(
      "grid size-4 shrink-0 place-items-center rounded-sm border",
      isOn ? "border-primary bg-primary text-primary-foreground" : "border-input",
    )}
  >
    {isOn && <CheckIcon className="size-3" />}
  </span>
);
