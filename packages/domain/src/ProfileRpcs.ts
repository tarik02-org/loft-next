import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { made } from "./newId.ts";
import { EngineInfo } from "./Engine.ts";
import { NotFound, Rejected } from "./error.ts";
import { AnyProfile, ProfileId, SaveAnyProfile } from "./Profile.ts";

export class ProfileRpcs extends RpcGroup.make(
  Rpc.make("list", { success: Schema.Array(AnyProfile) }),
  Rpc.make("create", {
    payload: { ...made, profile: SaveAnyProfile },
    success: AnyProfile,
    error: Rejected,
  }),
  /** Threads that have it work with what it says now, from their next message on. */
  Rpc.make("update", {
    payload: { profileId: ProfileId, profile: SaveAnyProfile },
    success: AnyProfile,
    error: Schema.Union([NotFound, Rejected]),
  }),
  /** Threads that have it go on with what they had. */
  Rpc.make("remove", { payload: { profileId: ProfileId } }),
  /** What can run agents now, and what can be set of each. */
  Rpc.make("engines", { success: Schema.Array(EngineInfo) }),
).prefix("profiles.") {}
