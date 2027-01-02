import * as PgliteClient from "@effect/sql-pglite/PgliteClient";
import * as PgClient from "@effect/sql-pg/PgClient";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import { compareMigrations, NotAlone, runMigrations } from "@loft/database/migrating";
import { rows } from "@loft/database/Store";
import { postgresOptions } from "@loft/database/statements";
import { unwatched } from "@loft/database/unwatched";
import { runUpgrades } from "@loft/database/upgrades";
import { isOwnBuild } from "@loft/domain/Update";
import * as ErrorText from "@loft/utils/ErrorText";

import { CHANNEL, LEAVING } from "../changes/watchedTables.ts";
import { clustered } from "../cluster/config.ts";
import { DataDirectory } from "../site/DataDirectory.ts";
import { isBeside } from "../site/launching.ts";
import { loftVersion } from "../site/version.ts";
import { COPIES, copyBefore } from "./copyBefore.ts";
import { dropOldCopies } from "./oldCopies.ts";
import { clearLog, keepLogSmall, START_PARAMS } from "./pgliteLog.ts";
import { keepRoom } from "./pgliteRoom.ts";
import { resealLegacyUpgrade } from "./resealLegacy.ts";
import { sealCallsUpgrade } from "./sealCalls.ts";
import { sameKey } from "./sameKey.ts";
import { sameTables } from "./sameTables.ts";
import Tables from "./migrations/0001_Tables.ts";
import TimesAreSaid from "./migrations/0002_TimesAreSaid.ts";
import FromTemplate from "./migrations/0003_FromTemplate.ts";
import Renewing from "./migrations/0004_Renewing.ts";
import AllowOffers from "./migrations/0005_AllowOffers.ts";
import ChosenVersion from "./migrations/0006_ChosenVersion.ts";
import HarnessRepository from "./migrations/0007_HarnessRepository.ts";
import SettleByOutcome from "./migrations/0008_SettleByOutcome.ts";
import SettlesOnlyByHand from "./migrations/0009_SettlesOnlyByHand.ts";
import StartQueue from "./migrations/0010_StartQueue.ts";
import TakesAndMakes from "./migrations/0011_TakesAndMakes.ts";
import MachineWaits from "./migrations/0012_MachineWaits.ts";
import AttachmentsAlsoIn from "./migrations/0013_AttachmentsAlsoIn.ts";
import EnvironmentsStay from "./migrations/0014_EnvironmentsStay.ts";
import CredentialCards from "./migrations/0015_CredentialCards.ts";
import CredentialsOfProjects from "./migrations/0016_CredentialsOfProjects.ts";
import AnsweredQuestions from "./migrations/0017_AnsweredQuestions.ts";
import LevelChosenAt from "./migrations/0018_LevelChosenAt.ts";
import Shells from "./migrations/0019_Shells.ts";
import LeftRequests from "./migrations/0020_LeftRequests.ts";
import ThreadsSettle from "./migrations/0021_ThreadsSettle.ts";
import MayAsk from "./migrations/0022_MayAsk.ts";
import QueuedMachines from "./migrations/0023_QueuedMachines.ts";
import Tags from "./migrations/0024_Tags.ts";
import ViewOfThreads from "./migrations/0025_ViewOfThreads.ts";
import ModelSpeed from "./migrations/0026_ModelSpeed.ts";
import MakingRoom from "./migrations/0027_MakingRoom.ts";
import SealedCalls from "./migrations/0028_SealedCalls.ts";
import OldAppearance from "./migrations/0029_OldAppearance.ts";
import MachineFromTemplate from "./migrations/0030_MachineFromTemplate.ts";
import QueryIndexes from "./migrations/0031_QueryIndexes.ts";
import AppliedUpgrades from "./migrations/0032_AppliedUpgrades.ts";
import MachineCreations from "./migrations/0033_MachineCreations.ts";
import PendingFailover from "./migrations/0034_PendingFailover.ts";
import ProfileTargets from "./migrations/0035_ProfileTargets.ts";
import InboxInstructions from "./migrations/0036_InboxInstructions.ts";
import TurnFiles from "./migrations/0037_TurnFiles.ts";
import SettingsPresets from "./migrations/0038_SettingsPresets.ts";
import ProfilePlaces from "./migrations/0039_ProfilePlaces.ts";
import SkillPlaces from "./migrations/0040_SkillPlaces.ts";
import ThreadResult from "./migrations/0041_ThreadResult.ts";
import KeptCommands from "./migrations/0042_KeptCommands.ts";
import ProviderHealth from "./migrations/0043_ProviderHealth.ts";
import WaitForLimits from "./migrations/0044_WaitForLimits.ts";
import TurnSlots from "./migrations/0045_TurnSlots.ts";
import SharedByServers from "./migrations/0046_SharedByServers.ts";
import BalanceByLimits from "./migrations/0047_BalanceByLimits.ts";
import CaptureIds from "./migrations/0048_CaptureIds.ts";
import ChainsToTargets from "./migrations/0049_ChainsToTargets.ts";
import RoomTaken from "./migrations/0050_RoomTaken.ts";
import SpokenMessages from "./migrations/0051_SpokenMessages.ts";
import ModelOrders from "./migrations/0052_ModelOrders.ts";

