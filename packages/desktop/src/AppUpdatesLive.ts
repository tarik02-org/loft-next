import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { DESKTOP_WINDOWS } from "@loft/domain/ReleaseFiles";
import type { ShellApp } from "@loft/domain/Shell";
import { LOFT_KEYS } from "@loft/domain/Signed";
import type { UpdateMode } from "@loft/domain/Update";
import { bySha256, getWhole } from "@loft/plugin/server/Download";
import { SetupFailed } from "@loft/plugin/server/Setup";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { AppUpdates } from "./AppUpdates.ts";
import { ElectronApp } from "./electron/ElectronApp.ts";
import { ElectronSession } from "./electron/ElectronSession.ts";
import { KeptStore } from "./KeptStore.ts";
import { channelOf, newestApp, NoUpdate } from "./newestApp.ts";
import type { NewestApp } from "./newestApp.ts";
import { OWN } from "./pages.ts";
import { Updater } from "./Updater.ts";

const LOOKS = Duration.hours(1);
const ROOM = "There isn't enough room on the disk to update the app. It needs about 1 GB";
/** What the updater writes if the newer one didn't run. */
const PROBLEM = "problem";
/** So often a page is told how far a download is. */
const PARTS = 50;

/** What a published app has in its `package.json`: `packages/ci/src/Desktop.ts`. */
const decodeOwn = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Struct({ version: Schema.String, built: Schema.DateTimeUtcFromString })),
);

interface State {
  readonly newer: NewestApp | undefined;
  readonly step: ShellApp["step"];
  readonly part: number | null;
  readonly problem: string | null;
}
const NOTHING: State = { newer: undefined, step: null, part: null, problem: null };

