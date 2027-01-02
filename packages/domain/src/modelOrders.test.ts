import { expect, it } from "vite-plus/test";

import { ModelId } from "./Model.ts";
import { inOrder, ordersIn } from "./modelOrders.ts";
import { ProfileId } from "./Profile.ts";
import type { ModelOrder } from "./Profile.ts";
import { layersOf, resolve } from "./Settings.ts";
import { ZoneId } from "./Zone.ts";

const HOME = { id: ZoneId.make("home"), name: "Home", settings: {} };
const settings = resolve(layersOf({}, HOME, []));
const [ONE, TWO, GONE] = [ModelId.make("harbour/one"), ModelId.make("pier/two"), ModelId.make("pier/gone")];
const order = (id: string, more: Partial<ModelOrder> = {}): ModelOrder => ({
  id: ProfileId.make(id),
  name: id,
  _tag: "Order",
  asks: "speech",
  models: [TWO, GONE, ONE],
  ...more,
});
const offers = {
  models: [{ id: ONE }, { id: TWO }],
  orders: [
    order("both"),
    order("nothing left", { models: [GONE] }),
    order("elsewhere", { zones: { _tag: "Only", zoneIds: [ZoneId.make("work")] } }),
  ],
};
const meant = (chosen: Parameters<typeof inOrder>[2]) => inOrder(settings, offers, chosen).map(({ id }) => id);

it("gives the models of a profile in their order, without those that may not be used, and adds none", () => {
  expect(meant({ profile: ProfileId.make("both") })).toEqual([TWO, ONE]);
  expect(meant(ONE)).toEqual([ONE]);
  expect(meant(GONE)).toEqual([]);
});

it("offers no profile that is for another place, or has no model that may be used", () => {
  expect(meant({ profile: ProfileId.make("elsewhere") })).toEqual([]);
  expect(ordersIn(settings, offers).map(({ name }) => name)).toEqual(["both"]);
});
