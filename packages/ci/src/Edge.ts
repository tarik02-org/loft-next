import { BUNDLE_ABOUT, EDGE, edgeBundle, edgeNotes, updateFile } from "@loft/domain/ReleaseFiles";
import * as Effect from "effect/Effect";
import * as Digest from "effect/crypto/Digest";

import * as GitHub from "./GitHub.ts";
import * as Release from "./Release.ts";
import * as Repository from "./Repository.ts";
import * as Workflow from "./Workflow.ts";

// An Edge build is the bundle of a commit of `master`, without the other files of a nightly.

/** How many commits are looked at for one that has passed. */
const MOST_COMMITS = 100;
/** How many of the newest changes are told: those of some days, for a Loft that was not updated for as long. */
const MOST_CHANGES = 500;

/** Those of `master` that are not in the Edge build that is shown, the newest first. */
const commitsSince = Effect.fnUntraced(function* (cwd: string, shown: string | undefined) {
  const range = shown === undefined ? "HEAD" : `${shown.slice(shown.lastIndexOf(".") + 1)}..HEAD`;
  return yield* Workflow.log(cwd, ["--first-parent", `--max-count=${MOST_COMMITS}`, "--format=%H", range]);
});

/**
 * Says in the output `commit` which one to build, and nothing where there is none. It asks GitHub itself, and not the
 * event that woke it: of several merges in a row, whichever run is the last one builds the newest.
 */
export const plan = Effect.fn("Edge.plan")(function* (cwd: string) {
  const github = yield* GitHub.GitHub;
  for (const commit of yield* commitsSince(cwd, yield* github.titleOf(EDGE))) {
    if (yield* github.hasPassedCheck(commit, "passed")) {
      return yield* Workflow.setOutputs({ commit });
    }
  }
  return yield* Workflow.setOutputs({ commit: "" });
});

/** What a file of a build is called beside those of others. Nothing for one that no Loft asks for. */
const nameIn = (version: string, name: string): string | undefined =>
  name === BUNDLE_ABOUT || name === `${BUNDLE_ABOUT}.sig`
    ? name.replace(BUNDLE_ABOUT, edgeBundle(version))
    : name === updateFile(version) || name.startsWith("loft-support-")
      ? name
      : undefined;

/** A file without what differs from build to build: its version, or what is in it. */
const kindOf = (name: string): string =>
  name.replace(/-\d+\.\d+\.\d+-edge\.\d{8}\.[\da-f]{7}/, "").replace(/-[\da-f]{16}(?=\.gz$)/, "");

/**
 * All but the newest of each kind, and those of the `current` build, which may have a program that an old one had too.
 * So a program stays for as many of its own versions as a build does.
 */
export const staleOf = (
  names: ReadonlyArray<string>,
  current: ReadonlySet<string>,
  keep: number,
): ReadonlyArray<string> =>
  Object.values(Object.groupBy(names, kindOf))
    .flatMap((same = []) => same.slice(keep))
    .filter((name) => !current.has(name));

/** Publishes the commit that is checked out, unless it is in the build that is shown: an old run may be started again. */
export const publish = Effect.fn("Edge.publish")(function* (version: string, folder: string, keep: number) {
  const github = yield* GitHub.GitHub;
  const digest = yield* Digest.Digest;
  const [commit] = yield* commitsSince(".", yield* github.titleOf(EDGE));
  if (commit === undefined) {
    yield* Effect.logInfo("The Edge build that is published has this commit already");
    return;
  }
  const files = (yield* Release.filesIn(folder)).flatMap(({ name, bytes }) => {
    const as = nameIn(version, name);
    return as === undefined ? [] : [{ name: as, bytes }];
  });
  const summed = yield* Effect.forEach(files, (file) =>
    Effect.map(digest.digestHex(Digest.sha256, file.bytes), (sha256) => ({ ...file, sha256 })),
  );
  const changes = yield* Workflow.log(".", ["--first-parent", `--max-count=${MOST_CHANGES}`, "--format=%H %s"]);
  const notes = edgeNotes(
    yield* Repository.page,
    changes.map((line) => ({ commit: line.slice(0, 7), title: line.slice(line.indexOf(" ") + 1) })),
  );
  const current = new Set(files.map(({ name }) => name));
  yield* github.advancePrerelease({
    tag: EDGE,
    commit,
    title: version,
    notes,
    files: summed,
    stale: (names) => staleOf(names, current, keep),
  });
});