export const migrations = {
  "0001_Tables": Tables,
  "0002_TimesAreSaid": TimesAreSaid,
  "0003_FromTemplate": FromTemplate,
  "0004_Renewing": Renewing,
  "0005_AllowOffers": AllowOffers,
  "0006_ChosenVersion": ChosenVersion,
  "0007_HarnessRepository": HarnessRepository,
  "0008_SettleByOutcome": SettleByOutcome,
  "0009_SettlesOnlyByHand": SettlesOnlyByHand,
  "0010_StartQueue": StartQueue,
  "0011_TakesAndMakes": TakesAndMakes,
  "0012_MachineWaits": MachineWaits,
  "0013_AttachmentsAlsoIn": AttachmentsAlsoIn,
  "0014_EnvironmentsStay": EnvironmentsStay,
  "0015_CredentialCards": CredentialCards,
  "0016_CredentialsOfProjects": CredentialsOfProjects,
  "0017_AnsweredQuestions": AnsweredQuestions,
  "0018_LevelChosenAt": LevelChosenAt,
  "0019_Shells": Shells,
  "0020_LeftRequests": LeftRequests,
  "0021_ThreadsSettle": ThreadsSettle,
  "0022_MayAsk": MayAsk,
  "0023_QueuedMachines": QueuedMachines,
  "0024_Tags": Tags,
  "0025_ViewOfThreads": ViewOfThreads,
  "0026_ModelSpeed": ModelSpeed,
  "0027_MakingRoom": MakingRoom,
  "0028_SealedCalls": SealedCalls,
  "0029_OldAppearance": OldAppearance,
  "0030_MachineFromTemplate": MachineFromTemplate,
  "0031_QueryIndexes": QueryIndexes,
  "0032_AppliedUpgrades": AppliedUpgrades,
  "0033_MachineCreations": MachineCreations,
  "0034_PendingFailover": PendingFailover,
  "0035_ProfileTargets": ProfileTargets,
  "0036_InboxInstructions": InboxInstructions,
  "0037_TurnFiles": TurnFiles,
  "0038_SettingsPresets": SettingsPresets,
  "0039_ProfilePlaces": ProfilePlaces,
  "0040_SkillPlaces": SkillPlaces,
  "0041_ThreadResult": ThreadResult,
  "0042_KeptCommands": KeptCommands,
  "0043_ProviderHealth": ProviderHealth,
  "0044_WaitForLimits": WaitForLimits,
  "0045_TurnSlots": TurnSlots,
  "0046_SharedByServers": SharedByServers,
  "0047_BalanceByLimits": BalanceByLimits,
  "0048_CaptureIds": CaptureIds,
  "0049_ChainsToTargets": ChainsToTargets,
  "0050_RoomTaken": RoomTaken,
  "0051_SpokenMessages": SpokenMessages,
  "0052_ModelOrders": ModelOrders,
};

/** The table has the name that Effect's `Migrator` gave it. */
const TABLE = "effect_sql_migrations";

/** Those that do not only add. No server of a version before one of them can work beside one that has it. */
const TAKING_AWAY: ReadonlyArray<string> = ["0029_OldAppearance", "0030_MachineFromTemplate", "0039_ProfilePlaces"];

/** How many servers listen to a channel of this database. */
const listeningTo = Effect.fnUntraced(function* (channel: string) {
  const sql = yield* SqlClient.SqlClient;
  const all = yield* sql`
    SELECT 1 FROM pg_stat_activity
    WHERE datname = current_database() AND pid <> pg_backend_pid() AND query ILIKE ${`LISTEN%${channel}%`}
  `;
  return all.length;
});
/** All of them. Those of versions that know nothing of others do that too. */
const listening = listeningTo(CHANNEL);
/** Whether no server works on this database, for one that does not listen yet itself. */
export const isAlone = Effect.map(listening, (count) => count === 0);
/** Whether no other server works on this database, accounting for listeners this server holds itself. */
export const isAloneBeside = (own: Effect.Effect<number>) =>
  Effect.gen(function* () {
    const before = yield* own;
    const count = yield* listening;
    const after = yield* own;
    return count <= Math.min(before, after);
  });
