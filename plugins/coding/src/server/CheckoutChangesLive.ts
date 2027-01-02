import * as LfsPointer from "@loft/domain/LfsPointer";
import type { ProjectId } from "@loft/domain/Project";
import { RepositoryProblem } from "@loft/domain/Repository";
import type { ChangedFile, RepositoryId, Since } from "@loft/domain/Repository";
import { Checkouts, SAFE_GIT } from "@loft/plugin/server/Checkouts";
import { Environments } from "@loft/plugin/server/Environments";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import * as Base64 from "effect/encoding/Base64";

import { CheckoutChanges } from "./CheckoutChanges.ts";
import { ASKED, foldsOf } from "./folds.ts";
import type { Attributes } from "./folds.ts";
import * as Git from "./git.ts";

/** In characters. */
const LONGEST_PATCH = 512 * 1024;
/** Of one with all lines of the file, which has those that are gone as well. */
const LONGEST_WHOLE = 2 * LONGEST_PATCH;

/** As many bytes of a file are printed at once. */
const PART = 1024 * 1024;

const makeCheckoutChanges = Effect.fn("makeCheckoutChanges")(function* () {
  const { ofProject, run } = yield* Checkouts;
  const environments = yield* Environments;

  const git = Effect.fnUntraced(function* (
    id: RepositoryId,
    argv: ReadonlyArray<string>,
    /** Exit codes that are no failure. */
    fine: ReadonlyArray<number> = [0],
    options: Parameters<typeof run>[2] = {},
  ) {
    const printed = yield* run(id, [...SAFE_GIT, ...argv], options);
    return fine.includes(printed.exitCode)
      ? printed
      : yield* new RepositoryProblem({
          detail: printed.error.trim().slice(0, 500) || `git ended with ${printed.exitCode}`,
        });
  });

  /** What to compare the files with. */
  const baseOf = Effect.fnUntraced(function* (id: RepositoryId, since: Since, hasCommits: boolean) {
    if (!hasCommits) {
      return { name: null, commit: Git.NOTHING };
    }
    if (since === "commit") {
      return { name: null, commit: "HEAD" };
    }
    const refs = yield* git(id, [
      "for-each-ref",
      "--format=%(refname) %(symref)",
      "refs/remotes/origin/HEAD",
      "refs/remotes/origin/main",
      "refs/remotes/origin/master",
      "refs/heads/main",
      "refs/heads/master",
      // What the first one points to.
      "refs/remotes/origin",
    ]);
    const main = Git.mainBranchOf(refs.text);
    if (main === undefined) {
      return yield* new RepositoryProblem({
        detail: "There is no main branch to compare with: neither origin has one, nor is there main or master",
      });
    }
    const fork = yield* git(id, ["merge-base", "HEAD", main]);
    return { name: Git.shortName(main), commit: fork.text.trim() };
  });

  const statusOf = (id: RepositoryId) =>
    Effect.map(git(id, ["status", "--porcelain=v2", "--branch", "--untracked-files=all", "-z"]), ({ text, isCut }) => ({
      ...Git.parseStatus(text),
      isCut,
    }));

  /** The lines of files that git does not track. It is no failure if they cannot be counted there. */
  const linesOf = Effect.fnUntraced(
    function* (id: RepositoryId, untracked: ReadonlyArray<string>) {
      if (untracked.length === 0) {
        return new Map<string, number>();
      }
      const { text } = yield* run(id, Git.countLines(untracked, LONGEST_PATCH));
      return Git.parseCounts(text);
    },
    Effect.orElseSucceed(() => new Map<string, number>()),
  );

  /** Says of files whether they are folded. Changes are shown also where nobody can tell. */
  const folding = Effect.fnUntraced(function* (id: RepositoryId, files: ReadonlyArray<ChangedFile>) {
    if (files.length === 0) {
      return files;
    }

    const input = files.map(({ path }) => `${path}\0`).join("");
    const said = yield* git(id, ["check-attr", "-z", "--stdin", ...ASKED], [0], { input }).pipe(
      Effect.map(({ text }) => Git.parseAttributes(text)),
      Effect.orElseSucceed(() => new Map<string, Attributes>()),
    );

    return files.map((file) => {
      const folds = file.kind === "Conflicted" ? undefined : foldsOf(file.path, said.get(file.path) ?? new Map());
      return folds === undefined ? file : { ...file, folds };
    });
  });

  const checkouts = Effect.fn("CheckoutChanges.checkouts")(function* (projectId: ProjectId) {
    const all = yield* ofProject(projectId);
    return yield* Effect.forEach(all, ({ id, path, environmentId, isMain }) =>
      environments.get(environmentId).pipe(
        Effect.map(({ name }) => [{ id, path, environmentId, environment: name, isMain }]),
        // It was deleted just now.
        Effect.catchTag("NotFound", () => Effect.succeed([])),
      ),
    ).pipe(Effect.map((found) => found.flat()));
  });

  const changes: CheckoutChanges["Service"]["changes"] = Effect.fn("CheckoutChanges.changes")(function* (
    id,
    { since, counted },
  ) {
    const status = yield* statusOf(id);
    const { name, commit } = yield* baseOf(id, since, status.hasCommits);
    const diff = yield* git(id, [
      "diff",
      ...Git.PLAINLY,
      ...Git.spaces(counted),
      "--raw",
      "--numstat",
      "-z",
      commit,
      "--",
    ]);
    const lines = yield* linesOf(id, status.untracked.slice(0, Git.MOST_FILES));
    const files = [
      // Of one that is cut, the end is missing, where they are counted.
      ...Git.parseDiff(diff.text, status.conflicted, { areAllCounted: counted === "real" && !diff.isCut }),
      ...status.untracked.map((path) => {
        const added = lines.get(path) ?? null;
        return { path, from: null, kind: "Untracked" as const, added, removed: added === null ? null : 0 };
      }),
    ].toSorted((one, other) => (one.path < other.path ? -1 : 1));
    const { branch, ahead, behind } = status;
    return {
      branch,
      base: name,
      ahead,
      behind,
      files: yield* folding(id, files.slice(0, Git.MOST_FILES)),
      isCut: status.isCut || diff.isCut || files.length > Git.MOST_FILES,
    };
  });

  const patch: CheckoutChanges["Service"]["patch"] = Effect.fn("CheckoutChanges.patch")(function* (
    id,
    { since, counted },
    { path, from, isWhole = false },
  ) {
    const maxSize = isWhole ? LONGEST_WHOLE : LONGEST_PATCH;
    const status = yield* statusOf(id);
    const { text, isCut } = status.untracked.includes(path)
      ? // It answers with 1 when there is a difference, as there always is.
        yield* git(id, ["diff", ...Git.PLAINLY, "--no-index", "--", "/dev/null", path], [0, 1], { maxSize })
      : yield* git(
          id,
          [
            "diff",
            ...Git.PLAINLY,
            ...Git.spaces(counted),
            ...(isWhole ? Git.WHOLE : []),
            (yield* baseOf(id, since, status.hasCommits)).commit,
            "--",
            path,
            ...(from === undefined ? [] : [from]),
          ],
          [0],
          { maxSize },
        );
    return isCut ? { text: "", isTooLong: true } : { text, isTooLong: false };
  });

  /** Nothing is fetched for somebody who only looks. */
  const storedSize = Effect.fnUntraced(function* (id: RepositoryId, { oid, size }: LfsPointer.LfsPointer) {
    const { text } = yield* git(id, Git.countStored(oid), [0, 1, 2]);
    return Number(text) === size
      ? size
      : yield* new RepositoryProblem({ detail: "Git LFS has not fetched it to this folder" });
  });

  const blob: CheckoutChanges["Service"]["blob"] = Effect.fn("CheckoutChanges.blob")(function* (id, oid) {
    const kept = Number((yield* git(id, ["cat-file", "-s", oid])).text);
    const pointer =
      kept > LfsPointer.LONGEST ? undefined : LfsPointer.read((yield* git(id, ["cat-file", "blob", oid])).text);
    const size = pointer === undefined ? kept : yield* storedSize(id, pointer);
    const part = Effect.fnUntraced(function* (from: number, length: number) {
      const piece = { from, size: length };
      const print = pointer === undefined ? Git.printPart(oid, piece) : Git.printStoredPart(pointer.oid, piece);
      const { text } = yield* git(id, print, [0], { maxSize: 2 * PART });
      const bytes = Result.getOrUndefined(Base64.decode(text.replaceAll(/\s/g, "")));
      return bytes?.length === length ? bytes : yield* new RepositoryProblem({ detail: "Git did not say all of it" });
    });

    return {
      size,
      read: (offset, length) =>
        Stream.fromIterable(Array.from({ length: Math.ceil(length / PART) }, (_, index) => index * PART)).pipe(
          Stream.mapEffect((from) => part(offset + from, Math.min(PART, length - from))),
        ),
    };
  });

  return CheckoutChanges.of({ checkouts, changes, patch, blob });
});

export const CheckoutChangesLive = Layer.effect(CheckoutChanges, makeCheckoutChanges());
