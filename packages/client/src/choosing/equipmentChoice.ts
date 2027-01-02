import type { EnvironmentId } from "@loft/domain/Environment";
import { ENV, SKILL, kindOf, nameOf } from "@loft/domain/Equipment";
import type { EquipmentWord } from "@loft/domain/Equipment";
import type { Instance, Placed } from "@loft/domain/Instance";
import type * as Settings from "@loft/domain/Settings";
import type { Command, Offer } from "@loft/plugin/client/Command";

import { useCommands, useMoreCommands } from "#/commands/offers.ts";
import { meant } from "#/commands/slash.ts";
import { LEVELS, matching, placed } from "#/equipment/equipment.ts";
import type { Written } from "#/equipment/equipment.ts";
import type { ForProject } from "#/queries/equipping.ts";
import { useEquipmentLists } from "#/queries/together.ts";

/** What a menu beside the message field of a thread has besides: that is changed for the thread alone. */
export interface OfThread {
  /** What is said for it beside its project. */
  readonly words: ReadonlyArray<EquipmentWord>;
  readonly forProject: ForProject;
}

const GROUPS = ["In this thread", "In this project", "On", "On demand", "Off"] as const;
export type Group = (typeof GROUPS)[number];

const groupOf = ({ instance: { ref }, standing, level }: Placed, ofThread: OfThread | undefined): Group => {
  switch (standing) {
    case "here":
      return ofThread?.words.some((word) => word.ref === ref && word.isHere) === true
        ? "In this thread"
        : level === "on"
          ? "On"
          : "In this project";
    case "demand":
      return "On demand";
    case "off":
    case "away":
      return "Off";
  }
};

/** What a search finds, by who has it here. */
export const groupsOf = (
  all: ReadonlyArray<Placed>,
  query: string,
  ofThread: OfThread | undefined,
): ReadonlyArray<readonly [Group, ReadonlyArray<Placed>]> => {
  const found = Map.groupBy(matching(all, query), (one) => groupOf(one, ofThread));
  return GROUPS.flatMap((group) => {
    const own = found.get(group);
    return own === undefined ? [] : [[group, own] as const];
  });
};

/** Skills are called by their names alone, as in messages, and servers as people do. */
export const shortName = ({ ref, title }: Pick<Instance, "ref" | "title">): string =>
  title ?? (kindOf(ref) === SKILL ? nameOf(ref) : ref);

const namesOf = ({ instance }: Placed) => [instance.ref, nameOf(instance.ref), shortName(instance)];

export const detailOf = ({ instance: { kindName }, standing }: Placed): string => {
  switch (standing) {
    case "here":
      return kindName;
    case "away":
      return "Removed";
    case "demand":
    case "off":
      return LEVELS[standing];
  }
};

interface EquipmentChoiceOptions {
  /** Where it is brought in: a project, or what will be one. For a thread, as that has it. */
  readonly at: Written;
  readonly settings: Settings.Resolved;
  /** Whether the commands mean this one. */
  readonly isCurrent: () => boolean;
  /** Shows what there is, with these words searched. */
  readonly onOpen: (words: string) => void;
  /** Brings it in, or sends it away. */
  readonly onSay: (instance: Instance, isHere: boolean) => void;
  /** The same for an environment, which is chosen beside it. */
  readonly onAttach: (id: EnvironmentId) => void;
}

/** What is there to work with, and all that a person can bring in or send away. */
export function useEquipmentChoice({ at, settings, isCurrent, onOpen, onSay, onAttach }: EquipmentChoiceOptions) {
  const lists = useEquipmentLists();
  const known = placed(lists, at, settings);
  const all = known.filter(({ instance: { ref } }) => kindOf(ref) !== ENV);
  const toggle = ({ instance, standing }: Placed) => {
    onSay(instance, standing !== "here");
  };
  const bringIn = (instance: Instance) => {
    const environment =
      kindOf(instance.ref) === ENV ? lists.environments.find(({ name }) => name === nameOf(instance.ref)) : undefined;
    if (environment === undefined) {
      onSay(instance, true);
    } else {
      onAttach(environment.id);
    }
  };
  useCommands(
    {
      "equipment.open": (called) => {
        const words = called?.text ?? "";
        const one = meant(known, words, namesOf);
        if (one === undefined || one.standing === "here") {
          onOpen(words);
        } else {
          bringIn(one.instance);
        }
      },
    },
    { when: isCurrent },
  );
  useMoreCommands(() =>
    isCurrent()
      ? all.map((one): { readonly command: Command; readonly offer: Offer } => ({
          command: {
            id: `equipment ${one.instance.ref}`,
            title: `${one.standing === "here" ? "Remove" : "Add"} ${shortName(one.instance)}`,
            words: one.instance.ref,
            group: "Equipment",
            keys: [],
          },
          offer: {
            isInDialog: false,
            when: isCurrent,
            run: () => {
              toggle(one);
            },
          },
        }))
      : [],
  );
  return {
    all,
    /** The names of what agents have here. */
    here: all.flatMap(({ standing, instance }) => (standing === "here" ? [shortName(instance)] : [])),
    toggle,
  };
}
