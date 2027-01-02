import type { ServerPlugin } from "@loft/plugin/server/ServerPlugin";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { AccessLive } from "./access/AccessLive.ts";
import { AllowOffersLive } from "./access/AllowOffersLive.ts";
import { ApprovingLive } from "./access/ApprovingLive.ts";
import { MayAsksLive } from "./access/MayAsksLive.ts";
import { AgentsLive } from "./agent/AgentsLive.ts";
import { TurnSlotsLive } from "./agent/TurnSlotsLive.ts";
import { SaidByHandLive } from "./access/SaidByHandLive.ts";
import { AttachmentsLive } from "./files/AttachmentsLive.ts";
import { StoredFilesLive } from "./files/StoredFilesLive.ts";
import { UploadsLive } from "./files/UploadsLive.ts";
import { BlobsLive } from "./blobs/BlobsLive.ts";
import { CatalogLive } from "./catalog/CatalogLive.ts";
import { ChangesLive } from "./changes/ChangesLive.ts";
import { LeavingLive } from "./changes/leaving.ts";
import { ContextsLive } from "./context/ContextsLive.ts";
import { ConnectionsLive } from "./credentials/ConnectionsLive.ts";
import { CredentialCardsLive } from "./credentials/CredentialCardsLive.ts";
import { CredentialsOfProjectsLive } from "./credentials/credentialsOfProjects.ts";
import { CredentialPlacesLive } from "./credentials/CredentialPlacesLive.ts";
import { CredentialsLive } from "./credentials/CredentialsLive.ts";
import { KeyLeavesLive } from "./credentials/KeyLeavesLive.ts";
import { CredentialUsesLive } from "./credentials/CredentialUsesLive.ts";
import { GivenCredentialsLive } from "./credentials/GivenCredentialsLive.ts";
import { OAuthAppsLive } from "./credentials/OAuthAppsLive.ts";
import { EnginesLive } from "./engines/EnginesLive.ts";
import { EngineSessionsLive } from "./engines/EngineSessionsLive.ts";
import { SideModelsLive } from "./asking/SideModelsLive.ts";
import { EquipmentLive } from "./equipment/EquipmentLive.ts";
import { InstancesLive } from "./equipment/InstancesLive.ts";
import { TurnedOffLive } from "./equipment/TurnedOffLive.ts";
import { EnvironmentsLive } from "./environments/EnvironmentsLive.ts";
import { KnownHostFilesLive } from "./credentials/KnownHostFilesLive.ts";
import { KeptShellsLive } from "./environments/KeptShellsLive.ts";
import { TicketsGivenBackLive } from "./environments/TicketsGivenBackLive.ts";
import { demoPlugins } from "./machines/folderMachines.ts";
import { EnvironmentProvidersLive } from "./environments/EnvironmentProvidersLive.ts";
import { MachineRecordsLive } from "./environments/MachineRecordsLive.ts";
import { LocalEnvironmentLive } from "./environments/LocalEnvironmentLive.ts";
import { ArrivalsLive } from "./machines/ArrivalsLive.ts";
import { MachinesLive } from "./machines/MachinesLive.ts";
import { MachineTurnsLive } from "./events/MachineTurnsLive.ts";
import { MachineTemplatesLive } from "./machines/MachineTemplatesLive.ts";
import { TemplateImagesLive } from "./machines/TemplateImagesLive.ts";
import { CommandFilesLive } from "./commandFiles/CommandFilesLive.ts";
import { SentCallsLive } from "./mcp/SentCallsLive.ts";
import { FoundServersLive } from "./mcp/FoundServersLive.ts";
import { McpInsideLive } from "./mcp/McpInsideLive.ts";
import { McpRegistryLive } from "./mcp/McpRegistryLive.ts";
import { McpServersLive } from "./mcp/McpServersLive.ts";
import { McpSignInsLive } from "./mcp/McpSignInsLive.ts";
import { ThreadServerStoreLive } from "./mcp/ThreadServerStoreLive.ts";
import { McpToolsLive } from "./mcp/McpToolsLive.ts";
import type { McpServers } from "./mcp/McpServers.ts";
import { HandoversLive } from "./engines/HandoversLive.ts";
import { FoldersLive } from "./folders/FoldersLive.ts";
import { HistoryLive } from "./history/HistoryLive.ts";
import { ImageModelsLive } from "./images/ImageModelsLive.ts";
import { SpeechLive } from "./speech/SpeechLive.ts";
import { VoiceMessagesLive } from "./actions/VoiceMessagesLive.ts";
import { SpeechModelsLive } from "./speech/SpeechModelsLive.ts";
import { ForgetDeletedLive } from "./actions/ForgetDeletedLive.ts";
import { PluginRegistryLive } from "./registry/PluginRegistry.ts";
import { SettleMachinesLive } from "./threads/SettleMachinesLive.ts";
import { TidyLive } from "./threads/TidyLive.ts";
import { NotificationsLive } from "./notifications/NotificationsLive.ts";
import { RoomToldLive } from "./notifications/RoomToldLive.ts";
import type { NotificationOptions } from "./notifications/NotificationsLive.ts";
import { ProfilesLive } from "./profiles/ProfilesLive.ts";
import { HarnessesLive } from "./providers/HarnessesLive.ts";
import { RepositoryProgramsLive } from "./providers/RepositoryProgramsLive.ts";
import { ProviderHealthLive } from "./providers/ProviderHealthLive.ts";
import { ProvidersLive } from "./providers/ProvidersLive.ts";
import { HeardAnswersLive } from "./access/HeardAnswersLive.ts";
import { LeaveNotesLive } from "./access/LeaveNotesLive.ts";
import { LateAnswersLive } from "./access/LateAnswersLive.ts";
import { RequestsLive } from "./access/RequestsLive.ts";
import { ReferencesLive } from "./references/ReferencesLive.ts";
import { PlacesLive } from "./repositories/PlacesLive.ts";
import { RepositoriesLive } from "./repositories/RepositoriesLive.ts";
import { ownFiles } from "./plugins/ownFiles.ts";
import { PluginsLive } from "./plugins/PluginsLive.ts";
import { EnvironmentVitalsLive } from "./vitals/EnvironmentVitalsLive.ts";
import { OutsideLive } from "./outside/OutsideLive.ts";
import { ProjectionsLive } from "./projections/ProjectionsLive.ts";
import { SearchLive } from "./search/SearchLive.ts";
import { SecretsLive } from "./secrets/SecretsLive.ts";
import { ScriptJournalLive } from "./scripts/ScriptJournalLive.ts";
import { QuickJsVmLive } from "./scripts/QuickJsVmLive.ts";
import { ShellLive } from "./shell/ShellLive.ts";
import { SkillFilesLive } from "./skills/SkillFilesLive.ts";
import { ServerSkillsLive } from "./skills/ServerSkillsLive.ts";
import { SkillsLive } from "./skills/SkillsLive.ts";
import { StoragesLive } from "./storages/StoragesLive.ts";
import { SubscriptionsLive } from "./events/SubscriptionsLive.ts";
import { ToldComputersLive } from "./terminals/ToldComputersLive.ts";
import { SshVisitsLive } from "./ssh/SshVisitsLive.ts";
import { SshPlacesLive } from "./environments/SshPlacesLive.ts";
import { TerminalsLive } from "./terminals/TerminalsLive.ts";
import { ThemesLive } from "./themes/ThemesLive.ts";
import { AtWorkLive } from "./threads/AtWorkLive.ts";
import { CeilingsLive } from "./threads/CeilingsLive.ts";
import { PutAwayLive } from "./threads/PutAwayLive.ts";
import { WaitingLive } from "./threads/WaitingLive.ts";
import { HeldLevelsLive } from "./threads/HeldLevelsLive.ts";
import { ThreadEventsLive } from "./threads/ThreadEventsLive.ts";
import { ResumesLive } from "./threads/ResumesLive.ts";
import { ResumeWorkLive } from "./threads/ResumeWorkLive.ts";
import { ForwardsLive } from "./threads/ForwardsLive.ts";
import { ThreadsLive } from "./threads/ThreadsLive.ts";
import { EndedThreadsLive } from "./threads/EndedThreadsLive.ts";
import { ThreadWakesLive } from "./threads/ThreadWakesLive.ts";
import { UsagesLive } from "./usage/UsagesLive.ts";
import { DraftsLive } from "./drafts/DraftsLive.ts";
import { ViewsLive } from "./views/ViewsLive.ts";
import { OwnTlsLive } from "./secrets/OwnTlsLive.ts";
import { DatabaseReachLive } from "./http/DatabaseReach.ts";
import { StoppingLive } from "./site/Stopping.ts";
import { DeveloperModeLive } from "./updates/DeveloperModeLive.ts";
import { OwnAppLive } from "./updates/OwnAppLive.ts";
import { OwnBuildsLive } from "./updates/OwnBuildsLive.ts";
import { SuccessorLive } from "./updates/SuccessorLive.ts";
import { AllUpdatesLive } from "./updates/AllUpdatesLive.ts";
import { OwnThingsLive } from "./updates/ownThings.ts";
import { UpdatesLive } from "./updates/UpdatesLive.ts";
import { WakerLive } from "./events/WakerLive.ts";
import { PlaceFilesLive } from "./files/PlaceFilesLive.ts";
import { WorkspaceFilesLive } from "./files/WorkspaceFilesLive.ts";
import { ProjectsLive } from "./projects/ProjectsLive.ts";
import type { OPEN_HOOKS } from "./site/openRoutes.ts";

