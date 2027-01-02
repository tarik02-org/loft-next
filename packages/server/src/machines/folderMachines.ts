import type { Environment } from "@loft/domain/Environment";
import { EnvironmentId } from "@loft/domain/Environment";
import type { Abilities } from "@loft/domain/Machine";
import { ProviderId } from "@loft/domain/Template";
import { NO_ZONE } from "@loft/domain/Zones";
import type { Plugin } from "@loft/plugin/Plugin";
import { Environments } from "@loft/plugin/server/Environments";
import type { EnvironmentProvider } from "@loft/plugin/server/EnvironmentProvider";
import { ProviderError, unavailableBy } from "@loft/plugin/server/EnvironmentProvider";
import { PortClosed } from "@loft/plugin/server/PortConnection";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as SecureRandom from "effect/crypto/SecureRandom";

import { EnvironmentPrograms } from "../environments/EnvironmentPrograms.ts";
import { EnvironmentProviders } from "../environments/EnvironmentProviders.ts";
import { connectLocally } from "../environments/localPort.ts";
import { makeWorkplaces } from "../environments/workplaces.ts";

type DiskError = Effect.Error<ReturnType<FileSystem.FileSystem["exists"]>>;
const onDisk = <A, R>(operation: Effect.Effect<A, DiskError, R>) =>
  Effect.catchTag(operation, "PlatformError", unavailableBy);

const HERE: Environment = {
  id: EnvironmentId.make("folder-machines"),
  name: "this server",
  target: { _tag: "Local" },
  zones: NO_ZONE,
};

/**
 * A stand-in for machines, for tests and the demo: each is a folder on this server, which its programs take for their
 * home. It keeps nobody from anything, so it is no provider for real work.
 */
