import { BACKDROP } from "@loft/ui/dialog";
import { OutlineLines } from "@loft/ui/Outline";
import { SettingsOutline } from "@loft/ui/SettingsOutline";
import { cn } from "@loft/ui/utils";

import { OF_ONE_PAGE, PAGE, ROOM, SCROLLED, WINDOW } from "#/components/settings/frame.ts";

/** The outline of an agent while its code is still on the way. */
export const AgentToCome = () => (
  <div className="wait" data-coming="">
    <div className={BACKDROP} />
    <div className={ROOM}>
      <div className={cn(WINDOW, OF_ONE_PAGE)}>
        <OutlineLines lines={[14]} className="h-12 shrink-0 content-center px-5" />
        <div className={cn(SCROLLED, "border-t")}>
          <div className={PAGE}>
            <SettingsOutline />
          </div>
        </div>
      </div>
    </div>
  </div>
);