type McpServersLayer = Layer.Layer<McpServers, never, SqlClient.SqlClient | Layer.Services<typeof McpServersLive>>;

interface ServicesOptions {
  /** Others than those a person added, for tests. */
  readonly mcpServers?: McpServersLayer;
  /** Others than those that come with Loft, for tests. */
  readonly plugins?: ReadonlyArray<ServerPlugin>;
  /** Other names than those that are open to plugins, for tests. */
  readonly openHooks?: typeof OPEN_HOOKS;
  /** How long no event has to come before a thread is told of those that did, for tests. */
  readonly eventQuiet?: Duration.Input;
  /** How long after an agent was told that it can have a sandbox the next one is. */
  readonly sandboxPace?: Duration.Input;
  readonly notifications?: NotificationOptions;
}

/** What a person set up, and what threads work with. */
const RoomsLive = Layer.merge(
  ProjectsLive,
  Layer.provideMerge(Layer.merge(AttachmentsLive, UploadsLive), StoredFilesLive),
).pipe(
  Layer.provideMerge(Layer.merge(CatalogLive, InstancesLive)),
  Layer.provideMerge(EnvironmentsLive),
  Layer.provideMerge(BlobsLive),
  Layer.provideMerge(
    Layer.merge(Layer.provideMerge(EnvironmentProvidersLive, MachineRecordsLive), MachineTemplatesLive),
  ),
  Layer.provideMerge(TurnedOffLive),
  Layer.provideMerge(ConnectionsLive),
  Layer.provideMerge(CredentialPlacesLive),
  Layer.provideMerge(CredentialsLive),
  Layer.provideMerge(Layer.mergeAll(OAuthAppsLive, CredentialUsesLive, CredentialCardsLive, KeyLeavesLive)),
  Layer.provideMerge(OwnTlsLive),
  Layer.provideMerge(SecretsLive),
  Layer.provideMerge(KnownHostFilesLive),
);

