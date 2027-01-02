import type { Environment, EnvironmentId } from "@loft/domain/Environment";
import { NotFound } from "@loft/domain/error";
import type * as Domain from "@loft/domain/Repository";
import { RepositoryProblem } from "@loft/domain/Repository";
import type { ProjectId } from "@loft/domain/Project";
import type { RepositoryId } from "@loft/domain/Repository";
import { SAFE_GIT } from "@loft/plugin/server/Checkouts";
import * as Cache from "effect/Cache";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import { Catalog } from "../catalog/Catalog.ts";
import { ask } from "@loft/database/Store";
import { EnvironmentPrograms } from "../environments/EnvironmentPrograms.ts";
import { makeCheckoutDiscovery } from "./checkoutDiscovery.ts";
import { CheckoutStore } from "./CheckoutStore.ts";
import { CheckoutStoreLive } from "./CheckoutStoreLive.ts";
import { withoutPassword } from "./remotes.ts";
import { headIn } from "./head.ts";
import { Repositories } from "./Repositories.ts";
import type { Head, CheckoutThere } from "./Repositories.ts";

/** A repository of any size answers in this time, or somebody has to look themselves. */
const PATIENCE = Duration.seconds(20);
const LONGEST_LISTING = 4 * 1024 * 1024;
/** How long it is known what a folder is in; shorter when it is in nothing, as it may be cloned next. */
const FOUND_LASTS = Duration.minutes(10);
const MISSED_LASTS = Duration.seconds(20);
const HEAD_LASTS = Duration.minutes(1);
/** Whoever wants to know how a checkout stands wants something else first. */
const HEAD_PATIENCE = Duration.seconds(3);

interface Place {
  readonly environment: Environment;
  readonly path: string;
}

const problem = (detail: string) => new RepositoryProblem({ detail });

const keyOf = ({ environmentId, path }: Pick<CheckoutThere, "environmentId" | "path">) => `${environmentId} ${path}`;

