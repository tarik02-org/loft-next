import type { ModelId } from "./Model.ts";
import type { Chosen, ModelOrder } from "./Profile.ts";
import type { Resolved } from "./Settings.ts";
import { profileIn } from "./whoRuns.ts";

// What comes of a choice for something that needs no agent: `docs/internals/models.md`.

/** What there is for it: all models and profiles, wherever they may be used. */
export interface Offers<One> {
  readonly models: ReadonlyArray<One>;
  readonly orders: ReadonlyArray<ModelOrder>;
}

/** The models that a choice means there, in their order. What may not be used is left out, and none is ever added. */
export const inOrder = <One extends { readonly id: ModelId }>(
  settings: Resolved,
  { models: allowed, orders }: Offers<One>,
  chosen: Chosen,
): ReadonlyArray<One> => {
  const wanted =
    typeof chosen === "string"
      ? [chosen]
      : (orders.find((one) => one.id === chosen.profile && profileIn(settings, one))?.models ?? []);
  return wanted.flatMap((id) => allowed.find((one) => one.id === id) ?? []);
};

/** Profiles of which at least one model may be used there. */
export const ordersIn = <One extends { readonly id: ModelId }>(
  settings: Resolved,
  offers: Offers<One>,
): ReadonlyArray<ModelOrder> => offers.orders.filter(({ id }) => inOrder(settings, offers, { profile: id }).length > 0);
