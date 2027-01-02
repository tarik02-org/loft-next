import { useCheckForUpdate, useStartAllUpdates, useStartUpdate } from "@loft/client/queries/updates";
import { scriptCommand, scriptCommandForWindows } from "@loft/domain/ownTls";
import type { SettingsPart } from "@loft/domain/SettingsPart";
import { goesWithAll, LOFT_ITSELF } from "@loft/domain/Updatable";
import type { Updatable, UpdatableId, UpdateDoing } from "@loft/domain/Updatable";
import { FoldChevron } from "@loft/ui/FoldChevron";
import { Fold } from "@loft/ui/Fold";
import { Button } from "@loft/ui/button";
import { Empty } from "@loft/ui/notes";
import { Command } from "@loft/ui/parts";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { cn } from "@loft/ui/utils";
import * as Duration from "effect/Duration";
import * as Plural from "@loft/utils/Plural";
import { useNavigate } from "@tanstack/react-router";
import { ArrowRightIcon, CheckIcon } from "lucide-react";
import { useState } from "react";

import { useSandboxFilter, WITH_UPDATE } from "#/components/environments/sandboxFilter.ts";
import { useShownSandboxes } from "#/components/environments/useSandboxes.ts";
import { toSettings, useOpenSettings } from "#/components/frame/SettingsLink.tsx";
import { ReleaseNotes } from "#/components/settings/ReleaseNotes.tsx";
import { Progress } from "#/components/settings/updateParts.tsx";
import { DoneButton } from "#/components/projects/ProjectRows.tsx";
import { noteStarted } from "#/connection/mayReload.ts";
import { host } from "#/host/here.ts";

/** Of the buttons that take the place of each other, and of how far it is: else the words beside them would break anew. */
const SAME_WIDTH = "min-w-24";

export const doingWords = (doing: UpdateDoing): string => {
  switch (doing._tag) {
    case "Waiting":
      return `Waits for ${Plural.count(doing.agents, "agent")} to finish`;
    case "Going":
      return doing.step;
    case "Later":
      return doing.when;
  }
};

/** What is to be known of one, in a line. */
const wordsOf = ({ newer, at, way, doing, problem, isUntested }: Updatable): string | undefined =>
  doing !== null
    ? doingWords(doing)
    : problem !== null
      ? newer === null
        ? problem
        : `Couldn't update: ${problem}`
      : newer === null
        ? undefined
        : way._tag === "Command" || way._tag === "Script"
          ? `Run this command on ${at ?? "its server"}`
          : isUntested === true
            ? "Loft wasn't tested with this version"
            : undefined;

const UpdatedMark = () => (
  <span
    role="status"
    className={cn(
      SAME_WIDTH,
      "inline-flex h-7 items-center justify-end gap-1.5 text-sm font-medium text-success-foreground sm:h-6 sm:text-xs",
    )}
  >
    <CheckIcon aria-hidden className="size-3.5 shrink-0 text-success" />
    Updated
  </span>
);

/** The one thing to press for it, or how far it is. The same wherever it is shown. */
export function UpdateControl({
  thing,
  onStart,
  onStartFailed,
}: {
  readonly thing: Updatable;
  readonly onStart?: (() => void) | undefined;
  readonly onStartFailed?: (() => void) | undefined;
}) {
  const { id, kind, name, at, newer, way, doing, problem } = thing;
  const start = useStartUpdate();
  const openSettings = useOpenSettings();
  const { place } = thing;
  if (doing?._tag === "Going" && doing.part !== null) {
    return <Progress part={doing.part} />;
  }
  if (newer === null || doing?._tag === "Later" || way._tag === "Command" || way._tag === "Script") {
    return null;
  }
  if (way._tag === "Look") {
    return place === null ? null : (
      <Button
        size="xs"
        variant="outline"
        className={SAME_WIDTH}
        onClick={() => {
          openSettings(place.page, place.row ?? undefined);
        }}
      >
        Review…
      </Button>
    );
  }
  const isWaiting = doing?._tag === "Waiting";
  const says = isWaiting || thing.waitMillis !== undefined ? "Update now" : problem === null ? "Update" : "Try again";
  return (
    <Button
      size="xs"
      variant="outline"
      className={SAME_WIDTH}
      aria-label={`${says}: ${at === null ? name : `${name} on ${at}`}`}
      isBusy={start.isPending || doing?._tag === "Going"}
      onClick={() => {
        if (kind === LOFT_ITSELF) {
          noteStarted();
        }
        onStart?.();
        start.mutate(
          { id, isNow: isWaiting },
          {
            failed: `Couldn't update ${name}`,
            ...(onStartFailed === undefined ? {} : { onError: onStartFailed }),
          },
        );
      }}
    >
      {says}
    </Button>
  );
}

