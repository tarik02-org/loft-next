import type { Trouble } from "@loft/client/message/trouble";
import type { Act, Notice } from "@loft/client/notices/notice";
import type { Banner } from "@loft/ui/Banners";
import { MenuButton } from "@loft/ui/ContextMenu";
import { CopyButton } from "@loft/ui/parts";
import { Button } from "@loft/ui/button";
import { cn } from "@loft/ui/utils";
import {
  CircleAlertIcon,
  CircleQuestionMarkIcon,
  EllipsisIcon,
  GaugeIcon,
  HourglassIcon,
  InboxIcon,
  PlugIcon,
  PowerOffIcon,
  PuzzleIcon,
  ServerIcon,
  SettingsIcon,
  ShieldQuestionIcon,
  StampIcon,
  UnplugIcon,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

const ICONS: Readonly<Record<Notice["kind"], LucideIcon>> = {
  allow: StampIcon,
  asked: CircleQuestionMarkIcon,
  computer: UnplugIcon,
  failed: CircleAlertIcon,
  gone: PuzzleIcon,
  held: InboxIcon,
  heldBack: HourglassIcon,
  host: ShieldQuestionIcon,
  limit: GaugeIcon,
  machine: ServerIcon,
  off: PowerOffIcon,
  offer: PlugIcon,
  turn: HourglassIcon,
};

/** Where there is no room for all, one is in a menu. */
const WITH_ROOM = "@max-[32rem]/composer:hidden";
const WITHOUT_ROOM = "hidden @max-[32rem]/composer:inline-flex";
/** A label that is longer than a phone is wide goes on below. */
const IN_LINES = "h-auto min-h-7 max-w-full whitespace-normal sm:h-auto sm:min-h-6";

function ActButton({ act: { label, name, look, isOff, problem, run } }: { readonly act: Act }) {
  if (look === "settings") {
    return (
      <Button size="icon-xs" variant="ghost-muted" aria-label={label} title={label} onClick={run}>
        <SettingsIcon className="size-3.5" />
      </Button>
    );
  }
  return (
    <>
      <Button
        size="xs"
        variant={look === "first" ? "outline" : "ghost-muted"}
        className={cn(IN_LINES, look === "least" && WITH_ROOM)}
        disabled={isOff}
        aria-label={name}
        title={problem}
        onClick={run}
      >
        {label}
      </Button>
      {look === "least" && (
        <MenuButton
          entries={[{ label, disabled: isOff, onSelect: run }]}
          render={
            <Button
              disabled={isOff}
              size="icon-xs"
              variant="ghost-muted"
              className={WITHOUT_ROOM}
              aria-label="More"
              title="More"
            />
          }
        >
          <EllipsisIcon />
        </MenuButton>
      )}
    </>
  );
}

/** `own` is what an app has for it besides. */
export function bannerOf(
  { kind, acts, ...said }: Notice,
  own: Pick<Partial<Banner>, "actions" | "icon" | "marks"> = {},
): Banner {
  const Icon = ICONS[kind];
  if (kind === "failed" && said.whole !== undefined) {
    return {
      ...said,
      whole: said.detail,
      isQuoted: false,
      icon: <Icon />,
      marks: <CopyButton text={said.whole} label="Copy" size="icon-xs" />,
      ...own,
    };
  }
  return { ...said, icon: <Icon />, actions: acts?.map((act) => <ActButton key={act.look} act={act} />), ...own };
}

export const bannersOf = (troubles: ReadonlyArray<Trouble>): ReadonlyArray<Banner> =>
  troubles.flatMap(({ title, error, reset }) =>
    error === null
      ? []
      : [
          {
            id: title,
            tone: "error",
            icon: <CircleAlertIcon />,
            title,
            detail: error.message,
            isQuoted: true,
            role: "alert",
            dismiss: { label: "Dismiss", run: reset },
          },
        ],
  );
