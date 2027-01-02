import { useHandoverWays } from "@loft/client/queries/handover";
import { useLevels, useModels, useAllProfiles, useProjects, useTemplates, useZones } from "@loft/client/queries/lists";
import { changesNothing, staysBehind, useMoving } from "@loft/client/finding/moving";
import type { FamilyChange } from "@loft/client/projects/movingFamily";
import { plainNameOf } from "@loft/domain/Credential";
import type * as Project from "@loft/domain/Project";
import { factKey } from "@loft/domain/ProjectMove";
import type { Fact, KeptFor, MovePreview } from "@loft/domain/ProjectMove";
import { ModelTasks } from "@loft/plugin/client/ModelTasks";
import { Button } from "@loft/ui/button";
import { ViewDialog } from "@loft/ui/dialogs";
import { Failed, Note } from "@loft/ui/notes";
import { sourceName } from "@loft/ui/settingsLayout";
import * as Plural from "@loft/utils/Plural";
import { Spinner } from "@loft/ui/spinner";

import { ProjectList } from "#/components/projects/ProjectPicker.tsx";
import { describeFact } from "@loft/client/projects/projectFacts";
import { addedTo, placeOptionsIn } from "@loft/plugin/host/contributed";
import { usePlugins } from "#/plugins/plugins.ts";
import { useEngineNames } from "@loft/client/queries/engineNames";

export interface MoveDialogProps {
  /** One, or several at once, of which none is inside of another. */
  readonly projects: ReadonlyArray<Project.Project>;
  /** What is chosen at first; none for the top. */
  readonly target?: Project.ProjectId | null | undefined;
  readonly onClose: () => void;
  readonly onDone?: (() => void) | undefined;
}

/** Chooses what projects are to be inside of, with what that would change beside it. */
export function MoveDialog({ projects: moved, target: wanted, onClose, onDone }: MoveDialogProps) {
  const moving = useMoving(moved, wanted);
  const { target, name, previews, isKnown, isFetching } = moving;
  const isOne = moved.length === 1;
  return (
    <ViewDialog
      width="sm:max-w-3xl"
      title={moving.title}
      className="sm:grid-cols-2"
      closing="Cancel"
      actions={
        <Button
          isBusy={moving.isMoving}
          disabled={target === undefined || !isKnown || isFetching}
          onClick={() => {
            moving.move(() => {
              onClose();
              onDone?.();
            });
          }}
        >
          Move
        </Button>
      }
      onClose={onClose}
    >
      <div className="min-w-0 self-start overflow-hidden rounded-xl border border-border/60 bg-card">
        <ProjectList
          none={moving.isAtTheTop ? undefined : "None, move to the top"}
          projects={moving.offered}
          first={wanted ?? undefined}
          value={name === undefined ? target : undefined}
          naming={{ parentId: target ?? null, name, onName: moving.call }}
          onPick={moving.pick}
          className="max-sm:max-h-44 sm:h-80 sm:max-h-80"
        />
      </div>
      <div className="grid max-h-90 min-w-0 content-start gap-4 overflow-y-auto" aria-live="polite">
        {target !== undefined && isFetching && <Spinner size="sm" tone="muted" />}
        {!isFetching && <Failed error={moving.problem} />}
        {name !== undefined && (
          <p>
            “{name}” will be created for {isOne ? "this project" : "these projects"}.
          </p>
        )}
        {isKnown &&
          !isFetching &&
          previews.map(
            ({ data }, index) =>
              data !== undefined &&
              moved[index] !== undefined && (
                <section key={moved[index].id} aria-label={moved[index].name} className="grid content-start gap-4">
                  {!isOne && <h2 className="font-semibold">{moved[index].name}</h2>}
                  <Changes preview={data} family={moving.family?.get(moved[index].id)} />
                </section>
              ),
          )}
      </div>
    </ViewDialog>
  );
}

const enforcesLevel = (fact: Fact) => fact.setting === "level" && fact.source.enforced === true;

