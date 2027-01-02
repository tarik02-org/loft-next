import type * as Environment from "@loft/domain/Environment";
import type { EquipmentWord, InstanceRef } from "@loft/domain/Equipment";
import type { NotFound, Rejected } from "@loft/domain/error";
import type { Instance, View } from "@loft/domain/Instance";
import type * as Settings from "@loft/domain/Settings";
import type { Sayings } from "@loft/domain/Policy";
import type * as Project from "@loft/domain/Project";
import type * as Thread from "@loft/domain/Thread";
import type { SettingsChange } from "@loft/domain/SettingsChange";
import type * as Zone from "@loft/domain/Zone";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** What agents of a project can use now. */
export interface Equipped {
  readonly own: Project.Project;
  /** What it is inside of, from the top. */
  readonly parents: ReadonlyArray<Project.Project>;
  readonly environments: ReadonlyArray<Environment.Environment>;
  /** What everywhere, its zone what it is inside of and itself say together; for a thread, with its agents. */
  readonly settings: Settings.Resolved;
  /** The same, place by place. */
  readonly layers: ReadonlyArray<Settings.Layer>;
  /** By this one can tell how any instance is for the project: see `standingIn`. */
  readonly view: View;
}

/** Whose equipment is meant: that of a thread and its subagents, or all that any thread of the project has. */
export type Whose = Thread.ThreadId | "any";

/** What comes into a project beside what there is, for all of its threads, or for one. */
export interface Brought {
  /** For that thread and its subagents alone. All of it has to be in the zone of the project. */
  readonly threadId?: Thread.ThreadId | undefined;
  readonly environmentIds?: ReadonlyArray<Environment.EnvironmentId>;
  readonly instances?: ReadonlyArray<Pick<Instance, "ref" | "zones" | "projectId">>;
  /** Of what else comes with them, such as what a message speaks of. */
  readonly zoneIds?: ReadonlyArray<Zone.ZoneId>;
  readonly by: EquipmentWord["by"];
}

/** What a project begins with, by the hand of a person. */
export interface BeginningWithZones extends Project.NewPlace {
  /** Without it, it is called as its first thread: see `followTitle`. */
  readonly name?: string;
  readonly instances?: ReadonlyArray<Pick<Instance, "ref" | "zones" | "projectId"> & { readonly isHere: boolean }>;
}

export interface Settlement {
  readonly projectIds: ReadonlyArray<Project.ProjectId>;
  readonly threadId?: Thread.ThreadId;
}

