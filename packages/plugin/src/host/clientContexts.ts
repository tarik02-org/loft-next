import type { Connections } from "@loft/domain/Connection";
import type { Environment } from "@loft/domain/Environment";
import type { Level } from "@loft/domain/Level";
import type { Model } from "@loft/domain/Model";
import type { Project, ProjectId } from "@loft/domain/Project";
import type { OlderInProject, Thread, ThreadId } from "@loft/domain/Thread";
import type { TurnedOff } from "@loft/domain/TurnedOff";
import type { Zone, ZoneId } from "@loft/domain/Zone";
import { createContext } from "react";

import type { CommandOffers } from "../client/Command.ts";
import type { KnownEquipment, PageProperties, SignInOutcome } from "../client/known.ts";
import type { TabAddress } from "../client/Tab.ts";
import type { ListedStore, ViewStore } from "../client/view.tsx";

// What the app gives to all that is drawn in it. Plugins read it with the hooks of `client/`, and give nothing here.

export const CommandsContext = createContext<CommandOffers | undefined>(undefined);

export const ThreadsContext = createContext<ReadonlyArray<Thread> | undefined>(undefined);
/** Threads that are not among the known ones, as nobody has looked at them for long. */
export interface OlderThreads {
  /** Which projects have some. */
  readonly inProjects: ReadonlyArray<OlderInProject>;
  /** Has these be among the known ones too. */
  readonly bring: (ids: ReadonlyArray<ThreadId>) => Promise<unknown>;
  /** The same of all in a project but subagents. */
  readonly bringOf: (projectId: ProjectId) => Promise<unknown>;
}
export const OlderThreadsContext = createContext<OlderThreads | undefined>(undefined);
export const ProjectsContext = createContext<ReadonlyArray<Project> | undefined>(undefined);
export interface KnownLevels {
  readonly made: ReadonlyArray<Level>;
  readonly visible: ReadonlyArray<Level>;
}
export const LevelsContext = createContext<KnownLevels | undefined>(undefined);
export const ModelsContext = createContext<ReadonlyArray<Model> | undefined>(undefined);
export const ZonesContext = createContext<ReadonlyArray<Zone> | undefined>(undefined);
export const EnvironmentsContext = createContext<ReadonlyArray<Environment> | undefined>(undefined);
export const EquipmentContext = createContext<KnownEquipment | undefined>(undefined);
export interface TurningOff {
  readonly list: ReadonlyArray<TurnedOff>;
  /** The person is told if it does not work. */
  readonly set: (row: TurnedOff, isOff: boolean) => void;
}
/** The connections that a person has turned off. */
export const TurnedOffContext = createContext<TurningOff | undefined>(undefined);
/** Whether there is no connection to the server. */
export const AwayContext = createContext<boolean | undefined>(undefined);
export const PagePropertiesContext = createContext<PageProperties | undefined>(undefined);
export const ConnectionsContext = createContext<Connections | undefined>(undefined);
/** Null where the browser has come back from no sign-in. */
export const SignedInContext = createContext<SignInOutcome | null | undefined>(undefined);

export const ZoneForNewContext = createContext<(() => ZoneId) | undefined>(undefined);

/** The tabs of plugins in a project, in all parts of the screen. */
export interface OpenTabs {
  readonly get: () => ReadonlyArray<TabAddress>;
  readonly subscribe: (onChange: () => void) => () => void;
}
export const OpenTabsContext = createContext<OpenTabs | undefined>(undefined);

/** The tab that something is in; none where there are no tabs. */
export interface TabHere {
  /** Whether keys are for it. */
  readonly isActive: () => boolean;
  /** Lets a person type in it. */
  readonly focus: () => void;
}
export const TabHereContext = createContext<TabHere | undefined>(undefined);

export interface Views {
  /** Of the project; where there is none, what the person has everywhere. */
  readonly place: ViewStore;
  readonly person: ViewStore;
  readonly tab: string;
  readonly path: ReadonlyArray<string>;
}
/** What a person has begun and not sent yet, wherever they are. */
export const DraftsContext = createContext<ListedStore | undefined>(undefined);

/** Calls it as the person leaves, for what is not kept yet, until what it answers is called. */
export const LeavingContext = createContext<(save: () => void) => () => void>(() => () => undefined);

export const ViewsContext = createContext<Views | undefined>(undefined);