function WhatsNew({ notes }: { readonly notes: NonNullable<Updatable["notes"]> }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="min-w-0 pt-1">
      <Button
        size="xs"
        variant="ghost-muted"
        className="-ms-1.5"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
        }}
      >
        <FoldChevron isOpen={open} className="size-3" />
        What's new
      </Button>
      <Fold open={open}>
        <div className="grid min-w-0 gap-2 py-2 text-sm">
          <ReleaseNotes {...notes} />
        </div>
      </Fold>
    </div>
  );
}

const remaining = (millis: number) => {
  const wait = Duration.millis(millis);
  return Duration.toDays(wait) >= 1
    ? Plural.count(Math.ceil(Duration.toDays(wait)), "day")
    : Duration.toHours(wait) >= 1
      ? Plural.count(Math.ceil(Duration.toHours(wait)), "hour")
      : Plural.count(Math.ceil(Duration.toMinutes(wait)), "minute");
};

function UpdatableRow({
  thing,
  isUpdated = false,
  onStart,
  onStartFailed,
}: {
  readonly thing: Updatable;
  readonly isUpdated?: boolean;
  readonly onStart?: (() => void) | undefined;
  readonly onStartFailed?: (() => void) | undefined;
}) {
  const { id, name, at, version, newer, way, doing } = thing;
  const words = wordsOf(thing);
  const isGoing = doing?._tag === "Going";
  const command =
    newer === null || doing !== null
      ? undefined
      : way._tag === "Command"
        ? way.text
        : way._tag === "Script"
          ? (way.isForWindows === true ? scriptCommandForWindows : scriptCommand)(window.location.origin, way)
          : undefined;
  return (
    <SettingsRow
      id={id}
      title={at === null ? name : `${name} on ${at}`}
      description={
        // Its step is where the versions were, and these keep the room: the words change every few seconds.
        <span role="status" className="grid *:[grid-area:1/1]">
          <span className={cn(isGoing && "invisible")}>
            {version}
            {newer !== null && (
              <>
                {" "}
                <ArrowRightIcon aria-label="to" className="inline size-3" /> {newer}
              </>
            )}
            {thing.waitMillis !== undefined && ` · Waiting ${remaining(thing.waitMillis)}`}
            {thing.isPinned && doing === null && " · Manual only"}
            {words !== undefined && !isGoing && ` · ${words}`}
          </span>
          {isGoing && <span>{words}</span>}
        </span>
      }
      control={
        isUpdated ? <UpdatedMark /> : <UpdateControl thing={thing} onStart={onStart} onStartFailed={onStartFailed} />
      }
    >
      {thing.notes !== undefined && <WhatsNew key={newer} notes={thing.notes} />}
      {command !== undefined && (
        <div className="pt-1.5">
          <Command text={command} label="Copy the command" />
        </div>
      )}
    </SettingsRow>
  );
}

/** What is updated elsewhere, one by one: a line that leads there. */
function LeadingElsewhere() {
  const navigate = useNavigate();
  const [, setFilter] = useSandboxFilter();
  const sandboxes = useShownSandboxes().filter(({ hasChanged }) => hasChanged).length;
  return (
    <>
      {sandboxes > 0 && (
        <SettingsRow
          id={null}
          title={`${Plural.count(sandboxes, "sandbox", "sandboxes")} ${sandboxes === 1 ? "has" : "have"} a newer template`}
          onOpen={() => {
            setFilter(WITH_UPDATE);
            void navigate({ to: "/sandboxes", search: toSettings(undefined) });
          }}
        />
      )}
    </>
  );
}

interface UpdatableListProps {
  readonly part: SettingsPart;
  readonly things: ReadonlyArray<Updatable>;
}

const isNews = ({ newer, doing, problem }: Updatable) => newer !== null || doing !== null || problem !== null;

interface TrackedUpdates {
  readonly before: ReadonlyArray<Updatable>;
  readonly started: ReadonlySet<UpdatableId>;
  readonly updated: ReadonlySet<UpdatableId>;
}