export const makeFolderMachines = Effect.fn("makeFolderMachines")(function* (options: {
  readonly id: ProviderId;
  /** Sockets are kept below it, whose paths may not be long. */
  readonly root: string;
  readonly can: Abilities;
  /** An image that is not there, to try what comes of that. */
  readonly missing?: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const programs = yield* EnvironmentPrograms;
  const random = yield* SecureRandom.SecureRandom;
  // What runs in them is ended also when no plugin offers them any more.
  const workIn = yield* makeWorkplaces().pipe(
    Effect.provideService(EnvironmentProviders, {
      ...(yield* EnvironmentProviders),
      gone: () => Effect.never,
    }),
  );
  const { root, can } = options;
  const at = (ref: string) => `${root}/${ref}`;

  const isThere = Effect.fnUntraced(function* (ref: string) {
    if (!(yield* onDisk(fs.exists(`${at(ref)}/label`)))) {
      return yield* new ProviderError({ reason: "Missing", detail: `There is no machine ${ref}` });
    }
    return undefined;
  });
  const isAsleep = (ref: string) => onDisk(fs.exists(`${at(ref)}/asleep`));
  const mustRun = Effect.fnUntraced(function* (ref: string) {
    yield* isThere(ref);
    if (yield* isAsleep(ref)) {
      return yield* new ProviderError({ reason: "Unavailable", detail: `${ref} is asleep` });
    }
    return undefined;
  });

  const run: EnvironmentProvider["open"] = Effect.fnUntraced(function* (ref, argv, on) {
    const own = [`HOME=${at(ref)}/home`, `TMPDIR=${at(ref)}/t`, "PATH=/usr/bin:/bin:/usr/sbin:/sbin", "SHELL=/bin/sh"];
    const program = yield* Effect.catchTag(
      programs.open(HERE, { argv: ["env", "-i", ...own, ...argv] }, on),
      "EnvironmentUnavailable",
      unavailableBy,
    );
    return { ...program, exited: Effect.catchTag(program.exited, "EnvironmentUnavailable", unavailableBy) };
  });

  const provider: EnvironmentProvider = {
    id: options.id,
    name: "Folders on this server",
    can,
    gives: ["environment"],
    create: Effect.fnUntraced(function* ({ label, image }) {
      if (image === options.missing) {
        return yield* new ProviderError({ reason: "Refused", detail: `There is no image ${image}` });
      }
      const ref = (yield* random.uuidV4()).slice(0, 8);
      yield* onDisk(fs.makeDirectory(`${at(ref)}/t`, { recursive: true }));
      yield* onDisk(fs.makeDirectory(`${at(ref)}/home`, { recursive: true }));
      yield* onDisk(fs.writeFileString(`${at(ref)}/label`, label));
      return ref;
    }),
    start: Effect.fnUntraced(function* (ref) {
      yield* isThere(ref);
      yield* onDisk(fs.remove(`${at(ref)}/asleep`, { force: true }));
    }),
    cool: Effect.fnUntraced(function* (ref) {
      yield* isThere(ref);
      if (!can.suspend) {
        yield* endAll(ref);
      }
      yield* onDisk(fs.writeFileString(`${at(ref)}/asleep`, ""));
      return can.suspend ? "programs" : "disk";
    }),
    // Folders have no size.
    ...(can.resize === undefined ? {} : { resize: (ref) => Effect.as(isThere(ref), "live" as const) }),
    destroy: Effect.fnUntraced(function* (ref) {
      yield* endAll(ref);
      yield* onDisk(fs.remove(at(ref), { recursive: true, force: true }));
    }),
    list: Effect.gen(function* () {
      const all = yield* Effect.forEach(
        yield* onDisk(fs.readDirectory(root)),
        Effect.fnUntraced(function* (ref) {
          const label = yield* fs.readFileString(`${at(ref)}/label`).pipe(
            Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed("")),
            onDisk,
          );
          // Another one is just being made or destroyed, which is no trouble of the rest.
          return label === ""
            ? []
            : [
                {
                  ref,
                  label: EnvironmentId.make(label),
                  state: (yield* isAsleep(ref)) ? ("cold" as const) : ("hot" as const),
                },
              ];
        }),
      );
      return all.flat();
    }),
    open: Effect.fnUntraced(function* (ref, argv, on) {
      yield* mustRun(ref);
      return yield* run(ref, argv, on);
    }),
    connect: Effect.fnUntraced(function* (ref, port) {
      yield* mustRun(ref);
      return yield* Effect.catchTag(connectLocally(port), "SocketError", () => new PortClosed({ port }));
    }),
  };
  /** Also in one that is asleep. */
  const endAll = (ref: string) =>
    Effect.scoped(
      Effect.flatMap(
        workIn({ provider: { ...provider, open: run }, ref }, HERE),
        (workplace) => workplace.endTerminals,
      ),
    );
  return provider;
});

const DEMO = "demo";

/**
 * With `LOFT_DEMO`, a plugin that makes environments without anything that makes real ones. It is here and not with the
 * other plugins, as it has to know what Loft leaves running in a machine: real ones end all of it by themselves.
 */
export const demoPlugins = Effect.gen(function* () {
  if (!(yield* Config.Boolean("LOFT_DEMO").pipe(Config.withDefault(false)))) {
    return Array<Plugin>();
  }
  const fs = yield* FileSystem.FileSystem;
  const demo = yield* makeFolderMachines({
    id: ProviderId.make(DEMO),
    root: yield* fs.makeTempDirectoryScoped({ directory: "/tmp", prefix: "loft-m-" }),
    can: { suspend: true, keepsDisk: true, resize: ["cpus", "memoryMb", "diskGb"] },
  });
  // Nothing would find what runs in them again. They stay while the plugin is off, as those of any other do.
  yield* Effect.addFinalizer(() =>
    Effect.ignore(
      Effect.flatMap(
        demo.list,
        Effect.forEach(({ ref }) => demo.destroy(ref), { discard: true }),
      ),
    ),
  );
  return [
    ServerPlugin.make({
      id: DEMO,
      name: "Demo environments",
      description:
        "Makes environments that are only folders on this server and keep nobody from anything, to try Loft.",
      layer: Environments.add(demo),
    }),
  ];
});
