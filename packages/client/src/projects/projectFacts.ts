import { NOT_SIGNED } from "@loft/domain/CommitSettings";
import type { CommitSettings } from "@loft/domain/CommitSettings";
import { describeThing, WORDS } from "@loft/domain/accessWords";
import type { Fact } from "@loft/domain/ProjectMove";
import type { EngineId } from "@loft/domain/Engine";
import { levelNamed } from "@loft/domain/Level";
import type { Level } from "@loft/domain/Level";
import type { Model } from "@loft/domain/Model";
import { ANY_MODEL, modelNamed, restrictionInWords, whichInWords } from "@loft/domain/Restriction";
import { limitInWords, settingsInWords } from "#/models/settingsWords.ts";
import { repositoryOf } from "@loft/domain/Repository";
import { NO_APPROVER, NOTHING } from "@loft/domain/Settings";
import type { Unanswered } from "@loft/domain/Settings";
import type { MachineSettings } from "@loft/domain/Retention";
import { chosenIn } from "@loft/domain/Profile";
import type { Chosen } from "@loft/domain/Profile";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

import { LEVELS } from "#/equipment/equipment.ts";
import { wayName } from "#/models/handoverWays.ts";
import { calledServer } from "#/connection/serverTitles.ts";

interface Named {
  readonly id: string;
  readonly name: string;
}
interface Names {
  readonly models: ReadonlyArray<Pick<Model, "id" | "name" | "made">>;
  readonly profiles: ReadonlyArray<Named>;
  readonly templates: ReadonlyArray<Named>;
  readonly levels: ReadonlyArray<Level>;
  /** Those to hand a conversation over. */
  readonly ways: ReadonlyArray<Named>;
  readonly engine: (id: EngineId) => string;
  readonly plugins: ReadonlyArray<Named & { readonly approver?: string }>;
  /** What can be set of plugins. */
  readonly options: ReadonlyArray<
    Named & { readonly choices?: ReadonlyArray<{ readonly value: Schema.Json; readonly name: string }> }
  >;
}

export const settleWait = (hours: number) => {
  if (hours % 24 === 0) {
    const days = hours / 24;
    return { amount: days, unit: "days", text: `${days} ${days === 1 ? "day" : "days"}` } as const;
  }
  if (Number.isInteger(hours)) {
    return { amount: hours, unit: "hours", text: `${hours} ${hours === 1 ? "hour" : "hours"}` } as const;
  }
  const minutes = Math.round(hours * 60);
  return { amount: minutes, unit: "minutes", text: `${minutes} min` } as const;
};

const TITLES = {
  instructions: "Instructions",
  model: "Model",
  effort: "Effort",
  speed: "Speed",
  subagentModel: "Model for subagents",
  smallModel: "Default model for tasks",
  imageModel: "What makes images",
  speechModel: "What writes down speech",
  speechInstructions: "Dictation instructions",
  handover: "Handoff",
  settleAfterDays: "Settle after, days",
  settleWhenDone: "Settle when the work is done",
  settleDoneAfterHours: "Settle after the work is done",
  eventWakesPerMinute: "Wake-ups per minute",
  eventWakesPerHour: "Wake-ups per hour",
  startedAtOnce: "Started work at once",
  isQuiet: "Muted",
  level: "Permission level",
  approver: "Approver",
  approverInstructions: "Approver instructions",
  unanswered: "Without your answer",
  template: "Template",
  repositories: "Repository",
} as const;
/** What an agent does then. */
export const UNANSWERED: Readonly<Record<Unanswered, string>> = {
  goOn: "Continue without it",
  wait: "Wait",
};
const OF_COMMITS: Readonly<Record<keyof CommitSettings, string>> = {
  name: "Name on commits",
  email: "Email on commits",
  key: "Commits signed with",
};
const OF_MACHINES: Readonly<Record<keyof MachineSettings, string>> = {
  coolAfterMinutes: "Sleep after, minutes",
  archiveAfterDays: "Archive after, days",
  deleteAfterDays: "Delete after, days",
  longestRunHours: "Longest command, hours",
  atOnce: "Sandboxes awake at once",
};

const isOptions = Schema.is(Schema.JsonObject);

const nameIn = (all: ReadonlyArray<Named>, id: string): string => all.find((one) => one.id === id)?.name ?? id;
const modelName = (chosen: Chosen, { models, profiles }: Pick<Names, "models" | "profiles">): string =>
  typeof chosen === "string" ? nameIn(models, chosen) : nameIn(profiles, chosen.profile);
const onOrOff = (value: boolean): string => (value ? "On" : "Off");
const plain = (value: Schema.Json): string => (typeof value === "string" ? value : JSON.stringify(value));

