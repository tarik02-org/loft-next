import { offerOf } from "@loft/client/commands/offers";
import { useEnvironments } from "@loft/client/queries/lists";
import type { Project } from "@loft/domain/Project";
import type { Thread } from "@loft/domain/Thread";
import { TabKinds } from "@loft/plugin/web/Tab";
import { FoldChevron } from "@loft/ui/FoldChevron";
import { FolderIcon } from "lucide-react";
import { useContext } from "react";
import type { ReactNode } from "react";

import { OpenButtonContext } from "#/components/phone/openButton.ts";
import { addedTo } from "@loft/plugin/host/contributed";
import { usePlugins } from "#/plugins/plugins.ts";

interface HeadButtonProps {
  readonly label: string;
  /** By its ID. */
  readonly command: string;
  readonly children: ReactNode;
}

/** Does what the key does, where that can be done here. */
const HeadButton = ({ label, command, children }: HeadButtonProps) => (
  <button
    type="button"
    aria-label={label}
    className="flex w-10.5 cursor-pointer items-center justify-center outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:bg-accent [&_svg]:size-5"
    onClick={() => {
      offerOf(command, false)?.run();
    }}
  >
    {children}
  </button>
);

interface ThreadHeadProps {
  readonly thread: Thread;
  /** With the environments that the thread has. */
  readonly project: Project;
  readonly isOpen: boolean;
  /** Shows what there is to know of the thread. */
  readonly onOpen: () => void;
}

/** Over a conversation on a phone, which goes on under it: which thread it is, and what stands beside it elsewhere. */
export function ThreadHead({ thread, project, isOpen, onOpen }: ThreadHeadProps) {
  const environments = useEnvironments();
  const openButton = useContext(OpenButtonContext);
  const ofPlugins = addedTo(usePlugins().contributed, TabKinds).flatMap(({ thing: { entry } }) =>
    entry?.command === undefined || entry.overThread === undefined
      ? []
      : [{ title: entry.title, command: entry.command.id, Icon: entry.overThread }],
  );
  const names = environments
    .filter(({ id, isTurnedOff }) => isTurnedOff !== true && project.environmentIds.includes(id))
    .map(({ name }) => name);
  // A project speaks for its only thread, and says what one of several is in.
  const place = [
    ...(thread.agent === undefined ? [] : [thread.agent.name]),
    ...(project.name === thread.title ? [] : [project.name]),
    ...names,
  ].join(" · ");
  return (
    <>
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 z-20 cramped:hidden h-[calc(var(--strip-height)+--spacing(8))] bg-linear-to-b from-background from-55% to-transparent mask-b-from-70% backdrop-blur-sm"
      />
      <header
        data-thread-head=""
        className="absolute inset-x-0 top-0 z-20 flex select-none cramped:hidden h-(--strip-height) items-center gap-2 ps-13 pe-2"
      >
        <button
          type="button"
          aria-expanded={isOpen}
          aria-haspopup="dialog"
          className="min-w-0 flex-1 cursor-pointer rounded-(--control-radius) py-1 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onClick={onOpen}
        >
          <span className="flex items-center gap-1">
            <h1 className="min-w-0 truncate text-base leading-5 font-semibold">{thread.title}</h1>
            <FoldChevron isOpen={isOpen} points="down" className="size-4 shrink-0 text-muted-foreground" />
          </span>
          {place !== "" && <span className="block truncate text-xs text-muted-foreground">{place}</span>}
        </button>
        <div
          data-planned=""
          className="glass flex h-10 shrink-0 rounded-(--control-radius) border border-edge bg-popover/(--glass-opacity)"
        >
          {ofPlugins.map(({ title, command, Icon }) => (
            <HeadButton key={command} label={title} command={command}>
              <Icon aria-hidden />
            </HeadButton>
          ))}
          <HeadButton label="Files" command="files.toggle">
            <FolderIcon aria-hidden />
          </HeadButton>
          {openButton}
        </div>
      </header>
    </>
  );
}
