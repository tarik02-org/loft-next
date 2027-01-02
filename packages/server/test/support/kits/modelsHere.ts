import { ZoneId } from "@loft/domain/Zone";
import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import { EngineId } from "@loft/domain/Engine";
import { NOTHING_KNOWN, partsOf } from "@loft/domain/Model";
import type { ModelFacts } from "@loft/domain/Model";
import type { Profile } from "@loft/domain/Profile";
import { ProjectId } from "@loft/domain/Project";
import { ProviderName } from "@loft/domain/Provider";
import type { Protocol } from "@loft/domain/Provider";
import { layersOf, resolve } from "@loft/domain/Settings";
import type { Settings } from "@loft/domain/Settings";
import { projectOf, threadOf } from "@loft/domain/testing/threads";
import { isNote, ThreadId } from "@loft/domain/Thread";
import { PROVIDERS } from "@loft/domain/TurnedOff";
import type * as Thread from "@loft/domain/Thread";
import type { Engine } from "@loft/engine/Engine";
import { makeSimpleEngine } from "@loft/engine/testing/SimpleEngine";
import type { ProvidedModel } from "@loft/plugin/server/Models";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Changes } from "../../../src/changes/Changes.ts";
import { GivenCredentials } from "../../../src/credentials/GivenCredentials.ts";
import { Engines } from "../../../src/engines/Engines.ts";
import { makeEngines } from "../../../src/engines/EnginesLive.ts";
import { TurnedOff } from "../../../src/equipment/TurnedOff.ts";
import { Attachments } from "../../../src/files/Attachments.ts";
import { History } from "../../../src/history/History.ts";
import { MarkStore } from "../../../src/history/MarkStore.ts";
import { SpokenStore } from "../../../src/history/SpokenStore.ts";
import { ThreadInbox } from "../../../src/history/ThreadInbox.ts";
import { ThreadStore } from "../../../src/history/ThreadStore.ts";
import type { KeptInstead, ThreadChoice } from "../../../src/history/ThreadStore.ts";
import { Profiles } from "../../../src/profiles/Profiles.ts";
import { makeProfiles } from "../../../src/profiles/ProfilesLive.ts";
import { profileStoreTest } from "../../../src/profiles/ProfileStoreTest.ts";
import { Projects } from "../../../src/projects/Projects.ts";
import { Harnesses } from "../../../src/providers/Harnesses.ts";
import type { OfferedHarness } from "../../../src/providers/Harnesses.ts";
import { ProviderHealth } from "../../../src/providers/ProviderHealth.ts";
import { ProviderHealthMemory } from "../../../src/providers/ProviderHealthLive.ts";
import { Providers } from "../../../src/providers/Providers.ts";
import { PluginRegistryLive } from "../../../src/registry/PluginRegistry.ts";
import { makeFallingBack } from "../../../src/threads/fallingBack.ts";
import { Mentioned } from "../../../src/threads/Mentioned.ts";
import { MissedStore } from "../../../src/threads/MissedStore.ts";
import { Threads } from "../../../src/threads/Threads.ts";

export const THREAD = ThreadId.make("00000000-0000-4000-8000-000000000001");
export const PROJECT = ProjectId.make("00000000-0000-4000-8000-000000000002");

/** An engine that speaks these protocols, and has no model of its own. */
export const engineNamed = (id: string, protocols: ReadonlyArray<Protocol>, more: Partial<Engine> = {}): Engine => ({
  ...makeSimpleEngine({ id, store: new Map() }),
  id: EngineId.make(id),
  protocols,
  models: Effect.succeed([]),
  ...more,
});

/** A provider with models of which so much is known. */
export const providing = (
  name: string,
  models: Readonly<Record<string, Partial<ModelFacts> & Partial<Pick<ProvidedModel, "made" | "protocol">>>>,
) => ({
  provider: ProviderName.make(name),
  models: Object.entries(models).map(([id, more]): ProvidedModel =>
    Object.assign(
      { id, name: id, protocol: "anthropic-messages" as const, baseUrl: "https://models.example" },
      NOTHING_KNOWN,
      more,
    ),
  ),
});

/**
 * One thread in one project, and what runs it, without a server: `Engines`, `Profiles` and what a thread falls back to are
 * as they are, over what a test says of providers, settings and the thread itself.
 */
