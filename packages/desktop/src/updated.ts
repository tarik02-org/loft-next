import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

// What the updater starts a new version with: a file that this has to make once it runs, or the one before comes back.

const UPDATED = "--updated=";
/** Only to see whether it runs. Nobody is to notice it, and it ends by itself. */
const TRIED = "--try-update=";

const fileIn = (args: ReadonlyArray<string>, name: string) =>
  args.find((one) => one.startsWith(name))?.slice(name.length);
export const updatedIn = (args: ReadonlyArray<string>): string | undefined => fileIn(args, UPDATED);
export const triedIn = (args: ReadonlyArray<string>): string | undefined => fileIn(args, TRIED);

/** Of these arguments, what another start of the app is to have too. */
export const withoutUpdated = (args: ReadonlyArray<string>): ReadonlyArray<string> =>
  args.filter((one) => !one.startsWith(UPDATED));

export const sayRuns = Effect.fn("sayRuns")(function* (file: string) {
  yield* Effect.ignore((yield* FileSystem.FileSystem).writeFileString(file, ""), {
    log: "Warn",
    message: "The updater was not told that the app runs",
  });
});