/** What a project has from its settings, as people read it: what it is, and what is said of it. */
export function describeFact(
  fact: Fact,
  { models, profiles, templates, levels, ways, engine, plugins, options: known }: Names,
): { readonly title: string; readonly value: string } {
  const model = modelNamed(models);
  switch (fact.setting) {
    case "policies":
      return {
        title: `Policy ${fact.name}`,
        value: fact.value.map(({ thing, word }) => `${describeThing(thing, calledServer)}: ${WORDS[word]}`).join(", "),
      };
    case "equipment":
      return { title: fact.name, value: LEVELS[fact.value] };
    case "providers":
      return { title: `Models of ${fact.name}`, value: onOrOff(fact.value) };
    case "engines":
      return {
        title: fact.name === ANY_MODEL ? "Any other model" : whichInWords(fact.name, { model }),
        value: `${engine(fact.value.engine)}${fact.value.providers === undefined ? "" : ` through ${fact.value.providers.join(", then ")}`}`,
      };
    case "restrictions":
      return { title: "Restriction", value: restrictionInWords(fact.value, { engine, model }) };
    case "plugins":
      return { title: `Plugin ${nameIn(plugins, fact.name)}`, value: onOrOff(fact.value) };
    case "pluginOptions": {
      const option = known.find(({ id }) => id === fact.name);
      const choice = option?.choices?.find(({ value }) => Equal.equals(value, fact.value));
      const chosen = option?.choices === undefined ? chosenIn(fact.value) : undefined;
      return {
        title: option?.name ?? fact.name,
        value: choice?.name ?? (chosen === undefined ? plain(fact.value) : modelName(chosen, { models, profiles })),
      };
    }
    case "modelSettings":
      return {
        title: fact.name === ANY_MODEL ? "Any other model" : whichInWords(fact.name, { model }),
        value: settingsInWords(fact.value).join(", "),
      };
    case "limits":
      return { title: "Restriction", value: limitInWords(fact.value, { model }) };
    case "mains":
      return { title: `Default of ${fact.name}`, value: fact.value };
    case "machines":
      return { title: OF_MACHINES[fact.name], value: String(fact.value) };
    case "handoverOptions": {
      const options = isOptions(fact.value) ? Object.entries(fact.value) : [];
      return {
        title: `Handoff by ${wayName(ways, fact.name)}`,
        value: options.length === 0 ? "Default" : options.map(([key, one]) => `${key}: ${plain(one)}`).join(", "),
      };
    }
    case "failover":
      switch (fact.name) {
        case "profiles":
          return {
            title: "Backup profiles",
            value: fact.value.map((id) => nameIn(profiles, id)).join(", then ") || "None",
          };
        case "allowHarnessSwitch":
          return { title: "Allow a different harness", value: onOrOff(fact.value) };
        case "maxFailoversPerTurn":
          return { title: "Maximum switches per turn", value: String(fact.value) };
        case "waitMinutes":
          return { title: "Wait for a limit, minutes", value: String(fact.value) };
        case "switchAfterWait":
          return { title: "Switch after waiting", value: onOrOff(fact.value) };
        case "delaySeconds":
          return { title: "Delay before switching, seconds", value: String(fact.value) };
      }
    case "handover":
      return { title: TITLES.handover, value: wayName(ways, fact.value) };
    case "unanswered":
      return { title: TITLES.unanswered, value: UNANSWERED[fact.value] };
    case "level":
      return { title: TITLES.level, value: levelNamed(levels, fact.value).name };
    case "approver": {
      const plugin = plugins.find(({ id }) => id === fact.value);
      return {
        title: TITLES.approver,
        value: fact.value === NO_APPROVER ? "Off" : (plugin?.approver ?? plugin?.name ?? fact.value),
      };
    }
    case "template":
      return { title: TITLES.template, value: nameIn(templates, fact.value) };
    case "repositories":
      return { title: TITLES.repositories, value: repositoryOf(fact.value) ?? fact.value };
    case "model":
    case "subagentModel":
    case "smallModel":
      return {
        title: TITLES[fact.setting],
        value: modelName(fact.value, { models, profiles }),
      };
    case "imageModel":
      return { title: TITLES[fact.setting], value: fact.value === NOTHING ? "Nothing" : fact.value };
    case "speechModel":
      return {
        title: TITLES[fact.setting],
        value: fact.value === NOTHING ? "Nothing" : modelName(fact.value, { models, profiles }),
      };
    case "commits":
      return { title: OF_COMMITS[fact.name], value: fact.value === NOT_SIGNED ? "Nothing" : fact.value };
    case "settleDoneAfterHours":
      return {
        title: TITLES[fact.setting],
        value: fact.value === 0 ? "At once" : settleWait(fact.value).text,
      };
    case "isQuiet":
    case "settleWhenDone":
      return { title: TITLES[fact.setting], value: onOrOff(fact.value) };
    case "notificationChannels":
      return {
        title: "Active channels",
        value: fact.value === "all" ? "All channels" : fact.value.join(", ") || "No channels",
      };
    case "instructions":
    case "approverInstructions":
    case "speed":
    case "effort":
    case "speechInstructions":
    case "settleAfterDays":
    case "eventWakesPerMinute":
    case "eventWakesPerHour":
    case "startedAtOnce":
      return { title: TITLES[fact.setting], value: String(fact.value) };
  }
}
