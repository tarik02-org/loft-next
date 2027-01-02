import { Rejected } from "@loft/domain/error";
import { ModelOrder, Profile, ProfileId } from "@loft/domain/Profile";
import type { AnyProfile, SaveAnyProfile } from "@loft/domain/Profile";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { StoredSpeed } from "../history/StoredSpeed.ts";
import { overlap } from "./places.ts";
import type { ProfileQueries } from "./ProfilesLive.ts";

const ProfileJson = Schema.fromJsonString(
  Schema.Union([ModelOrder, Schema.Struct({ ...Profile.fields, speed: StoredSpeed })]),
);
const [encode, decode] = [Schema.encodeSync(ProfileJson), Schema.decodeSync(ProfileJson)];
const lower = ({ name }: Pick<AnyProfile, "name">) => name.toLowerCase();

/** `ProfileQueries` in memory. It has none that cannot be read. */
export const profileStoreTest = (
  profiles = new Map<string, AnyProfile>(),
  projects: Parameters<typeof overlap>[2] = new Map(),
): ProfileQueries => {
  const write = (id: ProfileId, input: SaveAnyProfile) =>
    Effect.suspend(() => {
      if (
        [...profiles.values()].some(
          (one) => one.id !== id && lower(one) === lower(input) && overlap(one, input, projects),
        )
      ) {
        return Effect.fail(new Rejected({ reason: { _tag: "NameTaken" }, detail: "This name is taken" }));
      }
      profiles.set(id, decode(encode({ ...input, id })));
      return Effect.void;
    });

  return {
    list: Effect.sync(() => [...profiles.values()].toSorted((one, other) => (lower(one) < lower(other) ? -1 : 1))),
    get: (id) => Effect.sync(() => profiles.get(id)),
    add: (input, newId = crypto.randomUUID()) => Effect.as(write(ProfileId.make(newId), input), ProfileId.make(newId)),
    change: (id, input) => (profiles.has(id) ? write(ProfileId.make(id), input) : Effect.void),
    remove: (id) => Effect.sync(() => void profiles.delete(id)),
  };
};
