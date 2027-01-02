import { isOwnTool } from "@loft/domain/OwnTool";
import type { PluginId } from "@loft/domain/Plugin";
import * as Tool from "@loft/engine/Tool";
import type { Self } from "@loft/plugin/Self";
import type { Underway } from "@loft/plugin/host/underway";
import { Generators, NotMade } from "@loft/plugin/server/Generators";
import { Mentions } from "@loft/plugin/server/Mentions";
import type { PluginMentions } from "@loft/plugin/server/Mentions";
import type { PluginTool } from "@loft/plugin/server/PluginTool";
import { Versions } from "@loft/plugin/server/Versions";
import { Told } from "@loft/plugin/server/Told";
import { Tools } from "@loft/plugin/server/Tools";
import * as Context from "effect/Context";
import { memoize } from "effect/Function";
import * as Effect from "effect/Effect";

import { ImageModels } from "../images/ImageModels.ts";
import { SpeechModels } from "../speech/SpeechModels.ts";
import { loftVersion } from "../site/version.ts";
import { PluginRegistry } from "../registry/PluginRegistry.ts";
import { calledAs } from "./Plugins.ts";
import type { ContextOfPlugin, PluginOffer } from "./Plugins.ts";
import { putWhileOpen, set as scopedSet } from "../registry/ScopedRegistry.ts";

type By = Self["Service"];

/** By their names rules find them, and agents call them. */
const mustBeNamedWell = ({ plugin, set, areNamedPlainly, tools }: PluginOffer): Effect.Effect<void> => {
  if (areNamedPlainly && set !== plugin) {
    return Effect.die(new Error(`Tools of ${set} cannot be named plainly: that is not the ID of ${plugin}`));
  }
  const names = tools.map((tool) => calledAs({ set, areNamedPlainly }, tool));
  const taken = names.find((name) => isOwnTool(name));
  if (taken !== undefined) {
    return Effect.die(new Error(`Loft has a tool called ${taken} itself`));
  }
  // With two of these it would be one of another set.
  const unclear = tools.find(({ knownAs }) => knownAs !== undefined && !/^[a-z][a-z\d]*(?:_[a-z\d]+)*$/.test(knownAs));
  if (unclear !== undefined) {
    return Effect.die(new Error(`${unclear.knownAs} is no name for a tool`));
  }
  const strange = tools.find(({ asks }) => asks !== undefined && !asks.action.kind.startsWith(`${plugin}.`));
  return strange === undefined
    ? Effect.void
    : Effect.die(new Error(`What ${set}/${strange.name} is about to do is not named by ${plugin}`));
};

export const makeAgentOpenings = Effect.fnUntraced(function* (
  underway: Underway,
  versionOf: (id: PluginId) => string | undefined,
) {
  const imageModels = yield* ImageModels;
  const speechModels = yield* SpeechModels;
  const loft = yield* Effect.orDie(loftVersion);
  const registry = yield* PluginRegistry;

  const offers = scopedSet<PluginOffer>();
  const contexts = new Map<string, ContextOfPlugin>();
  /** By the link up to the ID. */
  const mentioned = new Map<string, PluginMentions>();
  /** What tools are called, by whose they are. */
  const known = new Map<string, PluginId>();
  const takeName = (called: string, plugin: PluginId) =>
    known.has(called)
      ? Effect.die(new Error(`${known.get(called)} has a tool called ${called} already`))
      : putWhileOpen(known, called, plugin);

  /** For what an agent asks of a plugin: it is told if the plugin is turned off meanwhile. */
  const whileRunning = <E>(id: PluginId, stopped: Readonly<Record<"refused" | "cut", Effect.Effect<never, E>>>) => {
    const { during } = underway.of(id);
    return <A, R>(what: string, effect: Effect.Effect<A, E, R>) => during(what, effect, stopped);
  };
  const forAgent = ({ id, name }: By) =>
    whileRunning(id, {
      refused: Tool.failed(`${name} is being turned off, and begins nothing new. Go on without it.`),
      cut: Tool.failed(`${name} was turned off before this was done. Nobody knows how far it came.`),
    });

  const openings = Context.make(Tools, {
    add: (tools, by) => {
      const { id, name } = by;
      const set = tools.set ?? id;
      const counted = forAgent(by);
      const guarded = memoize((tool: PluginTool): PluginTool => ({
        ...tool,
        run: (input, call) => counted(`${set}/${tool.name}`, tool.run(input, call)),
      }));
      const offer: PluginOffer = {
        ...tools,
        set,
        areNamedPlainly: tools.areNamedPlainly ?? false,
        plugin: id,
        name,
        tools: tools.tools.map(guarded),
        ...(tools.moreTools && { moreTools: Effect.map(tools.moreTools, (more) => more.map(guarded)) }),
      };
      return Effect.andThen(
        Effect.all([
          mustBeNamedWell(offer),
          registry.toolSets.take(set, { id, name }),
          Effect.forEach(offer.tools, (tool) => takeName(calledAs(offer, tool), id)),
          Effect.forEach(offer.tools, (tool) =>
            tool.isRepeating === true ? registry.repeating.register(calledAs(offer, tool)) : Effect.void,
          ),
        ]),
        offers.register(offer),
      );
    },
  }).pipe(
    Context.add(Told, {
      add: (told, { id, name }) => putWhileOpen(contexts, `${id}/${told.id}`, { ...told, plugin: id, name }),
    }),
    Context.add(Mentions, {
      add: (mentions, by) => {
        const counted = forAgent(by);
        return putWhileOpen(mentioned, `${by.id}/${mentions.kind}`, {
          ...mentions,
          read: (one, call) => counted(mentions.like, mentions.read(one, call)),
        });
      },
    }),
    Context.add(Generators, {
      add: (generator, by) => {
        const counted = whileRunning(by.id, {
          refused: new NotMade({ detail: `${by.name} is being turned off` }),
          cut: new NotMade({
            detail: `${by.name} was turned off before an answer came. The provider may count it all the same`,
          }),
        });
        switch (generator.makes) {
          case "image":
            return imageModels.register({
              ...generator,
              make: (wanted) => counted("images", generator.make(wanted)),
            });
          case "transcript":
            return speechModels.register({
              ...generator,
              make: (wanted) => counted("speech", generator.make(wanted)),
            });
        }
      },
    }),
    Context.add(Versions, {
      loft,
      ofTool: (called) =>
        Effect.sync(() => {
          const id = known.get(called);
          const name = offers.all().find(({ plugin }) => plugin === id)?.name;
          const version = id === undefined ? undefined : versionOf(id);
          return id === undefined || name === undefined
            ? undefined
            : { id, name, ...(version === undefined ? {} : { version }) };
        }),
    }),
  );

  return { openings, offers: offers.all, contexts, mentioned };
});
