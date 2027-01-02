import type { CommandShell } from "@loft/domain/CommandShell";
import type * as Environment from "@loft/domain/Environment";
import type { NotFound, Rejected } from "@loft/domain/error";
import type * as Level from "@loft/domain/Level";
import type { LevelId } from "@loft/domain/LevelId";
import type * as Policy from "@loft/domain/Policy";
import type * as Preset from "@loft/domain/Preset";
import type * as Settings from "@loft/domain/Settings";
import type { GlobalSettingsChange, SettingsChange, ZoneChange } from "@loft/domain/SettingsChange";
import type { SayOfTools, ToolWords } from "@loft/domain/ToolWords";
import type * as Zone from "@loft/domain/Zone";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { CredentialUser } from "./CredentialUser.ts";

/** What people set up for threads to use: zones, the environments in them, and settings. */
export class Catalog extends Context.Service<
  Catalog,
  {
    readonly zones: Effect.Effect<ReadonlyArray<Zone.Zone>>;
    /** That of a new project where nothing says another one. */
    readonly usualZone: Effect.Effect<Zone.Zone>;
    readonly createZone: (input: Zone.SaveZone, newId?: string) => Effect.Effect<Zone.Zone, NotFound | Rejected>;
    readonly updateZone: (id: Zone.ZoneId, change: ZoneChange) => Effect.Effect<Zone.Zone, NotFound | Rejected>;
    /** Refused while something is in it. */
    readonly removeZone: (id: Zone.ZoneId) => Effect.Effect<void, Rejected>;
    readonly settings: Effect.Effect<Settings.GlobalSettings>;
    /** Read together when working out what holds in a place. */
    readonly defaults: Effect.Effect<{
      readonly settings: Settings.GlobalSettings;
      readonly presets: ReadonlyArray<Preset.Preset>;
      /** Whether anybody ever made an agent, so that it is worth asking for them. */
      readonly hasAgents: boolean;
    }>;
    /** Only what the change speaks of. */
    readonly changeSettings: (change: GlobalSettingsChange) => Effect.Effect<void>;
    /** Without levels. Every call of an agent reads them, and the levels too. */
    readonly policies: Effect.Effect<ReadonlyArray<Policy.Policy>>;
    readonly createPolicy: (
      input: Policy.SavePolicy,
      newId?: string,
    ) => Effect.Effect<Policy.Policy, NotFound | Rejected>;
    readonly updatePolicy: (
      id: Policy.PolicyId,
      input: Policy.SavePolicy,
    ) => Effect.Effect<Policy.Policy, NotFound | Rejected>;
    readonly removePolicy: (id: Policy.PolicyId) => Effect.Effect<void>;
    readonly presets: Effect.Effect<ReadonlyArray<Preset.Preset>>;
    readonly createPreset: (
      input: Preset.SavePreset,
      newId?: string,
    ) => Effect.Effect<Preset.Preset, NotFound | Rejected>;
    readonly updatePreset: (
      id: Preset.PresetId,
      input: Preset.UpdatePreset,
    ) => Effect.Effect<Preset.Preset, NotFound | Rejected>;
    readonly configurePreset: (id: Preset.PresetId, change: SettingsChange) => Effect.Effect<Preset.Preset, NotFound>;
    readonly removePreset: (id: Preset.PresetId) => Effect.Effect<void>;
    /** What is said of tools where they are set up. */
    readonly toolWords: Effect.Effect<ReadonlyArray<ToolWords>>;
    readonly sayOfTools: (change: SayOfTools) => Effect.Effect<void>;
    /** Those that a person has made, with what was removed since. */
    readonly levels: Effect.Effect<ReadonlyArray<Level.Level>>;
    readonly createLevel: (input: Level.CreateLevel, newId?: string) => Effect.Effect<Level.Level, Rejected>;
    readonly updateLevel: (id: LevelId, input: Level.SaveLevel) => Effect.Effect<Level.Level, NotFound | Rejected>;
    /** All that names it has the other one from then on. */
    readonly removeLevel: (id: LevelId, replacedBy: LevelId) => Effect.Effect<void, Rejected>;
    readonly environments: Effect.Effect<ReadonlyArray<Environment.Environment>>;
    /** Of `environments`, those with one of these IDs or names. */
    readonly environmentsAmong: (which: {
      readonly ids: ReadonlyArray<Environment.EnvironmentId>;
      readonly names: ReadonlyArray<string>;
    }) => Effect.Effect<ReadonlyArray<Environment.Environment>>;
    /** Also one that was deleted, as conversations still speak of it. */
    readonly environment: (id: Environment.EnvironmentId) => Effect.Effect<Environment.Environment, NotFound>;
    /** Those that are reached with a credential, also broken ones. */
    readonly credentialUsers: Effect.Effect<ReadonlyArray<CredentialUser & { readonly id: Environment.EnvironmentId }>>;
    readonly createEnvironment: (
      input: Environment.SaveEnvironment,
      newId?: string,
    ) => Effect.Effect<Environment.Environment, NotFound | Rejected>;
    readonly updateEnvironment: (
      id: Environment.EnvironmentId,
      input: Environment.SaveEnvironment,
    ) => Effect.Effect<Environment.Environment, NotFound | Rejected>;
    /** Of one that Loft made and has deleted: nobody has it any more, but what speaks of it still finds its name. */
    /** Another way to the same one, whatever else is said of it. */
    readonly leadEnvironment: (id: Environment.EnvironmentId, target: Environment.SshTarget) => Effect.Effect<void>;
    /** Keeps which shells it has, so that people and agents are told where nobody can look. */
    readonly noteShells: (id: Environment.EnvironmentId, shells: ReadonlyArray<CommandShell>) => Effect.Effect<void>;
    readonly retireEnvironment: (id: Environment.EnvironmentId) => Effect.Effect<void>;
    /** Refused while others are made there. */
    readonly removeEnvironment: (id: Environment.EnvironmentId) => Effect.Effect<void, Rejected>;
  }
>()("@loft/server/catalog/Catalog") {}
