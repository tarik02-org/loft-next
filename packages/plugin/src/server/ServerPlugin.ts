import type * as Effect from "effect/Effect";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import type * as Signature from "effect/crypto/Signature";
import type * as HttpClient from "effect/http/HttpClient";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { makerFor } from "../Plugin.ts";
import type { AnyTag, Plugin, PluginOptions } from "../Plugin.ts";
import type { Self } from "../Self.ts";
import type { AboutThreads } from "./AboutThreads.ts";
import type { Addresses } from "./Addresses.ts";
import type { Approvers } from "./Approvers.ts";
import type { Origins } from "./Origins.ts";
import type { NotificationChannels } from "./NotificationChannels.ts";
import type { Asked } from "./Asker.ts";
import type { Balancers } from "./Balancers.ts";
import type { Belongings } from "./Belongings.ts";
import type { Engines } from "./Engines.ts";
import type { Environments } from "./Environments.ts";
import type { Equipment } from "./Equipment.ts";
import type { Checkouts } from "./Checkouts.ts";
import type { Folder } from "./Folder.ts";
import type { Generators } from "./Generators.ts";
import type { Handovers } from "./Handovers.ts";
import type { Harnesses } from "./Harnesses.ts";
import type { Hooks } from "./Hooks.ts";
import type { Hosts } from "./Hosts.ts";
import type { Items } from "./Items.ts";
import type { Keychain } from "./Keychain.ts";
import type { Mentions } from "./Mentions.ts";
import type { Models } from "./Models.ts";
import type { Outcomes } from "./Outcomes.ts";
import type { PasswordPlaces } from "./PasswordPlaces.ts";
import type { Passwords } from "./Passwords.ts";
import type { People } from "./People.ts";
import type { Person } from "./Person.ts";
import type { Programs } from "./Programs.ts";
import type { ProjectFiles } from "./ProjectFiles.ts";
import type { SshPlaces } from "./SshPlaces.ts";
import type { Projections } from "./Projections.ts";
import type { Projects } from "./Projects.ts";
import type { ProjectSplits } from "./ProjectSplits.ts";
import type { Requests } from "./Requests.ts";
import type { Rests } from "./Rests.ts";
import type { Returns } from "./Returns.ts";
import type { Rpcs } from "./Rpcs.ts";
import type { Setup } from "./Setup.ts";
import type { SignIns } from "./SignIns.ts";
import type { Skills } from "./Skills.ts";
import type { Speech } from "./Speech.ts";
import type { Spending } from "./Spending.ts";
import type { StorageKinds } from "./StorageKinds.ts";
import type { Tables } from "./Tables.ts";
import type { Terminals } from "./Terminals.ts";
import type { Threads } from "./Threads.ts";
import type { Told } from "./Told.ts";
import type { Tools } from "./Tools.ts";
import type { TurnedOff } from "./TurnedOff.ts";
import type { Updatables } from "./Updatables.ts";
import type { Versions } from "./Versions.ts";
import type { Waits } from "./Waits.ts";
import type { Wants } from "./Wants.ts";
import type { WaysOut } from "./WaysOut.ts";
import type { WhoIs } from "./WhoIs.ts";
import type { Work } from "./Work.ts";

/** Where plugins add to the server. Some of these say something too. */
export type ServerOpenings =
  | AboutThreads
  | Balancers
  | Belongings
  | Engines
  | Environments
  | Equipment
  | Generators
  | Handovers
  | Harnesses
  | Hooks
  | Hosts
  | Items
  | Keychain
  | Mentions
  | Models
  | Outcomes
  | PasswordPlaces
  | People
  | Programs
  | Projections
  | ProjectSplits
  | Approvers
  | Origins
  | NotificationChannels
  | Requests
  | Rests
  | Returns
  | Rpcs
  | SignIns
  | Skills
  | Spending
  | StorageKinds
  | Told
  | Tools
  | Waits
  | Wants
  | WaysOut
  | WhoIs;

/** What the server has for its plugins. They are as trusted as the server itself. */
export type ServerServices =
  | Self
  | ServerOpenings
  | Addresses
  | Asked
  | Checkouts
  | Folder
  | Passwords
  | Person
  | ProjectFiles
  | Speech
  | SshPlaces
  | Projects
  | Setup
  | Terminals
  | Threads
  | TurnedOff
  | Updatables
  | Versions
  | Work
  | HttpClient.HttpClient
  | SecureRandom.SecureRandom
  | Signature.Signature
  | SqlClient.SqlClient;

export type PluginUpgradeKind = "upgrade" | "cleanup";

/**
 * One-shot startup task owned by a plugin, tracked in `applied_upgrades` as `plugin:<id>:<name>`.
 * `upgrade` runs once on startup; `cleanup` runs once only when no other server uses the database.
 */
export interface PluginUpgrade {
  readonly name: string;
  readonly kind: PluginUpgradeKind;
  readonly run: Effect.Effect<void, SqlError.SqlError, ServerServices>;
}

/** The half of a plugin that runs in the server. */
export interface ServerPlugin<in Provides = never> extends Plugin<Provides> {
  readonly tables?: Tables;
  readonly upgrades?: ReadonlyArray<PluginUpgrade>;
}

const half = makerFor<ServerServices>();

export const make = <
  Provides,
  const Needs extends ReadonlyArray<Plugin> = readonly [],
  const Uses extends ReadonlyArray<AnyTag> = readonly [],
  const Gives extends ReadonlyArray<AnyTag> = readonly [],
>({
  tables,
  upgrades,
  ...options
}: PluginOptions<ServerServices, Provides, Needs, Uses, Gives> & {
  readonly tables?: Tables;
  readonly upgrades?: ReadonlyArray<PluginUpgrade>;
}): ServerPlugin<Provides> => ({
  ...half<Provides, Needs, Uses, Gives>(options),
  ...(tables === undefined ? {} : { tables }),
  ...(upgrades === undefined ? {} : { upgrades }),
});