export const makeModelsHere = Effect.gen(function* () {
  const says: { settings: Settings } = { settings: {} };
  const offers: {
    providers: ReadonlyArray<ReturnType<typeof providing>>;
    signedIn: ReadonlyArray<OfferedHarness>;
    /** The names of those that are turned off. */
    off: ReadonlyArray<string>;
  } = { providers: [], signedIn: [], off: [] };
  const profileRows = new Map<string, Profile>();
  const thread: {
    choice: ThreadChoice;
    insteadOf: KeptInstead | null;
    handed: boolean;
    lastTurn: Thread.TurnState;
    /** What it ends with, notes aside. */
    last: Thread.ItemContent | undefined;
    /** What was before that. */
    before: Thread.ItemContent | undefined;
    /** What it waits for. */
    pending: Thread.PendingFailover | null;
    /** What Loft has said in it. */
    readonly notes: Array<Thread.NoteItem>;
    /** What was put before its agent. */
    readonly sent: Array<Thread.MessageItem>;
  } = {
    choice: {
      model: threadOf("a").model,
      engine: null,
      effort: null,
      context: null,
      cache: null,
      profileId: null,
      setup: null,
    },
    insteadOf: null,
    lastTurn: "done",
    handed: false,
    last: undefined,
    before: undefined,
    pending: null,
    notes: [],
    sent: [],
  };
  const settings = Effect.sync(() =>
    // Most are about what takes over, and not about waiting.
    resolve(
      layersOf({ failover: { waitMinutes: 0 } }, undefined, [
        { id: PROJECT, name: "Harbour", settings: says.settings },
      ]),
    ),
  );
  /** As the app has it. */
  const threadNow = Effect.sync(() => {
    const { model, engine, effort, context, cache, profileId, setup } = thread.choice;
    const { insteadOf, pending } = thread;
    return threadOf(THREAD, {
      ...(pending === null ? {} : { pendingFailover: pending }),
      projectId: PROJECT,
      model,
      engine,
      effort,
      ...(context === null ? {} : { context }),
      ...(cache === null ? {} : { cache }),
      ...(setup === null ? {} : { profile: { id: profileId, name: setup.profile } }),
      ...(insteadOf === null
        ? {}
        : {
            insteadOf: {
              model: insteadOf.choice.model,
              engine: insteadOf.choice.engine,
              why: insteadOf.why,
              until: insteadOf.until,
            },
          }),
    });
  });

  const around = Layer.mergeAll(
    WithoutDatabase,
    PluginRegistryLive,
    ProviderHealthMemory,
    Layer.mock(Changes, { server: "here", tell: () => Effect.void }),
    Layer.mock(Providers, {
      variables: [],
      offered: Effect.sync(() => offers.providers),
      zones: Effect.succeed(new Map()),
    }),
    Layer.mock(Harnesses, {
      offered: Effect.sync(() => offers.signedIn),
      behind: (model) =>
        Effect.succeed(offers.signedIn.find(({ provider }) => provider === partsOf(model).provider)?.provider ?? null),
    }),
    Layer.mock(TurnedOff, { list: Effect.sync(() => offers.off.map((row) => ({ page: PROVIDERS, row }))) }),
    Layer.mock(Projects, {
      settingsOf: () => settings,
      equipped: (id) =>
        Effect.map(settings, (resolved) => ({
          own: projectOf(id),
          parents: [],
          environments: [],
          settings: resolved,
          layers: [],
          view: { zoneId: ZoneId.make("a-zone"), words: [], settings: resolved, attached: new Set<string>() },
        })),
    }),
    Layer.mock(ThreadStore, {
      get: (id) => (id === THREAD ? threadNow : Effect.undefined),
      meta: (id) => (id === THREAD ? threadNow : Effect.undefined),
      takePositions: () => Effect.succeed(0),
      lockFailovers: () => Effect.void,
      choiceOf: () => Effect.sync(() => ({ choice: thread.choice, insteadOf: thread.insteadOf })),
      choose: (_id, choice) =>
        Effect.sync(() => {
          thread.choice = choice;
          thread.insteadOf = null;
        }),
      setPendingFailover: (_id, pending) =>
        Effect.sync(() => {
          thread.pending = pending;
        }),
      setHandover: () =>
        Effect.sync(() => {
          thread.handed = true;
        }),
      standIn: (_id, choice, insteadOf) =>
        Effect.sync(() => {
          thread.choice = choice;
          thread.insteadOf = insteadOf;
        }),
      followProfile: (id, choice) =>
        Effect.sync(() => {
          if (thread.choice.profileId === id) {
            thread.choice = { ...thread.choice, ...choice, context: null, cache: null };
          }
        }),
      stir: () => Effect.void,
    }),
    Layer.mock(Threads, { setup: () => Effect.sync(() => thread.choice.setup) }),
    Layer.mock(History, {
      note: (_id, content) =>
        Effect.sync(() => {
          if (isNote(content)) {
            thread.notes.push(content);
          }
        }),
      lastTurn: () => Effect.sync(() => thread.lastTurn),
      itemsBefore: () =>
        Effect.sync(() =>
          [thread.before, thread.last].flatMap((content, position) =>
            content === undefined ? [] : [{ position, createdAt: 0, content }],
          ),
        ),
    }),
    Layer.mock(SpokenStore, {}),
    Layer.mock(ThreadInbox, {
      add: (_id, message) => Effect.sync(() => thread.sent.push(message) > 0),
      hold: () => Effect.void,
    }),
    Layer.mock(MarkStore, {}),
    Layer.mock(MissedStore, {}),
    Layer.mock(Mentioned, {}),
    Layer.mock(Attachments, { claim: () => Effect.succeed([]) }),
    Layer.mock(GivenCredentials, { give: () => Effect.succeed([]) }),
  );
  const context = yield* Layer.build(
    Layer.effect(Profiles, makeProfiles(profileStoreTest(profileRows))).pipe(
      Layer.provideMerge(Layer.effect(Engines, makeEngines())),
      Layer.provideMerge(around),
    ),
  );
  return {
    says,
    offers,
    profileRows,
    thread,
    threadNow,
    settings,
    context,
    health: Context.get(context, ProviderHealth),
    engines: Context.get(context, Engines),
    profiles: Context.get(context, Profiles),
    fallingBack: yield* Effect.provideContext(makeFallingBack(), context),
  };
});