const nextTracked = (tracked: TrackedUpdates, things: ReadonlyArray<Updatable>): TrackedUpdates => {
  if (tracked.before === things) {
    return tracked;
  }

  const previous = new Map(tracked.before.map((one) => [one.id, one]));
  const started = new Set(tracked.started);
  const updated = new Set(tracked.updated);
  const present = new Set<UpdatableId>();

  for (const thing of things) {
    present.add(thing.id);
    const before = previous.get(thing.id);

    if (isNews(thing)) {
      updated.delete(thing.id);
      if (thing.problem !== null) {
        started.delete(thing.id);
      }
      continue;
    }

    // Loft also reports Going during a same-version server restart, so require its version to advance.
    const finished =
      thing.kind === LOFT_ITSELF
        ? before !== undefined && before.version !== thing.version
        : started.has(thing.id) ||
          (before !== undefined &&
            ((before.doing !== null && (before.newer !== null || before.version !== thing.version)) ||
              (before.newer !== null && before.version !== thing.version)));

    if (finished) {
      started.delete(thing.id);
      updated.add(thing.id);
    }
  }

  for (const id of started) {
    if (!present.has(id)) {
      started.delete(id);
    }
  }

  for (const id of updated) {
    if (!present.has(id)) {
      updated.delete(id);
    }
  }

  return { before: things, started, updated };
};

/** All that has versions: first what a person can do something about, and the rest out of the way. */
export function UpdatableList({ part, things }: UpdatableListProps) {
  const check = useCheckForUpdate();
  const startAll = useStartAllUpdates();
  const [showsRest, setShowsRest] = useState(false);
  const [tracked, setTracked] = useState<TrackedUpdates>(() => ({
    before: things,
    started: new Set(),
    updated: new Set(),
  }));

  const current = tracked.before === things ? tracked : nextTracked(tracked, things);
  if (current !== tracked) {
    setTracked(current);
  }

  const markStarted = (ids: ReadonlyArray<UpdatableId>) => {
    setTracked((state) => {
      const started = new Set(state.started);
      for (const id of ids) {
        started.add(id);
      }
      return { ...state, started };
    });
  };

  const unmarkStarted = (ids: ReadonlyArray<UpdatableId>) => {
    setTracked((state) => {
      const started = new Set(state.started);
      for (const id of ids) {
        started.delete(id);
      }
      return { ...state, started };
    });
  };

  const isShown = (one: Updatable) => isNews(one) || current.updated.has(one.id);
  const [shown, rest] = [things.filter(isShown), things.filter((one) => !isShown(one))];

  return (
    <SettingsSection
      {...part}
      action={
        <>
          <Button
            size="xs"
            variant="outline"
            isBusy={check.isPending}
            onClick={() => {
              host.desktop?.updateApp("check");
              check.mutate(undefined, { failed: "Couldn't check for newer versions" });
            }}
          >
            Check
          </Button>
          <Button
            size="xs"
            disabled={!things.some(goesWithAll)}
            isBusy={startAll.isPending}
            onClick={() => {
              const allIds = things.filter(goesWithAll).map(({ id }) => id);
              if (things.some((one) => one.kind === LOFT_ITSELF && goesWithAll(one))) {
                noteStarted();
              }
              markStarted(allIds);
              startAll.mutate(undefined, {
                failed: "Couldn't update everything",
                onError: () => {
                  unmarkStarted(allIds);
                },
              });
            }}
          >
            Update all
          </Button>
        </>
      }
    >
      {shown.length === 0 && <Empty>Everything is up to date.</Empty>}
      {shown.map((thing) => (
        <UpdatableRow
          key={thing.id}
          thing={thing}
          isUpdated={!isNews(thing) && current.updated.has(thing.id)}
          onStart={() => {
            markStarted([thing.id]);
          }}
          onStartFailed={() => {
            unmarkStarted([thing.id]);
          }}
        />
      ))}
      <LeadingElsewhere />
      {rest.length > 0 && (
        <div>
          <DoneButton
            open={showsRest}
            onToggle={() => {
              setShowsRest(!showsRest);
            }}
          >
            {rest.length} up to date
          </DoneButton>
          <Fold
            open={showsRest}
            className="divide-y divide-border/50 border-t border-border/50 max-md:divide-y-0 max-md:border-0"
          >
            {rest.map((thing) => (
              <UpdatableRow key={thing.id} thing={thing} />
            ))}
          </Fold>
        </div>
      )}
    </SettingsSection>
  );
}
