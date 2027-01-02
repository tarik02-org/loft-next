import * as Schema from "effect/Schema";

import { ENV, InstanceRef, isLess, kindOf, Level, levelOf, standingOf } from "./Equipment.ts";
import type { EquipmentWord, Standing, Standpoint } from "./Equipment.ts";
import { PluginId } from "./Plugin.ts";
import { ProjectId } from "./ProjectId.ts";
import { usesPlugin } from "./Settings.ts";
import type { Resolved, Source } from "./Settings.ts";
import { SettingsPlace } from "./SettingsPlace.ts";
import { Zones } from "./Zones.ts";

/** Something that threads can work with. */
export const Instance = Schema.Struct({
  ref: InstanceRef,
  /** What people call it, where that is more than the name in `ref`. */
  title: Schema.optionalKey(Schema.String),
  /** Its kind for people: `MCP server`. */
  kindName: Schema.String,
  /** What it is for, on one line, for agents. Some of it may be others' words. */
  about: Schema.String,
  /** The same for people, where that is worded for agents. */
  shownAs: Schema.optionalKey(Schema.String),
  zones: Zones,
  projectId: Schema.optionalKey(ProjectId),
  /** Why it does not work now, as far as that is known. */
  problem: Schema.NullOr(Schema.String),
  /**
   * Its level where no place says anything, if that is another one than for its kind. One that comes with a plugin is On
   * where agents have that.
   */
  usual: Schema.NullOr(Schema.Union([Level, Schema.Struct({ plugin: PluginId })])),
  /** Those of its kind that a place can speak of together with it, by the key that settings have for them. */
  group: Schema.optionalKey(Schema.Struct({ key: Schema.String, name: Schema.String })),
  /** What has to be here too for it to be of any use, such as the environment that it runs in. */
  needs: Schema.optionalKey(InstanceRef),
  /** Set where nobody has trusted the host key of it, or of what it is reached through. */
  isUntrusted: Schema.optionalKey(Schema.Literal(true)),
  /** Its row in the settings. */
  place: SettingsPlace,
  /** Whether a place may say that it is the main one of its kind. */
  canBeMain: Schema.Boolean,
  canRename: Schema.Boolean,
  /** Whether it belongs to one conversation, and is nothing to the others. */
  isTemporary: Schema.Boolean,
  /** A person has turned it off: it is there for nobody, whatever is said of it. An environment says so as its problem. */
  isTurnedOff: Schema.optionalKey(Schema.Literal(true)),
});
export type Instance = typeof Instance.Type;

/** What people read of it, on one line; empty where there is nothing to say. */
export const saidToPeople = ({ about, shownAs }: Pick<Instance, "about" | "shownAs">): string => shownAs ?? about;

/** An instance as it is for a project. */
export interface Placed {
  readonly instance: Instance;
  readonly standing: Exclude<Standing, "outside">;
  /** By the settings. */
  readonly level: Level;
}

/** What decides how instances are for a project. */
export interface View {
  readonly zoneId: Standpoint["zoneId"];
  readonly words: ReadonlyArray<EquipmentWord>;
  readonly settings: Pick<Resolved, "equipment" | "plugins" | "projectIds"> &
    Partial<Pick<Resolved, "equipmentWithin" | "takenAlong">>;
  /** Refs of what a person brought in for the thread alone, in spite of the agent there that has them Off. */
  readonly broughtByHand?: { readonly agentId: string | undefined; readonly refs: ReadonlySet<string> };
  /** Refs of the environments that are attached there. Settings bring those only into new projects. */
  readonly attached: ReadonlySet<string>;
}

/** The same for a thread, by what is said for it alone: that comes before what is said for its project. */
export function withThreadWords<Seen extends Pick<View, "words" | "attached">>(
  view: Seen,
  said: ReadonlyArray<EquipmentWord>,
): Seen {
  if (said.length === 0) {
    return view;
  }
  const own = new Map(said.map((word) => [word.ref, word]));
  const isOwn = (ref: string, isHere: boolean) => own.get(InstanceRef.make(ref))?.isHere === isHere;
  const environments = said.filter(({ ref }) => kindOf(ref) === ENV);
  return {
    ...view,
    words: [...own.values(), ...view.words.filter(({ ref }) => !own.has(ref))],
    attached: new Set([
      ...[...view.attached].filter((ref) => !isOwn(ref, false)),
      ...environments.flatMap(({ ref, isHere }) => (isHere ? [ref] : [])),
    ]),
  };
}

