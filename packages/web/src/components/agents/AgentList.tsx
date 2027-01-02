import { EFFORTS } from "@loft/client/models/efforts";
import { modelFor } from "@loft/client/models/modelChoice";
import { useAddAgent, useRemoveAgent } from "@loft/client/queries/agents";
import { useAgents, useLevels, useModels, useProfiles } from "@loft/client/queries/lists";
import { LONGEST_NAME } from "@loft/domain/Agent";
import type { Agent } from "@loft/domain/Agent";
import type { AgentId } from "@loft/domain/AgentId";
import { levelNamed } from "@loft/domain/Level";
import { ALL_ZONES } from "@loft/domain/Zones";
import { useView } from "@loft/plugin/client/view";
import { ListSearch } from "@loft/plugin/kit/ListSearch";
import { AddButton } from "@loft/ui/AddButton";
import { Button } from "@loft/ui/button";
import { ContextMenu, MenuButton } from "@loft/ui/ContextMenu";
import type { MenuEntry } from "@loft/ui/ContextMenu";
import { ConfirmDialog, DialogPresence, FormDialog } from "@loft/ui/dialogs";
import { Field, text } from "@loft/ui/fields";
import { LevelIcon } from "@loft/ui/LevelIcon";
import { ListRow } from "@loft/ui/ListRow";
import { MakerMark } from "@loft/ui/MakerMark";
import { Empty } from "@loft/ui/notes";
import { Tip } from "@loft/ui/Tip";
import { cn } from "@loft/ui/utils";
import * as SearchWords from "@loft/utils/SearchWords";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { EllipsisIcon, EyeIcon, MessageSquareIcon, Trash2Icon, UserRoundIcon, WorkflowIcon } from "lucide-react";
import { useState } from "react";

import { DELETES } from "#/components/agents/words.ts";
import { agentPage } from "#/components/frame/SettingsLink.tsx";
import { useScopeLabel } from "#/components/settings/EntityScopeField.tsx";

/** What an agent has of its own, in words. */
function useFacts() {
  const models = useModels();
  const profiles = useProfiles();
  const levels = useLevels();
  const scopeLabel = useScopeLabel();

  return ({ settings: { model, effort, level }, projectId, zones = ALL_ZONES }: Agent) => {
    const profile = typeof model === "object" ? profiles.find(({ id }) => id === model.profile) : undefined;
    const found = typeof model === "object" ? undefined : modelFor(models, model, undefined);
    return {
      model:
        model === undefined
          ? effort && { name: `${EFFORTS[effort]} effort`, vendor: undefined, effort: undefined }
          : {
              name: profile?.name ?? found?.name ?? "Not available",
              vendor: found?.vendor,
              effort: effort && EFFORTS[effort],
            },
      level: level === undefined ? undefined : levelNamed(levels, level),
      place:
        projectId === undefined && zones._tag === "All"
          ? undefined
          : scopeLabel({ ...(projectId !== undefined && { projectId }), zones }),
    };
  };
}
type Facts = ReturnType<ReturnType<typeof useFacts>>;

const wordsOf = ({ name, description = "" }: Agent, { model, level, place = "" }: Facts) =>
  [name, description, model?.name ?? "", level?.name ?? "", place].join(" ");

/** All that one of them needs is a name. The rest is said once it is there, where each change is kept at once. */
function NewAgent({ onClose }: { readonly onClose: () => void }) {
  const add = useAddAgent();
  const navigate = useNavigate();
  return (
    <FormDialog
      title="New agent"
      description="You set up the rest next."
      action="Create"
      onClose={onClose}
      onSubmit={(form) => add.mutateAsync(text(form, "name")).then(({ id }) => navigate(agentPage(id)))}
    >
      <Field label="Name" name="name" required maxLength={LONGEST_NAME} placeholder="Reviewer" />
    </FormDialog>
  );
}

const USES = [
  ["thread", MessageSquareIcon, "You can choose it for threads", "You can't choose it for threads"],
  ["subagent", WorkflowIcon, "Other agents can give work to it", "Other agents can't give work to it"],
] as const;