const McpLive = ({ mcpServers = McpServersLive }: ServicesOptions) =>
  McpToolsLive.pipe(
    Layer.provideMerge(mcpServers),
    Layer.provideMerge(McpSignInsLive),
    Layer.provideMerge(Layer.mergeAll(McpRegistryLive, SentCallsLive, McpInsideLive, ThreadServerStoreLive)),
  );

/** Everything but the database, its folder and the HTTP server. */
export const ServicesLive = (options: ServicesOptions = {}) =>
  Layer.mergeAll(
    CredentialsOfProjectsLive,
    WakerLive(options.eventQuiet),
    TidyLive,
    SettleMachinesLive,
    ForgetDeletedLive,
    ResumeWorkLive,
    MachineTurnsLive(options.sandboxPace),
    UsagesLive,
    OutsideLive,
    SshVisitsLive,
    VoiceMessagesLive,
    Layer.provideMerge(RoomToldLive, NotificationsLive(options.notifications)),
    Layer.provideMerge(OwnThingsLive, UpdatesLive),
  ).pipe(
    Layer.provideMerge(Layer.provideMerge(AgentsLive, TurnSlotsLive)),
    // Before the runner: it goes on at once with threads that need plugins and providers.
    Layer.provideMerge(
      Layer.unwrap(
        Effect.gen(function* () {
          const plugins = options.plugins ?? (yield* ownFiles);
          return PluginsLive([...plugins, ...(yield* demoPlugins)], options.openHooks);
        }),
      ),
    ),
    Layer.provideMerge(Layer.mergeAll(ViewsLive, DraftsLive, ProjectionsLive)),
    Layer.provideMerge(Layer.mergeAll(PlacesLive, CommandFilesLive, FoundServersLive)),
    Layer.provideMerge(Layer.mergeAll(SearchLive, LeaveNotesLive, AllowOffersLive, SpeechLive)),
    Layer.provideMerge(
      Layer.provideMerge(
        Layer.merge(ToldComputersLive, KeptShellsLive),
        Layer.mergeAll(TerminalsLive, PlaceFilesLive, EnvironmentVitalsLive),
      ),
    ),
    Layer.provideMerge(
      Layer.mergeAll(ShellLive, Layer.provideMerge(FoldersLive, RepositoriesLive), ScriptJournalLive, QuickJsVmLive),
    ),
    Layer.provideMerge(SubscriptionsLive),
    Layer.provideMerge(
      Layer.mergeAll(
        MachinesLive,
        ArrivalsLive,
        LocalEnvironmentLive,
        SshPlacesLive,
        StoragesLive,
        TicketsGivenBackLive,
        TemplateImagesLive,
      ),
    ),
    Layer.provideMerge(
      Layer.provideMerge(
        Layer.provideMerge(EngineSessionsLive, Layer.merge(HandoversLive, SideModelsLive)),
        WorkspaceFilesLive,
      ),
    ),
    Layer.provideMerge(Layer.provideMerge(Layer.merge(SkillFilesLive, ServerSkillsLive), SkillsLive)),
    Layer.provideMerge(McpLive(options)),
    // Builds may have something to tell to threads, which the runner then goes on with.
    Layer.provideMerge(
      Layer.mergeAll(
        AccessLive,
        LateAnswersLive,
        Layer.provideMerge(Layer.merge(OwnBuildsLive, DeveloperModeLive), Layer.merge(SuccessorLive, OwnAppLive)),
      ),
    ),
    Layer.provideMerge(Layer.provideMerge(Layer.merge(ApprovingLive, HeardAnswersLive), RequestsLive)),
    Layer.provideMerge(Layer.merge(MayAsksLive, SaidByHandLive)),
    Layer.provideMerge(
      Layer.provideMerge(
        Layer.merge(PutAwayLive, AtWorkLive),
        Layer.mergeAll(
          AllUpdatesLive,
          CeilingsLive,
          HeldLevelsLive,
          EndedThreadsLive,
          ResumesLive,
          ThreadEventsLive,
          ThreadWakesLive,
          WaitingLive,
        ),
      ),
    ),
    Layer.provideMerge(
      Layer.provideMerge(
        Layer.mergeAll(ThreadsLive, ForwardsLive),
        Layer.provideMerge(
          Layer.mergeAll(ProfilesLive, ReferencesLive, ContextsLive, GivenCredentialsLive),
          Layer.mergeAll(HistoryLive, EnginesLive, ImageModelsLive, SpeechModelsLive, ProviderHealthLive),
        ),
      ),
    ),
    Layer.provideMerge(
      Layer.merge(
        Layer.provideMerge(Layer.provideMerge(HarnessesLive, RepositoryProgramsLive), ProvidersLive),
        ThemesLive,
      ),
    ),
    Layer.provideMerge(Layer.provideMerge(EquipmentLive, RoomsLive)),
    Layer.provideMerge(
      Layer.provideMerge(
        LeavingLive,
        Layer.mergeAll(ChangesLive, Layer.provideMerge(DatabaseReachLive, StoppingLive), PluginRegistryLive),
      ),
    ),
  );
