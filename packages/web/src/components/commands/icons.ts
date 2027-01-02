import type { CommandId } from "@loft/client/commands/catalog";
import { MENTION_ICONS } from "@loft/ui/MentionChip";
import {
  ArrowRightLeftIcon,
  BotIcon,
  GaugeIcon,
  GitForkIcon,
  Minimize2Icon,
  ShieldCheckIcon,
  SquareSlashIcon,
  UserRoundIcon,
} from "lucide-react";
import type { ComponentType } from "react";

type Mark = ComponentType<{ readonly className?: string }>;

const ICONS: Readonly<Partial<Record<CommandId, Mark>>> = {
  "model.choose": BotIcon,
  "agent.choose": UserRoundIcon,
  "level.choose": ShieldCheckIcon,
  "thread.compact": Minimize2Icon,
  "thread.fork": GitForkIcon,
  "equipment.open": MENTION_ICONS.equipment,
  "thread.context": GaugeIcon,
  "thread.handOver": ArrowRightLeftIcon,
};
const ALL = new Map<string, Mark>(Object.entries(ICONS));

/** What stands before a command in the list of a message field. */
export const iconOf = (id: string): Mark => ALL.get(id) ?? SquareSlashIcon;