export const makeAppUpdates = Effect.fn("makeAppUpdates")(function* (keys = LOFT_KEYS) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const app = yield* ElectronApp;
  const kept = yield* KeptStore;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const updater = yield* Updater;
  const services = yield* Effect.context<
    Effect.Services<ReturnType<typeof getWhole>> | Effect.Services<ReturnType<typeof newestApp>>
  >();

  const published = yield* fs
    .readFileString(path.join(yield* app.resources, "app.asar/package.json"))
    .pipe(Effect.flatMap(decodeOwn), Effect.option, Effect.map(Option.getOrUndefined));
  const channel = published === undefined ? undefined : channelOf(published.version);
  /** Nothing where the app can't update itself: there is no package for Linux, and nobody publishes a checkout. */
  const own =
    published !== undefined && channel !== undefined && (app.isMac || app.isWindows) && (yield* updater.isThere)
      ? { ...published, channel }
      : undefined;

  const program = yield* app.program;
  // On a Mac, `Loft.app/Contents/MacOS/Loft`.
  const replaced = app.isMac ? path.resolve(program, "../../..") : path.dirname(program);
  const around = path.dirname(replaced);
  const folder = path.join(around, ".loft-update");
  /** What there is in the folder of a version. */
  const inVersion = app.isMac ? path.basename(replaced) : DESKTOP_WINDOWS;

  const state = yield* Ref.make(NOTHING);
  const changed = yield* PubSub.unbounded<void>();
  const inTurn = yield* Semaphore.make(1);
  let isReplacing = false;
  /** What didn't run in the place of this one, and why. */
  let failed: { readonly version: string; readonly why: string } | undefined;

  const tell = (now: Partial<State>) =>
    Effect.andThen(
      Ref.update(state, (before) => ({ ...before, ...now })),
      Effect.asVoid(PubSub.publish(changed, undefined)),
    );
  const tellWhy = ({ detail }: NoUpdate) =>
    Effect.andThen(
      Effect.logWarning("The app has no newer version of itself", { why: detail }),
      tell({ step: null, part: null, problem: detail }),
    );

  /** Why nobody can put another app in the place of this one. */
  const mayReplace = Effect.gen(function* () {
    if (program.includes("/AppTranslocation/")) {
      return yield* new NoUpdate({
        detail:
          "Move Loft to your Applications folder and open it there. Until then, macOS keeps it from being updated",
      });
    }
    yield* Effect.forEach([around, replaced], (one) => fs.access(one, { writable: true })).pipe(
      Effect.catchTag("PlatformError", () =>
        Effect.fail(
          new NoUpdate({
            detail: `You can't change apps in ${around}. Ask whoever installed Loft to update it, or move it to a folder of your own`,
          }),
        ),
      ),
    );
    return undefined;
  });

  const unpack = (archive: string, into: string) =>
    app.isMac
      ? spawner.exitCode(ChildProcess.make("/usr/bin/ditto", ["-x", "-k", archive, into])).pipe(
          Effect.filterOrFail(
            (code) => code === 0,
            () => new SetupFailed({ detail: ROOM }),
          ),
          Effect.asVoid,
        )
      : fs.rename(archive, path.join(into, inVersion));

  /** What was left by versions before, and by one that is not the newest any more. */
  const tidy = Effect.fnUntraced(
    function* (...wanted: ReadonlyArray<string>) {
      const all = yield* fs.readDirectory(folder);
      yield* Effect.forEach(
        all.filter((name) => !wanted.includes(name)),
        (name) => fs.remove(path.join(folder, name), { recursive: true, force: true }),
        { discard: true },
      );
      if (wanted.length === 0) {
        yield* fs.remove(folder, { recursive: true });
      }
    },
    // The updater may not have ended yet, and it is there again the next time.
    Effect.ignore,
  );

  const look = Effect.gen(function* () {
    if (own === undefined || (yield* Ref.get(state)).step !== null) {
      return;
    }
    const found = yield* Effect.provideContext(newestApp(own.channel, app.isMac, keys), services);
    const newer = DateTime.isGreaterThan(found.built, own.built) ? found : undefined;
    const last = newer !== undefined && newer.version === failed?.version ? failed : undefined;
    yield* tell({ newer, problem: last?.why ?? null });
    yield* tidy(...(newer === undefined ? [] : [newer.version]), ...(last === undefined ? [] : [PROBLEM]));
  });

  const getNewer = Effect.gen(function* () {
    const { newer, step } = yield* Ref.get(state);
    if (newer === undefined || step !== null) {
      return step === "ready";
    }
    yield* mayReplace;
    yield* tell({ step: "downloading", part: null, problem: null });
    if (!(yield* fs.exists(path.join(folder, newer.version)))) {
      yield* getWhole(
        {
          folder,
          version: newer.version,
          file: app.isMac ? path.join(inVersion, "Contents/Info.plist") : inVersion,
          what: `Loft ${newer.version}`,
          integrity: bySha256(newer.sha256),
          unpack: (archive, into) => Effect.provideContext(unpack(archive, into), services),
        },
        Effect.succeed({ request: newer.request, name: "GitHub" }),
        (part) => {
          const shown = Math.floor(part * PARTS) / PARTS;
          return Effect.flatMap(Ref.get(state), (now) => (now.part === shown ? Effect.void : tell({ part: shown })));
        },
      ).pipe(Effect.provideContext(services));
    }
    yield* tell({ step: "ready", part: null });
    return true;
  }).pipe(
    Effect.catchTag(["PlatformError", "SetupFailed"], ({ message }) =>
      Effect.fail(new NoUpdate({ detail: message.includes("ENOSPC") ? ROOM : message })),
    ),
  );

  const get = getNewer.pipe(
    Effect.catchTag("NoUpdate", (why) => Effect.as(tellWhy(why), false)),
    Semaphore.withPermits(inTurn, 1),
    Effect.withSpan("AppUpdates.get"),
  );
  const check = look.pipe(
    Effect.catchTag("NoUpdate", tellWhy),
    Semaphore.withPermits(inTurn, 1),
    Effect.withSpan("AppUpdates.check"),
  );

  const lookByItself = Effect.gen(function* () {
    const mode = (yield* kept.now).appUpdates;
    if (mode === "off") {
      return;
    }
    yield* check;
    // What didn't run is only tried again if the person says so.
    if (mode === "itself" && (yield* Ref.get(state)).problem === null) {
      yield* get;
    }
  });

  const begin = Effect.gen(function* () {
    if (own === undefined) {
      return;
    }
    const why = Option.getOrUndefined(yield* Effect.option(fs.readFileString(path.join(folder, PROBLEM))));
    const { appTried: version } = yield* kept.now;
    if (why !== undefined && version !== null) {
      failed = { version, why: `${why}, so the one before is back` };
      yield* Effect.logWarning("The newer version of the app didn't run", { why, version });
      yield* tell({ problem: failed.why });
    }
    yield* Effect.forkScoped(Effect.repeat(lookByItself, Schedule.spaced(LOOKS)));
  });

  const choose = Effect.fn("AppUpdates.choose")(function* (mode: UpdateMode) {
    yield* kept.change((now) => ({ ...now, appUpdates: mode }));
    yield* tell({});
    yield* lookByItself;
  });

  const startUpdater = Effect.fnUntraced(function* (opens: boolean) {
    const { newer, step } = yield* Ref.get(state);
    if (newer === undefined || step !== "ready" || isReplacing) {
      return;
    }
    isReplacing = true;
    yield* kept.change((before) => ({ ...before, appTried: newer.version }));
    yield* updater.start({
      app: replaced,
      program: path.relative(replaced, program),
      with: path.join(folder, newer.version, inVersion),
      folder,
      opens,
    });
  });

  const replace = startUpdater(true).pipe(
    Effect.andThen(app.quit),
    Effect.catchTag("PlatformError", (error) =>
      Effect.andThen(Effect.logError("The newer version of the app was not put in place", { error }), app.restart([])),
    ),
    Effect.withSpan("AppUpdates.replace"),
  );

  const finish = Effect.flatMap(app.isEndedByPerson, (is) => (is ? startUpdater(false) : Effect.void)).pipe(
    Effect.ignore({ log: "Error", message: "The newer version of the app was not put in place" }),
    Effect.withSpan("AppUpdates.finish"),
  );

  const now = Effect.gen(function* () {
    if (own === undefined) {
      return undefined;
    }
    const { newer, step, part, problem } = yield* Ref.get(state);
    const { appUpdates: mode } = yield* kept.now;
    return { version: own.version, newer: newer?.version ?? null, mode, step, part, problem };
  });
  const changes = Stream.fromPubSub(changed);

  return AppUpdates.of({ now, changes, begin, check, choose, get, replace, finish });
});

/** As the pages are asked for, so by the proxy of the system too. */
export const asTheApp = Layer.provide(
  // Shared, it would take the place of those that ask a server with its own key.
  Layer.fresh(FetchHttpClient.layer),
  Layer.effect(
    FetchHttpClient.Fetch,
    Effect.map(ElectronSession, ({ fetchIn }) => fetchIn(OWN)),
  ),
);

export const AppUpdatesLive = Layer.effect(AppUpdates, makeAppUpdates()).pipe(
  Layer.provide([asTheApp, NodeCrypto.layer]),
);
