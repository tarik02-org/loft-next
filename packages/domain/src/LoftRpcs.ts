import type * as RpcGroup from "effect/rpc/RpcGroup";

import { AgentRpcs } from "./AgentRpcs.ts";
import { ChangeRpcs } from "./ChangeRpcs.ts";
import { ComputerRpcs } from "./ComputerRpcs.ts";
import { ConnectionRpcs } from "./ConnectionRpcs.ts";
import { ContextRpcs } from "./ContextRpcs.ts";
import { CredentialRpcs } from "./CredentialRpcs.ts";
import { DiagnosticsRpcs } from "./DiagnosticsRpcs.ts";
import { DraftRpcs } from "./DraftRpcs.ts";
import { EnvironmentRpcs } from "./EnvironmentRpcs.ts";
import { EquipmentRpcs } from "./EquipmentRpcs.ts";
import { FileRpcs } from "./FileRpcs.ts";
import { HandoverRpcs } from "./HandoverRpcs.ts";
import { LicenseRpcs } from "./LicenseRpcs.ts";
import { MachineRpcs } from "./MachineRpcs.ts";
import { McpRpcs } from "./McpRpcs.ts";
import { NotificationRpcs } from "./NotificationRpcs.ts";
import { PluginRpcs } from "./PluginRpcs.ts";
import { ProfileRpcs } from "./ProfileRpcs.ts";
import { HarnessRpcs } from "./HarnessRpcs.ts";
import { ProviderRpcs } from "./ProviderRpcs.ts";
import { ReferenceRpcs } from "./ReferenceRpcs.ts";
import { FolderRpcs } from "./FolderRpcs.ts";
import { RequestRpcs } from "./RequestRpcs.ts";
import { SearchRpcs } from "./SearchRpcs.ts";
import { SecretRpcs } from "./SecretRpcs.ts";
import { SettingsRpcs } from "./SettingsRpcs.ts";
import { SkillRpcs } from "./SkillRpcs.ts";
import { SpeechRpcs } from "./SpeechRpcs.ts";
import { StorageRpcs } from "./StorageRpcs.ts";
import { SubscriptionRpcs } from "./SubscriptionRpcs.ts";
import { TerminalRpcs } from "./TerminalRpcs.ts";
import { ThemeRpcs } from "./ThemeRpcs.ts";
import { ThreadRpcs } from "./ThreadRpcs.ts";
import { TurnedOffRpcs } from "./TurnedOffRpcs.ts";
import { UpdateRpcs } from "./UpdateRpcs.ts";
import { UsageRpcs } from "./UsageRpcs.ts";
import { ViewRpcs } from "./ViewRpcs.ts";
import { ProjectCommandRpcs } from "./ProjectCommandRpcs.ts";
import { ProjectRpcs } from "./ProjectRpcs.ts";
import { ZoneRpcs } from "./ZoneRpcs.ts";

/**
 * All that is asked of the server but what only plain HTTP can do: cookies are in `CookieApi`, and bytes, webhooks and
 * OAuth callbacks are routes of the server. The app asks over a WebSocket, scripts over a POST each.
 *
 * No class, unlike the groups in it: for one, TypeScript compares all methods of a group over all requests wherever these are
 * asked for, and with some two hundred of them that is more than it does for one line.
 */
const groups = [
  ComputerRpcs,
  ConnectionRpcs,
  ContextRpcs,
  CredentialRpcs,
  DiagnosticsRpcs,
  DraftRpcs,
  EnvironmentRpcs,
  EquipmentRpcs,
  FileRpcs,
  HandoverRpcs,
  LicenseRpcs,
  MachineRpcs,
  McpRpcs,
  NotificationRpcs,
  PluginRpcs,
  ProfileRpcs,
  AgentRpcs,
  ProjectCommandRpcs,
  ProviderRpcs,
  HarnessRpcs,
  ReferenceRpcs,
  FolderRpcs,
  RequestRpcs,
  SearchRpcs,
  SecretRpcs,
  SettingsRpcs,
  SkillRpcs,
  SpeechRpcs,
  StorageRpcs,
  SubscriptionRpcs,
  TerminalRpcs,
  ThemeRpcs,
  ThreadRpcs,
  TurnedOffRpcs,
  UpdateRpcs,
  UsageRpcs,
  ViewRpcs,
  ProjectRpcs,
  ZoneRpcs,
] as const;

export const LoftRpcs: RpcGroup.RpcGroup<RpcGroup.Rpcs<typeof ChangeRpcs | (typeof groups)[number]>> = ChangeRpcs.merge(
  ...groups,
);
