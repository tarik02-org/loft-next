import type { ModelFacts, Price } from "@loft/domain/Model";
import { makerOf } from "@loft/domain/modelNames";
import type { ProviderModel } from "@loft/domain/Provider";
import type { KnownModel, ModelCatalog } from "@loft/plugin/server/ModelCatalog";

import { makesByName, takesByName } from "./named.ts";

/** What all catalogs say of a model together, and which of them says it. */
export interface Known {
  readonly name: string | null;
  /** As all catalogs write it, whichever says it. */
  readonly made: string | null;
  readonly released: string | null;
  readonly facts: ModelFacts;
  readonly spoken: KnownModel["spoken"];
  /** Whether a catalog knows the very service, and that this is one of its models. */
  readonly isOfService: boolean;
  readonly from: ProviderModel["from"];
}

/** A price of nothing is that of a plan, or not known: nobody is told that a model is free. */
const paid = (price: Price | null) => (price !== null && price.input === 0 && price.output === 0 ? null : price);
const plainly = (made: string) => {
  const { maker, name } = makerOf(made);
  return `${maker}/${name}`;
};
/** What every catalog says is taken so, whichever it is. */
const taken = (known: KnownModel): KnownModel => ({
  ...known,
  name: known.name?.replace(/ \(latest\)$/, "") ?? null,
  made: known.made === null ? null : plainly(known.made),
  price: paid(known.price),
});

/**
 * Each value is from the first that knows it: the very service before the model's maker, and a catalog that is made for
 * this before what an engine has.
 */
export function lookUp(catalogs: Iterable<ModelCatalog>, baseUrl: string, id: string): Known {
  const found = [...catalogs]
    .toSorted((one, other) => Number(one.isOfEngine) - Number(other.isOfEngine))
    .flatMap((catalog) => catalog.find(baseUrl, id).map((known) => ({ catalog, known: taken(known) })));
  const ofService = found.filter(({ known }) => known.isOfService);
  const all = [...ofService, ...found.filter(({ known }) => !known.isOfService)];
  const first = (field: keyof KnownModel, among = all) => among.find(({ known }) => known[field] !== null);

  const window = first("window");
  const values = {
    name: first("name"),
    window,
    // Of another service it would say nothing beside this window.
    longestInput: window,
    longestAnswer: first("longestAnswer"),
    efforts: first("efforts"),
    takes: first("takes"),
    makes: first("makes"),
    // A service that is known sets its own prices, and then nobody else's are taken for them.
    price: first("price", ofService.length > 0 ? ofService : all),
    protocol: first(
      "spoken",
      ofService.toSorted((one, other) => Number(other.catalog.isOfEngine) - Number(one.catalog.isOfEngine)),
    ),
  };
  return {
    name: values.name?.known.name ?? null,
    made: first("made")?.known.made ?? null,
    released: first("released")?.known.released ?? null,
    facts: {
      window: window?.known.window ?? null,
      longestInput: window?.known.longestInput ?? null,
      longestAnswer: values.longestAnswer?.known.longestAnswer ?? null,
      efforts: values.efforts?.known.efforts ?? null,
      takes: values.takes?.known.takes ?? takesByName(id),
      makes: values.makes?.known.makes ?? makesByName(id),
      price: values.price?.known.price ?? null,
      ...(values.price?.known.speedPrices === undefined ? {} : { speedPrices: values.price.known.speedPrices }),
    },
    spoken: values.protocol?.known.spoken ?? null,
    isOfService: ofService.length > 0,
    from: {
      name: values.name?.catalog.name ?? null,
      protocol: values.protocol?.catalog.name ?? null,
      window: window?.catalog.name ?? null,
      longestInput: window !== undefined && window.known.longestInput !== null ? window.catalog.name : null,
      longestAnswer: values.longestAnswer?.catalog.name ?? null,
      efforts: values.efforts?.catalog.name ?? null,
      takes: values.takes?.catalog.name ?? null,
      makes: values.makes?.catalog.name ?? null,
      price: values.price?.catalog.name ?? null,
    },
  };
}
