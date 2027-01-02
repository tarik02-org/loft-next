import { ChangedFile, RepositoryId } from "@loft/domain/Repository";
import { EnvironmentId } from "@loft/domain/Environment";
import * as Schema from "effect/Schema";

/** Which changes count: with `real`, not those of spaces alone. */
export const Counted = Schema.Literals(["all", "real"]);
export type Counted = typeof Counted.Type;

/** A checkout that a project works in. */
export const Checkout = Schema.Struct({
  id: RepositoryId,
  /** Its top folder. */
  path: Schema.String,
  environmentId: EnvironmentId,
  /** What the environment is called. */
  environment: Schema.String,
  /** Whether commands begin in it there. */
  isMain: Schema.Boolean,
});
export type Checkout = typeof Checkout.Type;

export const Changes = Schema.Struct({
  /** None while no branch is checked out. */
  branch: Schema.NullOr(Schema.String),
  /** The main branch, as far as it is known here; none for changes since the last commit. */
  base: Schema.NullOr(Schema.String),
  /** Commits that are not on the branch it is pushed to, and the other way round. */
  ahead: Schema.Int,
  behind: Schema.Int,
  files: Schema.Array(ChangedFile),
  /** Whether there are more files. */
  isCut: Schema.Boolean,
});
export type Changes = typeof Changes.Type;
