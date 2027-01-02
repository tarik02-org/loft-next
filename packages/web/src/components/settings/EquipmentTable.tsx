import { LEVELS, LEVEL_HINTS, matching, severalOf } from "@loft/client/equipment/equipment";
import { useRenameEquipment } from "@loft/client/queries/equipment";
import { useEquipment } from "@loft/client/queries/lists";
import { HERE } from "@loft/client/settings/settingsFor";
import { EVERYTHING, everyOf, kindOf, levelOf, nameOf } from "@loft/domain/Equipment";
import type { Level, SaidOf } from "@loft/domain/Equipment";
import { levelIn, saidToPeople } from "@loft/domain/Instance";
import type { Instance } from "@loft/domain/Instance";
import type * as Settings from "@loft/domain/Settings";
import { changedBy } from "@loft/domain/SettingsChange";
import type { SettingsPart } from "@loft/domain/SettingsPart";
import { availableIn } from "@loft/domain/EntityScope";
import { MenuButton } from "@loft/ui/ContextMenu";
import { ShownThing } from "@loft/ui/ShownThing";
import type { Fold } from "@loft/ui/Things";
import { Button } from "@loft/ui/button";
import { DialogPresence, FormDialog } from "@loft/ui/dialogs";
import { Field, text } from "@loft/ui/fields";
import { Empty, Note, State } from "@loft/ui/notes";
import { Select } from "@loft/ui/select";
import { FoldMark, fromOrReset, ListFilter, SettingsRow, SettingsSection, sourceName } from "@loft/ui/settingsLayout";
import { useIsSearched } from "@loft/ui/settingsSearch";
import { cn } from "@loft/ui/utils";
import * as Plural from "@loft/utils/Plural";
import { EllipsisIcon, PencilIcon } from "lucide-react";
import { useContext, useState } from "react";

import { AS_THERE, LevelSelect } from "#/components/settings/LevelSelect.tsx";
import type { usePlaceSettings } from "#/components/settings/place.tsx";
import { useFoldedGroups } from "#/components/settings/foldedGroups.ts";

type Spoken = ReturnType<typeof levelOf<Settings.Source>>;

/** From so many on they are searched. */
const MANY = 8;

const OF: Readonly<Record<SaidOf, (several: string) => string>> = {
  instance: () => "",
  // The row of the group says so itself.
  group: () => "",
  kind: (several) => `, for all ${several}`,
  everything: () => ", for everything",
};
/** Which place said a level, and whether it spoke of all of a kind, after "From"; nothing if none did. */
const saidBy = (source: Settings.Source | undefined, of: SaidOf, several: string) =>
  source === undefined
    ? {}
    : {
        from: `${source === HERE ? "here" : sourceName(source)}${OF[of](several)}`,
        // Whoever is here already needs no way.
        ...(source === HERE ? {} : { source }),
      };

interface LevelRowProps {
  /** For links: the ref of an instance. */
  readonly id?: string;
  readonly title: string;
  readonly words?: string;
  readonly description?: string | undefined;
  readonly problem?: string | null;
  /** Whether the place where an agent works has it Off, whatever the agent says. */
  readonly isOffThere?: boolean;
  /** What is said here; nothing if it is from elsewhere. */
  readonly said: Level | undefined;
  readonly isChanged: boolean;
  /** Nothing if nobody can tell, as it depends on where an agent works. */
  readonly level: Level | undefined;
  readonly from?: string;
  /** The place that `from` names. */
  readonly source?: Settings.Source;
  readonly onSay: (level: Level | undefined) => void;
  readonly onRename?: (() => void) | undefined;
  readonly isKind?: boolean;
  /** For one that others belong to. */
  readonly fold?: Fold;
}

function LevelRow({
  id,
  title,
  words = "",
  description,
  problem = null,
  isOffThere = false,
  said,
  isChanged,
  level,
  from,
  source,
  onSay,
  onRename,
  isKind,
  fold,
}: LevelRowProps) {
  return (
    <SettingsRow
      id={id ?? null}
      title={title}
      words={`${words} ${level === undefined ? AS_THERE : LEVELS[level]}`}
      description={
        description === undefined || description === "" ? undefined : (
          <span className="line-clamp-2">{description}</span>
        )
      }
      mark={fold && <FoldMark isOpen={fold.isOpen} />}
      onOpen={fold?.onToggle}
      isExpanded={fold?.isOpen}
      state={
        problem === null && !isOffThere ? undefined : (
          <>
            {problem !== null && <State tone="warning">Not working</State>}
            {isOffThere && <State tone="quiet">Off where it works</State>}
          </>
        )
      }
      {...fromOrReset(source?.enforced ? undefined : said, from, () => {
        onSay(undefined);
      })}
      source={source}
      isChanged={isChanged}
      control={
        <>
          <LevelSelect
            label={isKind === true ? `Default: ${title}` : `For agents: ${title}`}
            isSaid={said !== undefined}
            level={level}
            onSay={onSay}
          />
          {onRename !== undefined && (
            <MenuButton
              entries={[{ label: "Rename…", icon: PencilIcon, onSelect: onRename }]}
              render={<Button size="icon-xs" variant="ghost-muted" aria-label={`More for ${title}`} />}
            >
              <EllipsisIcon />
            </MenuButton>
          )}
        </>
      }
    >
      {problem !== null && (
        <div className="pt-1.5">
          <Note tone="warning">{problem}</Note>
        </div>
      )}
    </SettingsRow>
  );
}