/** For a server that stops: whether there is another one that does not. */
export const hasAnother = Effect.gen(function* () {
  // Itself at least, which may not have said so yet.
  const leaving = Math.max(yield* listeningTo(LEAVING), 1);
  return (yield* listening) > leaving;
});

export const migrate = runMigrations(TABLE, unwatched(null, migrations), { takingAway: TAKING_AWAY, isAlone });

/** Those among these that the database has not had. Fails if it has had another one by such a number. */
export const missingMigrations = Effect.map(SqlClient.SqlClient, (sql) =>
  Effect.fnUntraced(
    function* (keys: ReadonlyArray<string>) {
      const { lacking } = yield* compareMigrations(TABLE, keys);
      return lacking.map(({ key }) => key);
    },
    Effect.provideService(SqlClient.SqlClient, sql),
  ),
);

/** What agents build may have changed a migration that ran. All others are published with a new one for each change. */
const fits = Effect.flatMap(loftVersion, (version) =>
  isOwnBuild(version) ? sameTables(TABLE, migrations) : Effect.void,
);

const asSetting = rows(Schema.Struct({ value: Schema.String }));

/** One-shot upgrade and cleanup tasks owned by Loft core, tracked in `applied_upgrades`. */
export const coreUpgrades = [resealLegacyUpgrade, sealCallsUpgrade] as const;

/** With all tables, and sealed with this server's key. */
const migrated = <E, R>(client: Layer.Layer<SqlClient.SqlClient, E, R>) =>
  Layer.provideMerge(
    Layer.effectDiscard(
      Effect.flatMap(SqlClient.SqlClient, (sql) =>
        Effect.andThen(
          fits,
          sql.withTransaction(
            Effect.gen(function* () {
              const [lockTimeout] = yield* asSetting(sql`SELECT current_setting('lock_timeout') AS value`);
              yield* migrate;
              yield* sql`SELECT set_config('lock_timeout', ${lockTimeout?.value ?? "0"}, true)`;
              yield* sameKey;
              yield* runUpgrades({ _tag: "Core" }, coreUpgrades, { isAlone });
            }),
          ),
        ),
      ),
    ),
    client,
  );

/** As PgBouncer says it. */
const isRefusal = (error: SqlError.SqlError) =>
  ErrorText.causesOf(error).some(({ message }) => message.includes("unsupported startup parameter"));

/** With `settings`, which have to be, and with those for the planner, unless a pooler refuses connections that bring any. */
const postgres = (url: Redacted.Redacted, settings: Readonly<Record<string, string>>) => {
  const { startupParameters, ...options } = postgresOptions(url);
  return PgClient.layerFrom(
    PgClient.make({ ...options, startupParameters: { ...startupParameters, ...settings } }).pipe(
      // It connects only now.
      Effect.tap((sql) => sql`SELECT 1`),
      // BOUNDARY: a pooler says it as any other failure to connect.
      Effect.catchIf(isRefusal, () =>
        Effect.andThen(
          Effect.logWarning(
            "The pooler before PostgreSQL refuses the settings Loft connects with. Set jit to off and random_page_cost to 1.1 for its user there, or many questions take longer",
          ),
          PgClient.make({ ...options, startupParameters: settings }),
        ),
      ),
    ),
  );
};

/** PostgreSQL at `LOFT_DATABASE_URL`; without it, a PGlite database in the data directory. */
export const DatabaseLive = Layer.unwrap(
  Effect.gen(function* () {
    const { path: dataDir } = yield* DataDirectory;
    const url = yield* Config.option(Config.Redacted("LOFT_DATABASE_URL"));
    const isClustered = yield* clustered;
    return Option.match(url, {
      onNone: () =>
        migrated(
          Layer.provideMerge(
            Layer.effectDiscard(
              Effect.gen(function* () {
                if (yield* isBeside) {
                  return yield* new NotAlone({ message: "PGlite has room for one server" });
                }
                // First, or the copy would have all of the log.
                yield* clearLog();
                yield* copyBefore({ dataDir, table: TABLE, migrations: Object.keys(migrations) });
                yield* dropOldCopies(`${dataDir}/${COPIES}`);
                yield* keepLogSmall(`${dataDir}/pglite`);
                yield* keepRoom();
                return undefined;
              }),
            ),
            PgliteClient.layer({ dataDir: `${dataDir}/pglite`, startParams: START_PARAMS }),
          ),
        ),
      onSome: (value) =>
        migrated(
          // What one that is frozen or cut off has locked would hold up the others, whose connections all wait for it.
          postgres(value, isClustered ? { idle_in_transaction_session_timeout: "10s" } : {}),
        ),
    });
  }),
);
