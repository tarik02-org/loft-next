import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { useRemoveAgent } from "@loft/client/queries/agents";
import { useAgents } from "@loft/client/queries/lists";
import type { Agent } from "@loft/domain/Agent";
import type { AgentId } from "@loft/domain/AgentId";
import { ALL_ZONES } from "@loft/domain/Zones";
import { AppPage } from "@loft/ui/AppPage";
import { Button } from "@loft/ui/button";
import { MenuButton } from "@loft/ui/ContextMenu";
import { ConfirmDialog, DialogPresence, Modal, ModalView } from "@loft/ui/dialogs";
import { KEEPS_SCROLL } from "@loft/ui/pages";
import { ChangedContext, PageAroundContext, SearchedContext } from "@loft/ui/settingsSearch";
import { Tip } from "@loft/ui/Tip";
import { useUnsavedWithin } from "@loft/ui/unsaved";
import { cn } from "@loft/ui/utils";
import { EllipsisIcon, Trash2Icon, UserRoundIcon, XIcon } from "lucide-react";
import { useRef, useState } from "react";
import type { ReactNode } from "react";

import { AboutAgent } from "#/components/agents/AboutAgent.tsx";
import { AgentFields } from "#/components/agents/AgentFields.tsx";
import { DELETES } from "#/components/agents/words.ts";
import { OpenedHead } from "#/components/frame/OpenedHead.tsx";
import { Missing } from "#/components/frame/PageTrouble.tsx";
import { useScopeLabel } from "#/components/settings/EntityScopeField.tsx";
import { OF_ONE_PAGE, PAGE, SCROLLED } from "#/components/settings/frame.ts";
import { ChangedButton, NoneFound, NOTHING_CHANGED } from "#/components/settings/onlyChanged.tsx";
import { AgentPlace, EditingPlace } from "#/components/settings/place.tsx";
import { SettingsFrame } from "#/components/settings/SettingsFrame.tsx";

const AROUND = { words: "", isPart: true };
/** Without words, sections that have nothing left are gone too. */
const ONLY_CHANGED = { words: [], around: "", isWhole: false };
const NONE = "This agent doesn't exist";

interface AgentViewProps {
  readonly id: AgentId;
  /** Whether it has all of a phone, and is no dialog. */
  readonly isPage?: boolean;
  /** To what is under it, or the list. */
  readonly onClose: () => void;
}

/** An agent: what it is, and what it changes where it works. */
export function AgentView({ id, isPage = false, onClose }: AgentViewProps) {
  const found = useAgents().find((one) => one.id === id);
  const remove = useRemoveAgent();
  const [isLeaving, setIsLeaving] = useState(false);
  const [last, setLast] = useState(found);
  if (found !== undefined && found !== last) {
    setLast(found);
  }
  // One that is deleted here is gone from the list before this is out of sight.
  const agent = found ?? (isLeaving ? last : undefined);
  if (agent === undefined) {
    return isPage ? (
      <Missing says={NONE} actions={[{ name: "All agents", onAct: onClose }]} />
    ) : (
      <Modal onClose={onClose}>
        <ModalView title={NONE} closing="Close" onClose={onClose} />
      </Modal>
    );
  }
  return (
    <AgentPlace value={agent}>
      <EditingPlace value={undefined}>
        <Shown
          agent={agent}
          isPage={isPage}
          onClose={onClose}
          onDelete={() => {
            setIsLeaving(true);
            return remove.mutateAsync(id).then(onClose);
          }}
        />
      </EditingPlace>
    </AgentPlace>
  );
}

interface ShownProps {
  readonly agent: Agent;
  readonly isPage: boolean;
  readonly onClose: () => void;
  readonly onDelete: () => Promise<void>;
}

