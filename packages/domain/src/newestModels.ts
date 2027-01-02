import type { ModelId } from "./Model.ts";
import { partsOf } from "./Model.ts";
import { releaseOf } from "./modelNames.ts";

/** A model that does one thing beside threads, such as making images. */
export interface ModelBeside {
  readonly id: ModelId;
  /** Who made it, as `vendorOf` calls that. */
  readonly vendor: string;
  readonly provider: string;
  /** When it came out, where that is known: `2026-12-08`. */
  readonly released?: string;
}

const nameOf = (id: ModelId) => {
  const { name } = partsOf(id);
  return name.slice(name.lastIndexOf("/") + 1);
};

/**
 * The newest of one vendor, in all its variants and of all who provide it. Versions say which is newer only where the
 * name before them is the same, and else the day does on which any of that name came out.
 */
const newestOf = <One extends ModelBeside>(ofVendor: ReadonlyArray<One>): ReadonlyArray<One> => {
  const all = ofVendor.map((model) => ({ model, release: releaseOf(nameOf(model.id)) }));
  const lines = [...Map.groupBy(all, ({ release }) => release.stem).values()].map((line) => ({
    version: Math.max(...line.map(({ release }) => release.version)),
    released: line.map(({ model }) => model.released ?? "").toSorted((one, other) => other.localeCompare(one))[0] ?? "",
    line,
  }));
  const [newest] = lines.toSorted(
    (one, other) => other.released.localeCompare(one.released) || other.version - one.version,
  );
  return newest?.line.flatMap(({ model, release }) => (release.version === newest.version ? [model] : [])) ?? [];
};

/** Those that no newer one of their vendor is there beside, in the order in which they came. */
export const newestOfEach = <One extends ModelBeside>(models: ReadonlyArray<One>): ReadonlyArray<One> => {
  const isNewest = new Set([...Map.groupBy(models, ({ vendor }) => vendor).values()].flatMap(newestOf));
  return models.filter((model) => isNewest.has(model));
};

/** Of the models of one provider the one without anything behind its version. */
export const plainestOf = <One extends ModelBeside>(models: ReadonlyArray<One>): One | undefined =>
  models.toSorted(
    (one, other) =>
      one.vendor.localeCompare(other.vendor) || one.id.length - other.id.length || one.id.localeCompare(other.id),
  )[0];