interface GroupRow extends NonNullable<Instance["group"]> {
  readonly count: number;
}
/** Each group with those in it below, and then those that are in none. */
function byGroup(all: ReadonlyArray<Instance>): ReadonlyArray<GroupRow | Instance> {
  const rows: Array<GroupRow | Instance> = [];
  const groups = [...Map.groupBy(all, ({ group }) => group?.key).values()];
  for (const those of groups.toSorted((one, other) =>
    (one[0]?.group?.name ?? "").localeCompare(other[0]?.group?.name ?? ""),
  )) {
    const group = those[0]?.group;
    if (group !== undefined) {
      rows.push({ ...group, count: those.length }, ...those);
    }
  }
  return [...rows, ...all.filter(({ group }) => group === undefined)];
}

/** All that threads can work with, and how usual each is here: `docs/internals/equipment.md`. */
interface EquipmentTableProps {
  readonly part: SettingsPart;
  readonly place: Pick<
    ReturnType<typeof usePlaceSettings>,
    "settings" | "local" | "inherited" | "there" | "kind" | "zoneId" | "change"
  >;
}

export function EquipmentTable({ part, place }: EquipmentTableProps) {
  const { settings, local, inherited, zoneId, change } = place;
  const { equipment: own = {}, mains = {} } = settings;
  const together = place.there;
  const isOfAgent = place.kind === "agent";
  /** An agent without a place above it knows only what it says itself. */
  const isAlone = isOfAgent && zoneId === undefined;
  const known = ({ level, of, source }: Spoken) => ({
    level: isAlone && source === undefined ? undefined : level,
    of,
    source,
  });
  /** How it is here. What the place above an agent has Off stays so, also where the agent says something else. */
  const standing = (name: string, levelBy: (there: Settings.Resolved) => Spoken) => {
    const here = known(levelBy(together));
    const above = levelBy(inherited);
    const isHeld = isOfAgent && above.level === "off" && above.source !== undefined;
    return isHeld && own[name] === undefined
      ? { ...above, isOffThere: false }
      : { ...here, isOffThere: isHeld && here.level !== "off" };
  };

  const equipment = useEquipment();
  const isSearched = useIsSearched();
  const [written, setQuery] = useState("");
  const query = isSearched ? "" : written;
  const { id: cameFor } = useContext(ShownThing);
  const [renaming, setRenaming] = useState<Instance>();
  const folded = useFoldedGroups();

  const offered = equipment.filter(
    (one) => !one.isTemporary && (zoneId === undefined || availableIn(one, zoneId, together.projectIds)),
  );

  const choice = (name: string) => ({
    said: own[name],
    isChanged: local.equipment?.[name] !== undefined,
    onSay: (level: Level | undefined) => change(changedBy(settings, { equipment: { [name]: level ?? null } })),
  });

  const like = new Set(
    matching(
      offered.map((instance) => ({ instance })),
      query,
    ).map(({ instance }) => instance),
  );
  // One that somebody came for is shown whatever they have looked for before.
  const found = offered.filter((instance) => like.has(instance) || instance.ref === cameFor);
  const names = new Map<string, string>(equipment.map(({ ref, title }) => [ref, title ?? nameOf(ref)]));
  const withRow = new Set<string>([
    EVERYTHING,
    ...offered.flatMap(({ ref, group }) => [ref, everyOf(kindOf(ref)), ...(group === undefined ? [] : [group.key])]),
    ...equipment.flatMap(({ ref, isTemporary }) => (isTemporary ? [ref] : [])),
  ]);
  const strangers = Object.keys(own).filter((name) => !withRow.has(name));
  const usual = standing(EVERYTHING, (there) => levelOf(there.equipment, `${EVERYTHING}/${EVERYTHING}`));
  /** What is looked for is shown wherever it is. */
  const isOpen = (group: string) => isSearched || query !== "" || !folded.has(group);

  return (
    <SettingsSection
      {...part}
      {...(isOfAgent
        ? {}
        : {
            more: "Shows what is in this zone. Project settings override zone settings, and zone settings override general ones.",
          })}
      filter={
        // As long as it hides some, there has to be a way to take it back.
        (offered.length > MANY || query !== "") &&
        !isSearched && <ListFilter label="Search equipment" value={query} onChange={setQuery} />
      }
    >
      {query === "" && (
        <LevelRow
          isKind
          title="Everything"
          description={`${usual.level === undefined ? "" : `${LEVEL_HINTS[usual.level]}. `}Applies to everything not set below.`}
          {...choice(EVERYTHING)}
          level={usual.level}
          isOffThere={usual.isOffThere}
          {...saidBy(usual.source, "instance", "")}
        />
      )}
      {[...Map.groupBy(found, ({ ref }) => kindOf(ref))].map(([kind, all]) => {
        const [first] = all;
        if (first === undefined) {
          return null;
        }
        const several = severalOf(first);
        // As one of that kind is that nothing speaks of.
        const ofKind = standing(everyOf(kind), (there) => levelOf(there.equipment, `${kind}/${EVERYTHING}`));
        const above = inherited.mains.get(kind);
        const main = mains[kind] ?? above?.value;
        const chooseMain = (ref: Instance["ref"] | undefined) => {
          change(changedBy(settings, { mains: { [kind]: ref ?? null } }));
        };
        return (
          <section key={kind} aria-label={several} className="divide-y divide-border/50">
            <div className="bg-muted/72">
              <LevelRow
                isKind
                title={`All ${several}`}
                {...choice(everyOf(kind))}
                level={ofKind.level}
                isOffThere={ofKind.isOffThere}
                {...saidBy(ofKind.source, ofKind.of === "instance" ? "kind" : ofKind.of, several)}
              />
            </div>
            <div className={cn("divide-y divide-border/50", !isSearched && "ps-4")}>
              {!isOfAgent && first.canBeMain && all.length > 1 && (
                <SettingsRow
                  id={null}
                  title={`Default ${first.kindName}`}
                  description="Used when an agent doesn't say which one."
                  {...fromOrReset(local.mains?.[kind], above?.source, () => chooseMain(undefined))}
                  control={
                    <Select<Instance["ref"] | "">
                      aria-label={`Default of ${several}`}
                      className={cn("w-40", mains[kind] === undefined && "text-muted-foreground")}
                      options={[
                        ...(main === undefined ? [["", "None"] as const] : []),
                        ...all.map(({ ref, title = nameOf(ref) }) => [ref, title] as const),
                      ]}
                      value={main ?? ""}
                      onChange={(next) => {
                        if (next !== "") {
                          chooseMain(next);
                        }
                      }}
                    />
                  }
                />
              )}
              {byGroup(all).map((instance) => {
                if ("key" in instance) {
                  const { key, name, count } = instance;
                  const { level, of, source, isOffThere } = standing(key, (there) => levelOf(there.equipment, key));
                  return (
                    <LevelRow
                      key={key}
                      id={key}
                      isKind
                      title={name}
                      words={key}
                      fold={{
                        isOpen: isOpen(key),
                        onToggle: () => {
                          folded.toggle(key);
                        },
                      }}
                      description={Plural.count(count, first.kindName.toLowerCase())}
                      {...choice(key)}
                      level={level}
                      isOffThere={isOffThere}
                      {...saidBy(source, of, several)}
                    />
                  );
                }
                const { ref, problem, canRename } = instance;
                if (instance.group !== undefined && !isOpen(instance.group.key) && ref !== cameFor) {
                  return null;
                }
                const { level, of, source, isOffThere } = standing(ref, (there) => levelIn(there, instance));
                const row = (
                  <LevelRow
                    key={ref}
                    id={ref}
                    title={instance.title ?? nameOf(ref)}
                    words={`${ref} ${instance.kindName}`}
                    description={saidToPeople(instance)}
                    problem={problem}
                    {...choice(ref)}
                    level={level}
                    isOffThere={isOffThere}
                    // One that only follows its group says nothing that the row of that does not say.
                    {...(instance.group === undefined || of === "instance" || source?.kind === "preset"
                      ? saidBy(source, of, several)
                      : {})}
                    onRename={
                      canRename && place.kind !== "preset" && !isOfAgent
                        ? () => {
                            setRenaming(instance);
                          }
                        : undefined
                    }
                  />
                );
                return instance.group === undefined || isSearched ? (
                  row
                ) : (
                  <div key={ref} className="ps-12 sm:ps-14">
                    {row}
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
      {query !== "" && found.length === 0 && <Empty>No results</Empty>}
      {query === "" &&
        strangers.map((name) => (
          <LevelRow
            key={name}
            title={names.get(name) ?? name}
            words={name}
            description={
              names.has(name) || name.endsWith(EVERYTHING)
                ? "Not available here."
                : "Not available: its plugin is off, or it hasn't been added yet."
            }
            {...choice(name)}
            level={own[name] ?? "off"}
          />
        ))}
      <DialogPresence>
        {renaming === undefined ? undefined : (
          <RenameDialog
            instance={renaming}
            onClose={() => {
              setRenaming(undefined);
            }}
          />
        )}
      </DialogPresence>
    </SettingsSection>
  );
}

function RenameDialog({ instance: { ref }, onClose }: { readonly instance: Instance; readonly onClose: () => void }) {
  const rename = useRenameEquipment();
  return (
    <FormDialog
      title={`Rename ${ref}`}
      description="Settings and threads keep working with the new name. Rules that name it have to be changed by hand."
      action="Rename"
      onClose={onClose}
      onSubmit={(form) => rename.mutateAsync({ ref, name: text(form, "name") })}
    >
      <Field label="Name" name="name" required defaultValue={nameOf(ref)} />
    </FormDialog>
  );
}
