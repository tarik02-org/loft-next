import { ProfileRpcs } from "@loft/domain/ProfileRpcs";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Engines } from "../engines/Engines.ts";
import { once } from "@loft/database/once";
import { Profiles } from "./Profiles.ts";

const decodeForm = Schema.decodeUnknownEffect(Schema.JsonObject);

export const profileRpcs = ProfileRpcs.toLayer(
  Effect.gen(function* () {
    const store = yield* Profiles;
    const engines = yield* Engines;
    return ProfileRpcs.of({
      "profiles.list": () => store.all,
      "profiles.create": ({ newId, ...profile }) =>
        once(
          newId,
          (id) => Effect.map(store.all, (all) => all.find((one) => one.id === id)),
          store.create(profile, newId),
        ),
      "profiles.update": ({ profileId, ...profile }) => store.update(profileId, profile),
      "profiles.remove": ({ profileId }) => store.remove(profileId),
      "profiles.engines": () =>
        Effect.flatMap(
          engines.list,
          Effect.forEach(({ id, name, options }) =>
            Effect.map(Effect.orDie(decodeForm(Schema.toJsonSchemaDocument(options).schema)), (form) => ({
              id,
              name,
              options: form,
            })),
          ),
        ),
    });
  }),
);