function Changes({ preview, family }: { readonly preview: MovePreview; readonly family: FamilyChange | undefined }) {
  const zones = useZones();
  const { comes, goes, kept, credentials, zone } = preview;
  const nameOf = (zoneId: MovePreview["zone"]["from"]) => zones.find(({ id }) => id === zoneId)?.name ?? "";
  const changed = family !== undefined && (family.gain.length > 0 || family.lose.length > 0);
  if (!changed && changesNothing(preview)) {
    return <p className="text-muted-foreground">Nothing changes for this project.</p>;
  }
  return (
    <>
      {zone.from !== zone.to && (
        <Note tone="warning">
          This moves the project from the zone {nameOf(zone.from)} to {nameOf(zone.to)}.{staysBehind(kept.stays)}
        </Note>
      )}
      {goes.some(enforcesLevel) && !comes.some(enforcesLevel) && (
        <Note tone="warning">Threads can use their own permission levels again.</Note>
      )}
      {changed && (
        <section className="grid gap-1 wrap-anywhere">
          <h3 className="font-medium">Thread visibility</h3>
          <p className="text-xs text-muted-foreground">
            Agents and subagents can find, read and message each other’s threads without asking by default. Other limits
            still apply.
          </p>
          {family.gain.length > 0 && <p>Gain: {family.gain.join(", ")}</p>}
          {family.lose.length > 0 && <p>Lose: {family.lose.join(", ")}</p>}
        </section>
      )}
      <Facts title="Gains" facts={comes} kept={kept.comes} credentials={credentials.comes} />
      <Facts title="Loses" facts={goes} kept={kept.goes} credentials={credentials.goes} />
    </>
  );
}

interface FactsProps {
  readonly title: string;
  readonly facts: ReadonlyArray<Fact>;
  readonly kept: ReadonlyArray<KeptFor>;
  readonly credentials: MovePreview["credentials"]["comes"];
}

/** So many are named, of what may be hundreds. */
const NAMED = 8;

function Facts({ title, facts, kept, credentials }: FactsProps) {
  const projects = useProjects();
  const { infos, contributed } = usePlugins();
  const lists = {
    models: useModels(),
    profiles: useAllProfiles(),
    templates: useTemplates(),
    levels: useLevels(),
    ways: useHandoverWays(),
    engine: useEngineNames(),
    plugins: infos ?? [],
    options: [
      ...addedTo(contributed, ModelTasks).map(({ thing: { name, title: called } }) => ({
        id: name,
        name: `Model of: ${called}`,
      })),
      ...placeOptionsIn(contributed).map(({ name, section, part, choices }) => ({
        id: name,
        name: `${section.title}: ${part.title}`,
        choices,
      })),
    ],
  };
  if (facts.length + kept.length + credentials.length === 0) {
    return null;
  }
  return (
    <section aria-label={title} className="grid gap-1.5">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      <ul className="grid gap-2">
        {facts.map((fact) => {
          const { title: what, value } = describeFact(fact, lists);
          return (
            <li key={factKey(fact)} className="min-w-0">
              <span className="flex items-baseline gap-2">
                <span className="min-w-0 flex-1 truncate font-medium">{what}</span>
                <span className="max-w-1/2 shrink-0 truncate text-xs text-muted-foreground">
                  {sourceName(fact.source)}
                </span>
              </span>
              <span className="line-clamp-3 text-xs wrap-anywhere text-muted-foreground">
                {value}
                {fact.source.enforced && " (enforced)"}
              </span>
            </li>
          );
        })}
        {kept.map(({ projectId, count, one, several }) => (
          <li key={`${projectId} ${one}`} className="flex items-baseline gap-2">
            <span className="min-w-0 flex-1 truncate font-medium">
              {count === 1 ? `One ${one}` : `${count} ${several}`}
            </span>
            <span className="max-w-1/2 shrink-0 truncate text-xs text-muted-foreground">
              project {projects.find(({ id }) => id === projectId)?.name}
            </span>
          </li>
        ))}
        {credentials.slice(0, NAMED).map(({ ref, projectId }) => (
          <li key={ref} className="flex items-baseline gap-2">
            <span className="min-w-0 flex-1 truncate font-medium">Credential {plainNameOf(ref)}</span>
            <span className="max-w-1/2 shrink-0 truncate text-xs text-muted-foreground">
              {projectId === null ? "zone" : `project ${projects.find(({ id }) => id === projectId)?.name ?? ""}`}
            </span>
          </li>
        ))}
        {credentials.length > NAMED && (
          <li className="text-xs text-muted-foreground">
            And {Plural.count(credentials.length - NAMED, "more credential")}
          </li>
        )}
      </ul>
    </section>
  );
}
