import type { Citation } from "@loft/domain/Citation";
import type { PluginId } from "@loft/domain/Plugin";
import type { CallId } from "@loft/domain/CallId";
import type { Answer, WordsPlace } from "@loft/domain/Request";
import type { Source } from "@loft/domain/Settings";
import type { Approval, ApprovalForOthers, Approver, ToApprove } from "@loft/plugin/server/Approvers";
import type { ThreadId } from "@loft/domain/Thread";
import type { OriginsOfPlugin } from "@loft/plugin/server/Origins";
import type { WhoIsOfPlugin } from "@loft/plugin/server/WhoIs";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

import type { Intended } from "./Access.ts";

/** By whose message something was done, and by which word of the person. */
export type ByOthers = NonNullable<NonNullable<Answer["approver"]>["asked"]>;
export interface AskedForOthers extends Omit<ToApprove, "steps" | "unanswered" | "repository"> {
  readonly callId: CallId;
  /** All that is asked together. */
  readonly parts: ReadonlyArray<Pick<Intended, "kind" | "target" | "mayBeForOthers">>;
}

/** Asks the approver that the person has chosen, before they are asked themselves. */
export class Approving extends Context.Service<
  Approving,
  {
    readonly register: (plugin: PluginId, approver: Approver) => Effect.Effect<void, never, Scope.Scope>;
    /** By which a plugin says what its messages go back to. */
    readonly registerOrigins: (plugin: PluginId, origins: OriginsOfPlugin) => Effect.Effect<void, never, Scope.Scope>;
    /** By which a plugin says who somebody is in a service. */
    readonly registerWhoIs: (plugin: PluginId, whoIs: WhoIsOfPlugin) => Effect.Effect<void, never, Scope.Scope>;
    /** The agent of a thread says what its requests go by, until the turn that goes on ends or it says something else. */
    readonly goBy: (threadId: ThreadId, said: ReadonlyArray<Citation>) => Effect.Effect<void>;
    readonly goesBy: (threadId: ThreadId) => Effect.Effect<ReadonlyArray<Citation>>;
    /** What a plugin is called that has one. */
    readonly titleOf: (plugin: PluginId) => string | undefined;
    /** Nothing without an approver. One that is slow, broken or not sure leaves it to the person. */
    readonly decide: (
      one: Omit<ToApprove, "steps" | "unanswered" | "repository"> & {
        readonly repository?: Intended["repository"];
        /** What goes along with it. The words of the person among that count as with `goBy`, if an approver can have them. */
        readonly forwards?: ReadonlyArray<Citation>;
      },
    ) => Effect.Effect<
      | {
          readonly name: string;
          readonly approval: Approval;
          /** Where the words stand that it goes by, if they have a place in a thread. */
          readonly by: WordsPlace | undefined;
          /** The place whose instructions it goes by, if it goes by such. */
          readonly standing: Source | undefined;
        }
      | undefined
    >;
    /**
     * The same where others have a hand in the call, as far as the person lets them ask for things. Nothing if one of them
     * may ask for nothing there, or it is nothing that others may ever ask for: then only the person decides.
     */
    readonly decideForOthers: (one: AskedForOthers) => Effect.Effect<
      | {
          readonly name: string;
          readonly approval: ApprovalForOthers;
          /** Whose message it goes by with a yes, and which word of the person. */
          readonly asked?: ByOthers;
        }
      | undefined
    >;
  }
>()("@loft/server/access/Approving") {}
