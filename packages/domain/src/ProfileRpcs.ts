import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { made } from "./newId.ts";
import { EngineInfo } from "./Engine.ts";
import { NotFound, Rejected } from "./error.ts";
import { AnyProfile, ProfileId, SaveModelOrder, SaveProfile } from "./Profile.ts";

export class ProfileRpcs extends RpcGroup.make(
  Rpc.make("list", { success: Schema.Array(AnyProfile) }),
  Rpc.make("create", {
    payload: Schema.Union([
      Schema.Struct({ ...made, ...SaveModelOrder.fields }),
      Schema.Struct({ ...made, ...SaveProfile.fields }),
    ]),
    success: AnyProfile,
    error: Rejected,
  }),
  /** Threads that have it work with what it says now, from their next message on. */
  Rpc.make("update", {
    payload: Schema.Union([
      Schema.Struct({ profileId: ProfileId, ...SaveModelOrder.fields }),
      Schema.Struct({ profileId: ProfileId, ...SaveProfile.fields }),
    ]),
    success: AnyProfile,
    error: Schema.Union([NotFound, Rejected]),
  }),
  /** Threads that have it go on with what they had. */
  Rpc.make("remove", { payload: { profileId: ProfileId } }),
  /** What can run agents now, and what can be set of each. */
  Rpc.make("engines", { success: Schema.Array(EngineInfo) }),
).prefix("profiles.") {}