function Shown({ agent, isPage, onClose, onDelete }: ShownProps) {
  const [onlyChanged, setOnlyChanged] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const toggle = () => {
    setOnlyChanged(!onlyChanged);
  };
  const isNothing = onlyChanged && Object.keys(agent.settings).length === 0;

  const actions = (
    <>
      <ChangedButton compact isOn={onlyChanged} onToggle={toggle} />
      <MenuButton
        entries={[
          {
            label: "Delete…",
            icon: Trash2Icon,
            destructive: true,
            onSelect: () => {
              setIsDeleting(true);
            },
          },
        ]}
        render={
          <Button
            size="icon-sm"
            variant="ghost-muted"
            className="max-md:size-11"
            aria-label={`More for ${agent.name}`}
          />
        }
      >
        <EllipsisIcon />
      </MenuButton>
    </>
  );
  const rows = (
    <PageAroundContext value={AROUND}>
      {!onlyChanged && <AboutAgent agent={agent} />}
      <ChangedContext value={onlyChanged}>
        <SearchedContext value={onlyChanged ? ONLY_CHANGED : undefined}>
          {isNothing ? <NoneFound {...NOTHING_CHANGED} onAct={toggle} /> : <AgentFields />}
        </SearchedContext>
      </ChangedContext>
    </PageAroundContext>
  );
  const dialogs = (
    <>
      <DialogPresence>
        {isDeleting ? (
          <ConfirmDialog
            title={`Delete ${agent.name}?`}
            description={DELETES}
            action="Delete"
            onConfirm={onDelete}
            onClose={() => {
              setIsDeleting(false);
            }}
          />
        ) : undefined}
      </DialogPresence>
    </>
  );

  return isPage ? (
    <AppPage
      name={`agent ${agent.id}`}
      title={<h1 className="truncate">{agent.name}</h1>}
      actions={<div className="flex items-center gap-1">{actions}</div>}
    >
      {rows}
      {dialogs}
    </AppPage>
  ) : (
    <AgentDialog agent={agent} actions={actions} onClose={onClose}>
      {rows}
      {dialogs}
    </AgentDialog>
  );
}

/** Settings that are opened from an agent come in its place, and lead back to where somebody was in it. */
const left = { id: "", top: 0 };
const keepsPlace = (id: AgentId) => (scroller: HTMLDivElement | null) => {
  if (scroller === null) {
    return;
  }
  scroller.scrollTop = left.id === id ? left.top : 0;
  const keep = () => {
    Object.assign(left, { id, top: scroller.scrollTop });
  };
  scroller.addEventListener("scroll", keep, { passive: true });
  return () => {
    scroller.removeEventListener("scroll", keep);
  };
};
const forgetPlace = () => {
  left.id = "";
};

interface AgentDialogProps {
  readonly agent: Agent;
  readonly actions: ReactNode;
  readonly onClose: () => void;
  readonly children: ReactNode;
}

/** As the settings, without the list of pages at their side. */
function AgentDialog({ agent, actions, onClose, children }: AgentDialogProps) {
  const scopeLabel = useScopeLabel();
  const isEverywhere = agent.projectId === undefined && (agent.zones ?? ALL_ZONES)._tag === "All";
  const popup = useRef<HTMLDivElement>(null);
  const [scroller] = useState(() => keepsPlace(agent.id));
  return (
    <SettingsFrame
      label={`Agent: ${agent.name}`}
      className={OF_ONE_PAGE}
      popup={popup}
      own={useUnsavedWithin()}
      onClose={() => {
        forgetPlace();
        onClose();
      }}
    >
      <OpenedHead mark={<UserRoundIcon aria-hidden />} title={agent.name} end={actions}>
        {!isEverywhere && <span className="min-w-0 truncate">{scopeLabel(agent)}</span>}
      </OpenedHead>
      <Tip says="Close (Esc)">
        <DialogPrimitive.Close
          aria-label="Close"
          className="absolute end-2 top-2.5 closes-left:start-2 closes-left:end-auto"
          render={<Button size="icon-sm" variant="ghost" />}
        >
          <XIcon />
        </DialogPrimitive.Close>
      </Tip>
      <div ref={scroller} data-anchor="agent" {...{ [KEEPS_SCROLL]: "agent" }} className={cn(SCROLLED, "border-t")}>
        <div className={PAGE}>{children}</div>
      </div>
    </SettingsFrame>
  );
}
