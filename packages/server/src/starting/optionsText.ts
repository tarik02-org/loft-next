import type { Effort, Price } from "@loft/domain/Model";
import { renderMention } from "@loft/domain/Mention";
import * as Iso from "@loft/utils/Iso";
import * as Plural from "@loft/utils/Plural";

import type { ImageMaker, StartOptions, Works } from "./StartOptions.ts";

const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const size = (tokens: number | null): ReadonlyArray<string> => (tokens === null ? [] : [compact.format(tokens)]);
const rate = (dollars: number): string => `$${Number(dollars.toFixed(2))}`;
const cost = (price: Pick<Price, "input" | "output"> | null): ReadonlyArray<string> =>
  price === null ? [] : [`${rate(price.input)}/${rate(price.output)}`];
/** One that has only one has nothing to choose. */
const thinks = (efforts: ReadonlyArray<Effort>): ReadonlyArray<string> =>
  efforts.length < 2 ? [] : [efforts.join(" ")];

const worksText = ({ profile, model, harness, effort, speed }: Works): string =>
  [
    profile === undefined ? model : `profile ${profile} (${model})`,
    ...(harness === null ? [] : [harness]),
    ...(effort === undefined ? [] : [effort]),
    ...(speed === undefined ? [] : [speed]),
  ].join(", ");

const makerText = ({ model, maker, takesReferences, price }: ImageMaker): string =>
  [
    `${model}: ${maker}`,
    ...(takesReferences === null ? [] : [takesReferences ? "takes references" : "takes no references"]),
    ...cost(price),
  ].join("; ");
const IMAGE_MODELS = "For images, as `model` of `generate_image`: maker; $ in/out for 1M tokens";

/** Of these many a list has a line each. The rest is found by a word. */
const MOST_LINES = 25;
const lines = (all: ReadonlyArray<string>, how: string): ReadonlyArray<string> => [
  ...all.slice(0, MOST_LINES).map((line) => `- ${line}`),
  ...(all.length <= MOST_LINES ? [] : [`- and ${all.length - MOST_LINES} more: ${how}`]),
];
const section = (head: string, all: ReadonlyArray<string>): ReadonlyArray<string> =>
  all.length === 0 ? [] : [[head, ...all].join("\n")];

/** What the agent reads of it. */
export function optionsText(options: StartOptions): string {
  switch (options._tag) {
    case "Projects":
      return lines(
        options.projects.map(({ link, name, inside }) => {
          const id = link.slice(link.lastIndexOf("/") + 1);
          return `${renderMention({ kind: "project", id, label: name })}${inside.length === 0 ? "" : ` in ${inside.join(" / ")}`}`;
        }),
        "say more of the name",
      ).join("\n");
    case "Models":
      return [
        ...options.models.map(({ name, isSuperseded, window, longestAnswer, takes, price, ways }) =>
          [
            `# ${name}${isSuperseded ? " (there is a newer one)" : ""}`,
            [
              ...size(window).map((tokens) => `window ${tokens}`),
              ...size(longestAnswer).map((tokens) => `answers up to ${tokens}`),
              ...(takes === null ? [] : [takes.includes("image") ? "sees images" : "sees no images"]),
              ...cost(price).map((dollars) => `${dollars} in/out for 1M tokens`),
              ...(price?.tiers ?? []).map((tier) => `${cost(tier).join("")} above ${compact.format(tier.above)}`),
            ].join("; "),
            ...ways.map(({ model, harness, efforts, limitedUntil }) =>
              [
                `- ${model}: ${harness}`,
                ...thinks(efforts),
                ...(limitedUntil === undefined ? [] : [`at its limit until ${Iso.minute(limitedUntil)} UTC`]),
              ].join("; "),
            ),
          ]
            .filter((line) => line !== "")
            .join("\n"),
        ),
        ...section(
          IMAGE_MODELS,
          (options.imageModels ?? []).map((one) => `- ${makerText(one)}`),
        ),
      ].join("\n\n");
    case "Choices": {
      const { own, project, usual, agents = [], profiles, models, imageModels = [], levels, room } = options;
      return [
        ...(project === undefined
          ? []
          : [
              [
                `# ${project.name} (${project.link})`,
                ...(project.environments === undefined
                  ? []
                  : [`Environments: ${project.environments.join(", ") || "none"}`]),
                ...(project.repositories === undefined || project.repositories.length === 0
                  ? []
                  : [`Repositories: ${project.repositories.join(", ")}`]),
              ].join("\n"),
            ]),
        [
          ...(own === undefined ? [] : [`This thread: ${worksText(own)}, level ${own.level}`]),
          ...(usual.thread === undefined ? [] : [`Usual for new threads: ${worksText(usual.thread)}`]),
          ...(usual.subagent === undefined ? [] : [`Usual for subagents: ${worksText(usual.subagent)}`]),
          ...(usual.image === undefined ? [] : [`Usual for images: ${usual.image}`]),
        ].join("\n"),
        ...section(
          "Agents:",
          agents.map(({ agent, purpose }) => `- ${agent}${purpose === undefined ? "" : `: ${purpose}`}`),
        ),
        ...section(
          "Profiles:",
          profiles.map(({ profile, purpose, ...choice }) => {
            const works = worksText(choice);
            return `- ${profile}: ${works}${purpose === undefined ? "" : `. For: ${purpose}`}`;
          }),
        ),
        ...section(
          "Models: harnesses, the usual one first; efforts; window; $ in/out for 1M tokens",
          lines(
            models.map(({ model, harnesses, efforts, window, price }) =>
              [`${model}: ${harnesses.join(", ")}`, ...thinks(efforts), ...size(window), ...cost(price)].join("; "),
            ),
            "find them with `model`",
          ),
        ),
        ...section(IMAGE_MODELS, lines(imageModels.map(makerText), "find them with `model`")),
        `Levels: ${levels.join(", ")}`,
        ...(room === undefined
          ? []
          : [
              `May be at work beside what is: ${[
                Plural.count(room.subagents, "subagent"),
                ...(room.threadsAndProjects === undefined
                  ? []
                  : [`${room.threadsAndProjects} threads and projects, and others wait for their turn`]),
              ].join(", ")}`,
            ]),
      ]
        .filter((part) => part !== "")
        .join("\n\n");
    }
  }
}