export class Projects extends Context.Service<
  Projects,
  {
    /** Run a transaction without the project family or zone changing under it. */
    readonly withTree: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
    /** Project or thread settlements, once the transaction has committed. */
    readonly nextSettlement: Effect.Effect<Settlement>;
    readonly settledThread: (thread: Pick<Thread.Thread, "id" | "projectId">) => Effect.Effect<void>;
    readonly list: Effect.Effect<ReadonlyArray<Project.Project>>;
    /** In the order of the list, without those that are gone. */
    readonly some: (ids: ReadonlyArray<Project.ProjectId>) => Effect.Effect<ReadonlyArray<Project.Project>>;
    readonly get: (id: Project.ProjectId) => Effect.Effect<Project.Project, NotFound>;
    /** All that is inside it, at any depth. */
    readonly inside: (id: Project.ProjectId) => Effect.Effect<ReadonlyArray<Project.Project>>;
    readonly create: (beginning: BeginningWithZones) => Effect.Effect<Project.Project, NotFound | Rejected>;
    /** One without threads, to put others inside. Without a name it is called as the first one that comes. */
    readonly make: (
      input: Omit<Project.NewProject, "name"> & Partial<Pick<Project.NewProject, "name">>,
      newId?: string,
    ) => Effect.Effect<Project.Project, NotFound | Rejected>;
    readonly update: (id: Project.ProjectId, change: Project.UpdateProject) => Effect.Effect<Project.Project, NotFound>;
    /** Changes only what is spoken of. */
    readonly configure: (id: Project.ProjectId, change: SettingsChange) => Effect.Effect<Project.Project, NotFound>;
    /**
     * Puts it into another one, or to the top, with all that is inside; with a name, into a new one that is made there. If
     * there is one with that `newId`, this was done before.
     */
    readonly move: (
      id: Project.ProjectId,
      parentId: Project.ProjectId | null,
      name?: string,
      newId?: string,
    ) => Effect.Effect<Project.Project, NotFound | Rejected>;
    /** Why that would be refused; nothing if it would not. */
    readonly tryMove: (
      id: Project.ProjectId,
      parentId: Project.ProjectId | null,
    ) => Effect.Effect<string | null, NotFound>;
    /** Takes one at the top to a zone, with all that is inside. */
    readonly enter: (id: Project.ProjectId, zoneId: Zone.ZoneId) => Effect.Effect<Project.Project, NotFound | Rejected>;
    /** Pins these in this order, and unpins all others. */
    readonly pin: (ids: ReadonlyArray<Project.ProjectId>) => Effect.Effect<void>;
    /**
     * Attaches and detaches environments, from the next command on. All of its tree must share a zone, also with what was
     * attached before: the conversations know of it.
     */
    readonly equip: (
      id: Project.ProjectId,
      change: Project.EquipProject,
    ) => Effect.Effect<Project.Project, NotFound | Rejected>;
    /** Adds this to what there is. All of it has to be in the zone of the project. */
    readonly bring: (id: Project.ProjectId, brought: Brought) => Effect.Effect<void, NotFound | Rejected>;
    /** Has the whole project have what one of its threads has alone. */
    readonly share: (
      id: Project.ProjectId,
      threadId: Thread.ThreadId,
      brought: Pick<Brought, "environmentIds" | "instances">,
    ) => Effect.Effect<void, NotFound | Rejected>;
    /** A person has it gone from there, or from a thread alone, and no agent takes it again. */
    readonly sendAway: (
      id: Project.ProjectId,
      ref: InstanceRef,
      threadId?: Thread.ThreadId,
    ) => Effect.Effect<void, NotFound>;
    /** A new thread begins with what another one has beside their project. */
    readonly copyEquipment: (from: Thread.ThreadId, to: Thread.ThreadId) => Effect.Effect<void>;
    /** A person wrote there: it goes first, with those that it is inside of, and is open again. */
    readonly touch: (id: Project.ProjectId) => Effect.Effect<void>;
    /** Something happened that is worth a look: it is open again, in the place it had. */
    readonly reopen: (id: Project.ProjectId) => Effect.Effect<void>;
    /** What the agent of a thread waited for has come: its project is not settled any more, if a person had settled it. */
    readonly comeBack: (id: Thread.ThreadId) => Effect.Effect<void>;
    /** Calls it as its first thread, unless it has a name of its own. */
    readonly followTitle: (id: Project.ProjectId) => Effect.Effect<void>;
    /** Puts what is directly inside it one place up. */
    readonly lift: (id: Project.ProjectId) => Effect.Effect<void>;
    /**
     * Has nobody find these any more, nor what belongs to them, until they are restored. Refused while anything else is
     * inside one of them.
     */
    readonly setAside: (ids: ReadonlyArray<Project.ProjectId>) => Effect.Effect<void, Rejected>;
    /** Those that were deleted and can be restored, the last ones first. */
    readonly deleted: Effect.Effect<ReadonlyArray<Project.DeletedProject>>;
    /** The one of these with this project or thread. */
    readonly deletedWith: (id: string) => Effect.Effect<Project.DeletedProject | undefined>;
    /** Those whose time to be restored is over. */
    readonly overdue: Effect.Effect<ReadonlyArray<Project.ProjectId>>;
    /** All that was deleted with the one, and the one itself. */
    readonly deletedTogether: (id: Project.ProjectId) => Effect.Effect<ReadonlyArray<Project.ProjectId>>;
    /** With all that was deleted with it. It is where it was, or at the top if that is gone. */
    readonly restore: (id: Project.ProjectId) => Effect.Effect<Project.Project, NotFound>;
    /** For good. Refused while anything else is inside one of them. */
    readonly remove: (ids: ReadonlyArray<Project.ProjectId>) => Effect.Effect<void, Rejected>;
    /**
     * What a project has for all of its threads, or what one of them has. Without environments that have left the
     * project's zone since.
     */
    readonly equipped: (id: Project.ProjectId, whose?: Whose) => Effect.Effect<Equipped, NotFound>;
    /** The `settings` of `equipped`, for who needs nothing else. */
    readonly settingsIn: (id: Project.ProjectId) => Effect.Effect<Settings.Resolved, NotFound>;
    /**
     * `settingsIn` for who asks of many: all is read once, by the first of them. To be had anew each time, and not kept.
     */
    readonly settingsOfMany: Effect.Effect<(id: Project.ProjectId) => Effect.Effect<Settings.Resolved, NotFound>>;
    /** What policies say there, for `heardIn`. */
    readonly saidIn: (id: Project.ProjectId) => Effect.Effect<Sayings, NotFound>;
    /** What holds for one thread: what its project has, and behind that what it says itself. */
    readonly settingsOf: (
      thread: Pick<Thread.Thread, "id" | "title" | "projectId" | "settings" | "level" | "agent" | "parent">,
    ) => Effect.Effect<Settings.Resolved, NotFound>;
    readonly layout: (id: Project.ProjectId) => Effect.Effect<Project.Layout, NotFound>;
    readonly saveLayout: (id: Project.ProjectId, layout: Project.Arranged) => Effect.Effect<void, NotFound>;
  }
>()("@loft/server/projects/Projects") {}
