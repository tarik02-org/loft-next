import * as Schema from "effect/Schema";

import { availableIn } from "./EntityScope.ts";
import type { EntityScope } from "./EntityScope.ts";
import { PLUGIN_ID } from "./limits.ts";
import type { ProjectId } from "./Project.ts";
import type { ZoneId } from "./ZoneId.ts";

/** How usual something is in a place: `docs/internals/equipment.md` says what each means for agents and people. */
export const Level = Schema.Literals(["on", "demand", "off"]);
export type Level = typeof Level.Type;
/** Whether something is less usual on the one than on the other. */
export const isLess = (one: Level, other: Level): boolean =>
  Level.literals.indexOf(one) > Level.literals.indexOf(other);

/** Kinds of Loft's own. Others are the IDs of plugins. */
export const MCP = "mcp";
export const SKILL = "skill";
export const ENV = "env";

/** One thing that threads can work with, by its kind and its name: `mcp/grafana`. */
export const InstanceRef = Schema.String.check(
  Schema.isPattern(new RegExp(String.raw`^${PLUGIN_ID}/[A-Za-z0-9][\w.-]*$`)),
).pipe(Schema.brand("InstanceRef"));
export type InstanceRef = typeof InstanceRef.Type;
export const isInstanceRef = Schema.is(InstanceRef);

/** No equipment by itself: what new environments are made from, in rules about that. */
export const TEMPLATE = "template";
export const refOf = (kind: string, name: string): InstanceRef => InstanceRef.make(`${kind}/${name}`);
export const kindOf = (ref: string): string => ref.slice(0, ref.indexOf("/"));
export const nameOf = (ref: string): string => ref.slice(ref.indexOf("/") + 1);

/** What a place speaks of: an instance, a group of a kind (`skill/github.com/tides/skills/*`), all of it, or everything. */
export const EVERYTHING = "*";
export const everyOf = (kind: string): string => `${kind}/*`;
export const groupOf = (kind: string, name: string): string => `${kind}/${name}/*`;
/** The same of one that people have named. A key has no spaces, so names that differ only in such signs are one group. */
export const groupNamed = (kind: string, text: string): string => groupOf(kind, text.trim().replace(/[\s*/]+/g, "-"));
export const Levels = Schema.Record(
  Schema.String.check(
    Schema.isPattern(new RegExp(String.raw`^(?:\*|${PLUGIN_ID}/(?:\*|[A-Za-z0-9][\w.-]*|[^\s*]+/\*))$`)),
  ),
  Level,
);
export type Levels = typeof Levels.Type;

/** By the kind, the one that is meant where nobody says which. */
export const Mains = Schema.Record(Schema.String, InstanceRef);
export type Mains = typeof Mains.Type;

/** What holds where no place says anything. An instance may have a level of its own beside these. */
const USUAL: Levels = { [EVERYTHING]: "demand" };

/** Whether a place spoke of the instance itself, of its group, of its kind, or of everything. */
export type SaidOf = "instance" | "group" | "kind" | "everything";

export interface Spoken {
  readonly level: Level;
  readonly of: SaidOf;
}

const spokenIn = (levels: Levels, ref: string, group?: string): Spoken | undefined => {
  const own = levels[ref];
  if (own !== undefined) {
    return { level: own, of: "instance" };
  }
  const ofGroup = group === undefined ? undefined : levels[group];
  if (ofGroup !== undefined) {
    return { level: ofGroup, of: "group" };
  }
  const kind = levels[everyOf(kindOf(ref))];
  if (kind !== undefined) {
    return { level: kind, of: "kind" };
  }
  const all = levels[EVERYTHING];
  return all === undefined ? undefined : { level: all, of: "everything" };
};

/**
 * The level of an instance by what places say, given from the widest to the narrowest: place before place, and within
 * one the instance before its group before its kind before everything. `usual` is the instance's own, for where nobody
 * says anything.
 */
export function levelOf<Source>(
  places: ReadonlyArray<{ readonly source: Source; readonly value: Levels }>,
  ref: string,
  { usual, group }: { readonly usual?: Level | null; readonly group?: string | undefined } = {},
): Spoken & { readonly source: Source | undefined } {
  for (const { source, value } of places.toReversed()) {
    const spoken = spokenIn(value, ref, group);
    if (spoken !== undefined) {
      return { ...spoken, source };
    }
  }
  const own = usual ?? undefined;
  return {
    source: undefined,
    ...(own === undefined
      ? (spokenIn(USUAL, ref) ?? { level: "demand", of: "everything" })
      : { level: own, of: "instance" }),
  };
}

/** What a project says of an instance: that it was brought in, or sent away. */
export const EquipmentWord = Schema.Struct({
  ref: InstanceRef,
  isHere: Schema.Boolean,
  /** Who said it last. What an agent took is here only while its level is not Off. */
  by: Schema.Literals(["person", "agent"]),
});
export type EquipmentWord = typeof EquipmentWord.Type;

/** What is said of a thread that a work goes on in: for it alone, and for its project with what is attached there. */
export interface WordsOfThread {
  readonly projectId: ProjectId;
  readonly words: ReadonlyArray<EquipmentWord>;
  readonly ofProject: ReadonlyArray<EquipmentWord>;
}
/**
 * What a thread has from those that it was begun from, the nearest of them first: all that is here there, unless it has a
 * word of its own for that. Environments stay in their project: those who work in another one would find each other's
 * files, and share the memory of a sandbox.
 */
export function inheritedIn({ projectId, words, ofProject }: WordsOfThread, above: ReadonlyArray<WordsOfThread>) {
  const said = new Set([...words, ...ofProject].map(({ ref }) => ref));
  const inherited: Array<EquipmentWord> = [];
  const elsewhere = above.findIndex((one) => one.projectId !== projectId);
  const shared = above.flatMap((one, at) =>
    [...one.words, ...one.ofProject].filter(({ ref }) => elsewhere === -1 || at < elsewhere || kindOf(ref) !== ENV),
  );
  for (const word of shared) {
    if (!said.has(word.ref)) {
      said.add(word.ref);
      if (word.isHere) {
        inherited.push(word);
      }
    }
  }
  return inherited;
}

/**
 * How an instance is for a project:
 * - `here`;
 * - `demand`: an agent can take it, and policies say whether the person is asked;
 * - `off`: a person can bring it in, and no agent knows of it;
 * - `away`: the same, as a person sent it away;
 * - `outside`: it has nothing to do with it.
 */
export type Standing = "here" | "demand" | "off" | "away" | "outside";

export interface Standpoint {
  /** The one the project is in. */
  readonly zoneId: ZoneId;
  readonly projectIds: ReadonlyArray<ProjectId>;
  readonly word: Pick<EquipmentWord, "isHere" | "by"> | undefined;
  readonly level: Level;
}

export function standingOf({ zoneId, projectIds, word, level }: Standpoint, scope: EntityScope): Standing {
  if (!availableIn(scope, zoneId, projectIds)) {
    return "outside";
  }
  if (word?.isHere === false) {
    return "away";
  }
  if (word?.isHere === true && (word.by === "person" || level !== "off")) {
    return "here";
  }
  return level === "on" ? "here" : level;
}