/** Each at the same place in every row, and empty where the agent leaves it to where it works. */
function Marks({ uses, facts: { model, level } }: { readonly uses: Agent["uses"]; readonly facts: Facts }) {
  return (
    <div className="flex items-center gap-x-4 gap-y-1 text-faint-foreground max-md:text-sm max-sm:flex-wrap md:text-xs">
      <span className="flex items-center gap-1.5 empty:hidden sm:w-40 sm:empty:flex">
        {model !== undefined && (
          <Tip whenCut says={model.effort === undefined ? model.name : `${model.name}, ${model.effort}`}>
            <span className="flex min-w-0 items-center gap-1.5">
              {model.vendor !== undefined && <MakerMark vendor={model.vendor} className="size-3.5 opacity-70" />}
              <span className="truncate">
                {model.name}
                {model.effort !== undefined && <span className="opacity-75"> {model.effort}</span>}
              </span>
            </span>
          </Tip>
        )}
      </span>
      <span className="flex items-center gap-1.5 empty:hidden sm:w-24 sm:empty:flex">
        {level !== undefined && (
          <Tip says={`Goes no further than ${level.name}`}>
            <span className="flex min-w-0 items-center gap-1.5">
              <LevelIcon level={level.id} className="text-current" />
              <span className="truncate">{level.name}</span>
            </span>
          </Tip>
        )}
      </span>
      <span className="flex items-center gap-2">
        {USES.map(([use, Icon, can, cannot]) => {
          const says = uses.includes(use) ? can : cannot;
          return (
            <Tip key={use} says={says}>
              <span role="img" aria-label={says} className={cn("flex", !uses.includes(use) && "opacity-25")}>
                <Icon className="size-3.5" />
              </span>
            </Tip>
          );
        })}
      </span>
    </div>
  );
}

interface AgentRowProps {
  readonly agent: Agent;
  readonly facts: Facts;
  readonly onOpen: () => void;
  readonly onDelete: () => void;
}

function AgentRow({ agent: { id, name, description, uses }, facts, onOpen, onDelete }: AgentRowProps) {
  const entries: ReadonlyArray<MenuEntry> = [
    { label: "Open", icon: EyeIcon, onSelect: onOpen },
    "separator",
    { label: "Delete…", icon: Trash2Icon, destructive: true, onSelect: onDelete },
  ];
  return (
    <ContextMenu entries={() => entries} render={<div />}>
      <ListRow
        id={id}
        mark={<UserRoundIcon aria-hidden className="size-4" />}
        title={name}
        badge={
          facts.place !== undefined && (
            <span className="min-w-0 truncate text-xs text-faint-foreground max-md:text-sm">{facts.place}</span>
          )
        }
        note={description}
        state={<Marks uses={uses} facts={facts} />}
        onOpen={onOpen}
        controls={
          <MenuButton
            entries={entries}
            render={<Button size="icon-xs" variant="ghost-muted" aria-label={`More for ${name}`} />}
          >
            <EllipsisIcon />
          </MenuButton>
        }
      />
    </ContextMenu>
  );
}

type Asked = { readonly kind: "add" } | { readonly kind: "delete"; readonly id: AgentId; readonly name: string };

/** All agents, each with what it is for and what it has of its own. */
export function AgentList() {
  const agents = useAgents();
  const factsOf = useFacts();
  const remove = useRemoveAgent();
  const navigate = useNavigate();
  const [typed, setTyped] = useView("agents/words", Schema.String, "");
  const [asked, setAsked] = useState<Asked>();
  const words = SearchWords.of(typed);
  const found = agents
    .map((agent) => ({ agent, facts: factsOf(agent) }))
    .filter(({ agent, facts }) => SearchWords.areIn(wordsOf(agent, facts), words));
  const add = (
    <AddButton
      to="Agents"
      adds={() => {
        setAsked({ kind: "add" });
      }}
    />
  );
  const close = () => {
    setAsked(undefined);
  };

  return (
    <>
      {agents.length === 0 ? (
        <section aria-label="Agents" className="grid justify-items-center">
          <Empty>
            No agents yet. An agent is who does the work: instructions, a model, equipment and limits, under a name.
            Threads work without one.
          </Empty>
          {add}
        </section>
      ) : (
        <section aria-label="Agents" className="flex flex-1 flex-col gap-1 text-sm">
          <ListSearch
            what="agents"
            words={typed}
            onWords={setTyped}
            groups={[]}
            chosen={[]}
            onChoose={() => undefined}
            end={<div className="ms-auto flex items-center gap-2 sm:h-7.5">{add}</div>}
          />
          {found.length === 0 && <p className="px-2 py-2 text-muted-foreground max-md:text-base">No results</p>}
          {found.map(({ agent, facts }) => (
            <AgentRow
              key={agent.id}
              agent={agent}
              facts={facts}
              onOpen={() => {
                void navigate(agentPage(agent.id));
              }}
              onDelete={() => {
                setAsked({ kind: "delete", id: agent.id, name: agent.name });
              }}
            />
          ))}
        </section>
      )}
      <DialogPresence>
        {asked === undefined ? undefined : asked.kind === "add" ? (
          <NewAgent onClose={close} />
        ) : (
          <ConfirmDialog
            title={`Delete ${asked.name}?`}
            description={DELETES}
            action="Delete"
            onConfirm={() => remove.mutateAsync(asked.id)}
            onClose={close}
          />
        )}
      </DialogPresence>
    </>
  );
}