export const makeRepositories = Effect.fn("makeRepositories")(function* () {
  const catalog = yield* Catalog;
  const checkouts = yield* CheckoutStore;
  const programs = yield* EnvironmentPrograms;

  const print = (
    { environment, path }: Place,
    argv: ReadonlyArray<string>,
    { maxSize = LONGEST_LISTING, input }: { readonly maxSize?: number; readonly input?: string } = {},
  ) =>
    programs
      .print(environment, argv, {
        cwd: path,
        // Its messages are shown among ours, and nobody is there to answer a question.
        env: { LC_ALL: "C", GIT_TERMINAL_PROMPT: "0" },
        timeout: PATIENCE,
        maxSize,
        ...(input === undefined ? {} : { input }),
      })
      .pipe(Effect.catchTag("FileFailed", ({ message }) => problem(message)));

  const git = Effect.fnUntraced(function* (
    place: Place,
    argv: ReadonlyArray<string>,
    /** Exit codes that are no failure. */
    fine: ReadonlyArray<number> = [0],
    options: Parameters<typeof print>[2] = {},
  ) {
    const printed = yield* print(place, [...SAFE_GIT, ...argv], options);
    return fine.includes(printed.exitCode)
      ? printed
      : yield* problem(printed.error.trim().slice(0, 500) || `git ended with ${printed.exitCode}`);
  });

  /** The checkout that a folder is in, or a file's. */
  const lookAt = Effect.fnUntraced(function* (environment: Environment, path: string) {
    const at = (folderPath: string) => git({ environment, path: folderPath }, ["rev-parse", "--show-toplevel"]);
    // Of a file, its folder is meant; it may also be gone by now.
    const top = yield* /[^/\\]+[/\\][^/\\]+$/.test(path)
      ? Effect.catchTag(at(path), "RepositoryProblem", () => at(path.replace(/[/\\][^/\\]*$/, "")))
      : at(path);
    const folder = top.text.replace(/\r?\n$/, "");
    const remote = yield* git({ environment, path: folder }, ["remote", "get-url", "origin"], [0, 2, 128]);
    const address = remote.exitCode === 0 ? remote.text.trim() : "";
    return { path: folder, remote: address === "" ? null : withoutPassword(address) };
  });

  // Agents call many tools in the same few folders.
  const known = yield* Cache.makeWith(
    ({ id, path }: { readonly id: EnvironmentId; readonly path: string }) =>
      Effect.gen(function* () {
        const environment = (yield* catalog.environments).find((one) => one.id === id);
        return environment === undefined ? undefined : yield* lookAt(environment, path);
      }).pipe(Effect.orElseSucceed(() => undefined)),
    {
      capacity: 500,
      timeToLive: (exit) => (Exit.isSuccess(exit) && exit.value !== undefined ? FOUND_LASTS : MISSED_LASTS),
    },
  );

  const around = Effect.fn("Repositories.around")((environment: Environment, path: string) =>
    Cache.get(known, { id: environment.id, path }),
  );

  const lastHeads = new Map<string, Head>();
  const heads = yield* Cache.makeWith(
    Effect.fnUntraced(function* ({ id, path }: { readonly id: EnvironmentId; readonly path: string }) {
      const key = keyOf({ environmentId: id, path });
      const asked = Effect.gen(function* () {
        const place = { environment: yield* catalog.environment(id), path };
        const [status, log] = yield* Effect.all(
          [
            git(place, ["status", "--porcelain=v2", "--branch"]),
            // It fails before the first commit.
            git(place, ["log", "-1", "--format=%h %ct %s"], [0, 128]),
          ],
          { concurrency: "unbounded" },
        );
        return { ...headIn(status.text, log.text), at: yield* Clock.currentTimeMillis };
      });
      const head = yield* asked.pipe(Effect.timeout(HEAD_PATIENCE), Effect.option);
      if (Option.isSome(head)) {
        lastHeads.set(key, head.value);
      }
      return lastHeads.get(key);
    }),
    { capacity: 500, timeToLive: () => HEAD_LASTS },
  );

  const { notice, noticed } = yield* makeCheckoutDiscovery(around);

  const placeOf = Effect.fnUntraced(function* (id: Domain.RepositoryId) {
    const repository = yield* ask(checkouts.placeOf(id));
    if (repository === undefined) {
      return yield* new NotFound({ entity: "Repository", id });
    }
    const environment = yield* catalog.environment(repository.environmentId);
    return { environment, path: repository.path };
  });

  const look = Effect.fn("Repositories.look")(lookAt);
  const checkoutsInRepositories = Effect.fnUntraced(function* (id: ProjectId) {
    return yield* ask(checkouts.ofProject(id));
  });
  const at = Effect.fnUntraced(function* (ids: ReadonlyArray<EnvironmentId>) {
    return yield* ask(checkouts.at(ids));
  });
  const remotes = Effect.fnUntraced(function* (within?: ReadonlyArray<ProjectId>) {
    return yield* ask(checkouts.remotes(within));
  });

  const branch = Effect.fn("Repositories.branch")(function* ({
    environmentId,
    path,
  }: Pick<CheckoutThere, "environmentId" | "path">) {
    const environment = yield* catalog.environment(environmentId);
    const { text } = yield* git({ environment, path }, ["symbolic-ref", "--quiet", "--short", "HEAD"], [0, 1]);
    return text.trim() || null;
  });

  const head = Effect.fn("Repositories.head")(
    ({ environmentId, path }: Pick<CheckoutThere, "environmentId" | "path">) =>
      Cache.get(heads, { id: environmentId, path }),
  );

  const lastHead = Effect.fnUntraced(function* (checkout: Pick<CheckoutThere, "environmentId" | "path">) {
    return yield* Effect.sync(() => lastHeads.get(keyOf(checkout)));
  });

  const run: Repositories["Service"]["run"] = Effect.fn("Repositories.run")(function* (id, argv, options) {
    return yield* print(yield* placeOf(id), argv, options);
  });

  const ignored = Effect.fn("Repositories.ignored")(function* (id: RepositoryId, paths: ReadonlyArray<string>) {
    const place = yield* placeOf(id);
    if (paths.length === 0) {
      return new Set<string>();
    }
    // It knows no literal paths, but takes only what a path begins with for more than its name.
    const { text } = yield* git(place, ["--no-literal-pathspecs", "check-ignore", "-z", "--stdin"], [0, 1, 128], {
      input: paths.map((path) => `./${path}\0`).join(""),
    });
    return new Set(text.split("\0").map((path) => path.replace(/^\.\//, "")));
  });

  return Repositories.of({
    around,
    look,
    checkouts: checkoutsInRepositories,
    at,
    remotes,
    branch,
    head,
    lastHead,
    notice,
    noticed,
    run,
    ignored,
  });
});

export const RepositoriesLive = Layer.effect(Repositories, makeRepositories()).pipe(Layer.provide(CheckoutStoreLive));