const usualIn = (settings: View["settings"], usual: Instance["usual"]): Level | null => {
  return typeof usual === "object" && usual !== null ? (usesPlugin(settings, usual.plugin) ? "on" : "off") : usual;
};

const isOffByAgent = ({ level, source }: { readonly level: Level; readonly source: Source | undefined }): boolean =>
  level === "off" && source?.kind === "agent";

/** The level of an instance by the settings, and which place said it. */
export const levelIn = (
  settings: View["settings"],
  { ref, usual, group }: Pick<Instance, "usual" | "group"> & { readonly ref: string },
) => {
  const own = { usual: usualIn(settings, usual), group: group?.key };
  const spokenBy = (said: View["settings"]["equipment"]) => {
    const last = levelOf(said, ref, own);
    const ofAgent = levelOf(
      said.filter(({ source }) => source.kind === "agent"),
      ref,
      own,
    );
    // That of an agent holds more than that of a place: it takes away what is attached there too.
    return last.level === "off" && isOffByAgent(ofAgent) ? ofAgent : last;
  };
  return (settings.equipmentWithin ?? [])
    .flatMap(({ said, isForOff }) => {
      const one = spokenBy(said);
      return isForOff && (one.level !== "off" || one.source === undefined) ? [] : [one];
    })
    .reduce((least, one) => {
      const isTaken = one.level === "demand" && settings.takenAlong?.has(ref) === true;
      const isStricter = isLess(one.level, least.level) || (isOffByAgent(one) && !isOffByAgent(least));
      return isStricter && !isTaken ? one : least;
    }, spokenBy(settings.equipment));
};

const isHeldOff = (
  spoken: ReturnType<typeof levelIn>,
  { ref, broughtByHand }: { readonly ref: string; readonly broughtByHand: View["broughtByHand"] | undefined },
): boolean =>
  isOffByAgent(spoken) && !(broughtByHand?.agentId === spoken.source?.id && broughtByHand?.refs.has(ref) === true);

/** Whether an agent has the environment Off, though its project has it. */
export const isWithoutEnvironment = ({ settings, broughtByHand }: View, ref: InstanceRef): boolean =>
  isHeldOff(levelIn(settings, { ref, usual: null }), { ref, broughtByHand });

/** How an instance is for a project, and which place said its level. */
export function standingIn(
  { zoneId, words, settings, attached, broughtByHand }: View,
  instance: Pick<Instance, "ref" | "zones" | "projectId" | "usual" | "group" | "isTemporary" | "isTurnedOff">,
): { readonly standing: Standing; readonly level: Level; readonly source: Source | undefined } {
  const { ref, isTemporary, isTurnedOff } = instance;
  const { projectIds } = settings;
  const spoken = levelIn(settings, instance);
  const { level, source } = spoken;
  const isHeld = isHeldOff(spoken, { ref, broughtByHand });
  const word = words.find((one) => one.ref === ref && !(isHeld && one.isHere));
  const said = { level, source };
  if (kindOf(ref) !== ENV) {
    return isTurnedOff === true
      ? { ...said, standing: "outside" }
      : { ...said, standing: standingOf({ zoneId, projectIds, word, level }, instance) };
  }
  if (attached.has(ref) && !isHeld) {
    return { ...said, standing: "here" };
  }
  if (isTemporary) {
    return { ...said, standing: "outside" };
  }
  // Whatever was said when it was attached, it is not now.
  const away = word?.isHere === false ? word : undefined;
  const standing = standingOf({ zoneId, projectIds, word: away, level: level === "on" ? "demand" : level }, instance);
  return { ...said, standing };
}
