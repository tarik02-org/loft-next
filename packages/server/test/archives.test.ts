import type { Environment } from "@loft/domain/Environment";
import { waitFor, waitUntil } from "@loft/domain/testing/waiting";
import { ProviderError } from "@loft/plugin/server/EnvironmentProvider";
import type { EnvironmentProvider } from "@loft/plugin/server/EnvironmentProvider";
import { expect, layer } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";

import { Blobs } from "../src/blobs/Blobs.ts";
import { StorageStore } from "../src/blobs/StorageStore.ts";
import { MachineRecords } from "../src/environments/MachineRecords.ts";
import { Machines } from "../src/machines/Machines.ts";
import {
  endMachines,
  arrived,
  awake,
  bringProvider,
  folders,
  inside,
  KEEPS_DISK,
  later,
  machine,
  made,
  using,
} from "./support/kits/machinery.ts";
import { broken } from "./support/kits/bytesHere.ts";
import { anotherHere, bucketHere, inServerHere, MachinesHere, MachinesPlace } from "./support/kits/machinesHere.ts";
import { keepIn } from "./support/kits/storageKit.ts";

endMachines();

// What becomes of a machine and of what is in it, on the way to its archive and back. That commands of agents use a
// machine as `using` does is in `agentsInMachines.test.ts`.

/** All that is stored of a machine. */
const storedOf = Effect.fnUntraced(function* ({ id }: Environment) {
  const blobs = yield* Blobs;
  return yield* blobs.at(yield* blobs.fresh).list(`machines/${id}/`);
});

/** A `tar` that says it is another one, and how it ended. */
const strangeTar = (version: string, exit: number) => `#!/bin/sh
PATH=/usr/bin:/bin; export PATH
case "$1" in
  --version) echo "${version}";;
  -cf) tar "$@" || exit 9
    echo "tar: ./file: Cannot read" >&2
    exit ${exit};;
  *) exec tar "$@";;
esac
`;

/** As far as it is used here. An image may have none, and neither may who runs this. */
const ZSTD = `#!/bin/sh
case "$*" in *-dc) what=createZstdDecompress;; *) what=createZstdCompress;; esac
exec '${process.execPath}' -e "process.stdin.pipe(require('node:zlib').$what()).pipe(process.stdout)"
`;
/** Pi's daemon comes into a machine by this, too. */
const strangeDd = (script: string) => `#!/bin/sh
case "$1" in bs=1048576) ${script}; exit;; esac
PATH=/usr/bin:/bin; export PATH
exec dd "$@"
`;
const NO_ZSTD = "#!/bin/sh\nexit 127\n";

/** Has machines find these programs before those of the system, and answers how to replace one. */
const withPrograms = Effect.fnUntraced(function* (scripts: Readonly<Record<string, string>>) {
  const fs = yield* FileSystem.FileSystem;
  const programs = yield* fs.makeTempDirectoryScoped();
  const put = (name: string, script: string) =>
    Effect.orDie(fs.writeFileString(`${programs}/${name}`, script, { mode: 0o755 }));
  yield* Effect.forEach(Object.entries(scripts), ([name, script]) => put(name, script));
  const change = (provider: EnvironmentProvider): EnvironmentProvider => ({
    ...provider,
    open: (ref, argv, on) => provider.open(ref, ["env", `PATH=${programs}:/usr/bin:/bin`, ...argv], on),
  });
  return { change, put };
});
const withTar = (tar: string) => Effect.map(withPrograms({ tar }), ({ change }) => change);

/** Puts another folder in the place of `~/work/shared` while `tar` unpacks: OverlayFS gives the same one another inode. */
const ANOTHER_INODE = `#!/bin/sh
PATH=/usr/bin:/bin; export PATH
case "$1" in
  -x*) ;;
  -cf) exec tar --sort=name "$@";; # The link comes before the large file, and so before the swap.
  *) exec tar "$@";;
esac
swap='cd ~/work && [ -d shared ] && [ ! -e ~/swapped ] && mv shared ~/swapped && mkdir -m 700 shared && mv ~/swapped/* shared'
exec tar --checkpoint=1 --checkpoint-action=exec="$swap; true" "$@"
`;

/** Lets a provider go on only when it is told to, and says when it has come there. */
const gate = Effect.gen(function* () {
  const [reached, opened] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
  return {
    reached: Deferred.await(reached),
    open: Deferred.succeed(opened, undefined),
    pass: Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(opened)),
  };
});
/**
 * Somebody comes to a machine that is on its way elsewhere. They have to wait until `go` lets it arrive, and answer
 * with what was there when they could begin.
 */
const cameTo = Effect.fnUntraced(function* <E>(of: Parameters<typeof made>[0], box: Environment, go: Effect.Effect<E>) {
  const coming = yield* Effect.forkScoped(using(box, made(of)));
  const during = yield* machine(box.id).pipe(
    waitUntil(`somebody to need machine ${box.id}`, (now) => now?.wanted === "hot"),
  );
  const isEarly = coming.pollUnsafe() !== undefined;
  yield* go;
  return { during, isEarly, found: yield* Fiber.join(coming).pipe(waitFor("who came to begin")) };
});

layer(MachinesHere, { excludeTestServices: true, timeout: "1 minute" })("a machine and its archive", (it) => {
  it.effect("keeps the folders of a machine, and has them back in a new one", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      yield* bringProvider(of);
      const { box } = yield* awake(of, {
        folders: ["~/work", "~/data files"],
        setup: "echo again >> ~/setups; [ -e ~/work/log ] && cp ~/work/log ~/seen-by-setup; true",
      });
      yield* inside(
        of,
        box,
        [
          "cd ~/work; echo text > log; mkdir -p deep/er; printf '#!/bin/sh\\necho ran' > deep/er/tool; chmod +x deep/er/tool",
          "ln -s log link; echo x > '-odd name'; head -c 42000000 /dev/urandom > big; cp log ~/outside",
          "echo two > ~/'data files'/one",
        ].join("\n"),
      );
      const before = yield* inside(of, box, "cd ~/work; cksum big");
      yield* later("16 minutes");
      yield* arrived(box.id, "cold");
      yield* later("4 days");
      const archived = yield* arrived(box.id, "archived");
      expect(archived).toMatchObject({ problem: null, next: { state: "deleted" } });
      expect(archived?.archive?.size).toBeGreaterThan(42_000_000);
      expect(yield* made(of)).toEqual([]);
      // Six parts of 8 MB at most, which are more than are on their way at once, and the small folder.
      expect(yield* storedOf(box)).toHaveLength(7);

      const after = yield* using(
        box,
        inside(
          of,
          box,
          "cd ~/work; cksum big; cat link './-odd name' ~/'data files'/one ~/seen-by-setup; deep/er/tool; ls ~; wc -l < ~/setups",
        ),
      );
      const lines = after.split("\n").map((line) => line.trim());
      expect(lines[0]).toBe(before);
      expect(lines.slice(1, 6)).toEqual(["text", "x", "two", "text", "ran"]);
      expect(lines).not.toContain("outside");
      expect(lines.at(-1)).toBe("1");
    }),
  );

  it.effect("ends what runs in a machine before its folders are packed, and packs them also if that fails", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      const done: Array<string> = [];
      let isStuck = false;
      yield* bringProvider(of, (provider) => ({
        ...provider,
        start: (ref) => Effect.tap(provider.start(ref), () => Effect.sync(() => done.push("start"))),
        endPrograms: () =>
          Effect.suspend(() => {
            done.push("end");
            return isStuck ? new ProviderError({ reason: "Unavailable", detail: "They go on" }) : Effect.void;
          }),
        open: (ref, argv, on) => {
          done.push("open");
          return provider.open(ref, argv, on);
        },
      }));
      for (const fails of [false, true]) {
        isStuck = fails;
        const { box } = yield* awake(of);
        const { update } = yield* Machines;
        yield* update(box.id, { wanted: "cold" });
        yield* arrived(box.id, "cold");
        done.length = 0;
        yield* update(box.id, { wanted: "archived" });
        yield* arrived(box.id, "archived");
        expect(done.slice(0, 3)).toEqual(["start", "end", "open"]);
      }
    }),
  );

  it.effect("gives a store nothing that can be read, and leaves nothing there of a machine that is deleted", () =>
    Effect.gen(function* () {
      const { place, objects } = yield* bucketHere();
      yield* keepIn(place);
      const of = yield* folders();
      yield* bringProvider(of);
      const machines = yield* Machines;
      const { box } = yield* awake(of, { folders: ["~/work", "~/more"] });
      yield* inside(of, box, "yes a-telling-secret | head -c 5000 > ~/work/file; echo more > ~/more/file");
      yield* inside(of, box, "head -c 9000000 /dev/urandom > ~/work/big");
      yield* machines.update(box.id, { wanted: "archived" });
      yield* arrived(box.id, "archived");
      const names = [...objects.keys()];
      // More than a store names at once.
      expect(names.length).toBeGreaterThan(2);
      expect(names.every((name) => name.startsWith("loft/machines/"))).toBe(true);
      const texts = [...objects.values()].map((bytes) => new TextDecoder("latin1").decode(bytes));
      // Neither the text, nor the signs that every gzip begins with.
      expect(texts.filter((text) => text.includes("telling") || text.startsWith("\u001F\u008B"))).toEqual([]);
      yield* machines.remove(box.id);
      yield* arrived(box.id, "deleted");
      expect(objects.size).toBe(0);
    }),
  );

  it.effect("removes with a machine what a server left that was killed in the middle of its first archive", () =>
    Effect.gen(function* () {
      const { place, objects } = yield* bucketHere();
      yield* keepIn(place);
      const of = yield* folders();
      yield* bringProvider(of);
      const { box } = yield* awake(of);
      const blobs = yield* Blobs;
      yield* blobs.at(yield* blobs.fresh).put(`machines/${box.id}/never-done/0-0`, new Uint8Array(8));
      expect(objects.size).toBe(1);
      yield* (yield* Machines).remove(box.id);
      yield* arrived(box.id, "deleted");
      expect(objects.size).toBe(0);
    }),
  );

  it.effect("makes room for an archive by what a server left that was killed in the middle of one", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      const seen: Array<ReadonlyArray<string>> = [];
      const blobs = yield* Blobs;
      const store = blobs.at(yield* blobs.fresh);
      const { promise: known, resolve } = Promise.withResolvers<Environment>();
      let isArchiving = false;
      yield* bringProvider(of, (provider) => ({
        ...provider,
        start: (ref) =>
          Effect.gen(function* () {
            if (isArchiving) {
              const { id } = yield* Effect.promise(() => known);
              seen.push(yield* Effect.orDie(store.list(`machines/${id}/`)));
            }
            yield* provider.start(ref);
          }),
      }));
      const { box } = yield* awake(of);
      resolve(box);
      const archive = Effect.gen(function* () {
        yield* store.put(`machines/${box.id}/never-done/0-0`, new Uint8Array(8));
        isArchiving = true;
        yield* (yield* Machines).update(box.id, { wanted: "archived" });
        yield* arrived(box.id, "archived");
        isArchiving = false;
        return yield* storedOf(box);
      });
      const first = yield* archive;
      yield* using(box, inside(of, box, "echo more > ~/work/more"));
      const second = yield* archive;
      // The one that is known stays until there is another.
      expect(seen).toEqual([[], first]);
      expect(second).not.toEqual(first);
    }),
  );

  it.effect("removes no archive that another server made while this one stood still", () =>
    Effect.gen(function* () {
      const records = yield* MachineRecords;
      let stoodStill: Effect.Effect<unknown> = Effect.void;
      const waits = (method: string, key: string) =>
        Effect.suspend(() => {
          if (method !== "GET" || key !== "") {
            return Effect.void;
          }
          const once = stoodStill;
          stoodStill = Effect.void;
          return once;
        });
      const { place, objects } = yield* bucketHere({ ways: [undefined, undefined, waits] });
      yield* keepIn(place);
      const of = yield* folders();
      const seen: Array<ReadonlyArray<string>> = [];
      yield* bringProvider(of, (provider) => ({
        ...provider,
        start: (ref) =>
          Effect.andThen(
            Effect.sync(() => seen.push([...objects.keys()])),
            provider.start(ref),
          ),
      }));
      const { box } = yield* awake(of);
      yield* (yield* Machines).update(box.id, { wanted: "archived" });
      yield* arrived(box.id, "archived");
      yield* using(box, Effect.void);
      const first = yield* records.get(box.id);
      const another = `loft/machines/${box.id}/another/0-0`;
      stoodStill = Effect.suspend(() => {
        objects.set(another, new Uint8Array(8));
        return records.change(box.id, ({ archive }) => ({ archive: archive && { ...archive, id: "another" } }));
      });
      yield* (yield* Machines).update(box.id, { wanted: "archived" });
      yield* arrived(box.id, "archived");
      expect(first?.archive).not.toBeNull();
      expect(seen.at(-1)).toContain(another);
    }),
  );

  it.effect("does not give up a machine whose archive cannot be read back, and goes on when it can", () =>
    Effect.gen(function* () {
      let isBroken = false;
      const { place, objects } = yield* bucketHere({ ways: [(bytes) => (isBroken ? broken(bytes) : bytes)] });
      yield* keepIn(place);
      isBroken = true;
      const of = yield* folders();
      yield* bringProvider(of);
      const { box } = yield* awake(of);
      yield* inside(of, box, "echo precious > ~/work/file");
      yield* (yield* Machines).update(box.id, { wanted: "archived" });
      expect(yield* arrived(box.id, "archived")).toMatchObject({
        state: "hot",
        problem: expect.stringContaining("can't be read"),
      });
      expect(yield* made(of)).toHaveLength(1);
      // It is tried again and again, and each time would leave as much.
      expect([...objects.keys()]).toEqual([]);
      isBroken = false;
      // Again until it is so: whoever tried before may only just be done, and goes by the real clock.
      yield* Effect.andThen(later("1 hour"), arrived(box.id, "archived")).pipe(
        waitUntil("the machine to be archived after all", (now) => now?.state === "archived"),
      );
      expect(yield* using(box, inside(of, box, "cat ~/work/file"))).toBe("precious");
    }),
  );

  it.effect("gives up a machine only if its tar could read all of it, and says why not", () =>
    Effect.gen(function* () {
      const kept = { state: "hot", problem: expect.stringContaining("tar: ./file: Cannot read"), left: 1, stored: 0 };
      const cases = [
        // BSD's and BusyBox's end with 1 for every error, and GNU's only where a file changed while it was read.
        { version: "bsdtar 3.5.3", exit: 1, comesTo: kept },
        { version: "tar (GNU tar) 1.35", exit: 2, comesTo: kept },
        { version: "tar (GNU tar) 1.35", exit: 1, comesTo: { state: "archived", problem: null, left: 0, stored: 1 } },
      ];
      const states = yield* Effect.forEach(
        cases,
        Effect.fnUntraced(function* ({ version, exit }) {
          const of = yield* folders();
          yield* bringProvider(of, yield* withTar(strangeTar(version, exit)));
          const { box } = yield* awake(of);
          yield* inside(of, box, "echo precious > ~/work/file");
          yield* (yield* Machines).update(box.id, { wanted: "archived" });
          const there = yield* arrived(box.id, "archived");
          return {
            state: there?.state,
            problem: there?.problem,
            left: (yield* made(of)).length,
            stored: (yield* storedOf(box)).length,
          };
        }),
        { concurrency: "unbounded" },
      );
      expect(states).toEqual(cases.map(({ comesTo }) => comesTo));
    }),
  );

  it.effect("gives up no machine where what packs or hands out the archive is killed", () =>
    Effect.gen(function* () {
      const cases = [
        { zstd: NO_ZSTD, gzip: '#!/bin/sh\nhead -c 100000 > /dev/null; kill -9 "$$"\n' },
        // Only at the end, when `tar` has written all of it.
        { zstd: NO_ZSTD, gzip: '#!/bin/sh\n/usr/bin/env PATH=/usr/bin:/bin gzip "$@"; kill -9 "$$"\n' },
        { dd: strangeDd('head -c 100000; kill -9 "$$"') },
      ];
      for (const scripts of cases) {
        const of = yield* folders();
        const { change } = yield* withPrograms(scripts);
        yield* bringProvider(of, change);
        const { box } = yield* awake(of);
        yield* inside(of, box, "head -c 1000000 /dev/urandom > ~/work/file");
        yield* (yield* Machines).update(box.id, { wanted: "archived" });
        expect(yield* arrived(box.id, "archived")).toMatchObject({
          state: "hot",
          problem: expect.stringContaining("Couldn't archive its folders"),
        });
        expect(yield* storedOf(box)).toEqual([]);
      }
    }),
  );

  it.effect("holds a sandbox to what it was asked for", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const sent = `${yield* fs.makeTempDirectoryScoped()}/sent`;
      const allSent = Effect.orDie(fs.exists(sent)).pipe(waitUntil("all to be sent that nobody asked for", Boolean));
      let isSlow = false;
      const { place } = yield* bucketHere({
        ways: [undefined, undefined, (method) => (isSlow && method === "PUT" ? allSent : Effect.void)],
      });
      yield* keepIn(place);
      const of = yield* folders();
      const { change, put } = yield* withPrograms({});
      yield* bringProvider(of, change);
      const machines = yield* Machines;
      const honest = strangeDd('PATH=/usr/bin:/bin; export PATH; dd "$@"');
      for (const [dd, why] of [
        ["cat > /dev/null; echo 0+0 >&2", "nothing came of it"],
        [`head -c 100000000 /dev/zero; touch '${sent}'`, "more than it was asked for"],
      ] as const) {
        yield* put("dd", strangeDd(dd));
        const { box } = yield* awake(of);
        // Nothing is taken meanwhile, and so asked for.
        isSlow = dd.includes(sent);
        yield* machines.update(box.id, { wanted: "archived" });
        expect(yield* arrived(box.id, "archived")).toMatchObject({
          state: "hot",
          problem: expect.stringContaining(why),
        });
        isSlow = false;
        expect(yield* storedOf(box)).toEqual([]);
        yield* machines.remove(box.id);
        yield* arrived(box.id, "deleted");
      }

      yield* put("dd", honest);
      const { box } = yield* awake(of);
      yield* inside(of, box, "echo precious > ~/work/file");
      yield* machines.update(box.id, { wanted: "archived" });
      yield* arrived(box.id, "archived");
      yield* put("dd", strangeDd("echo 8+0 >&2"));
      const refused = yield* Effect.flip(using(box, Effect.void));
      expect(refused).toMatchObject({ detail: expect.stringContaining("more than it was asked for") });
      yield* put("dd", honest);
      expect(yield* using(box, inside(of, box, "cat ~/work/file"))).toBe("precious");
    }),
  );

  it.effect("packs with what an image has, and unpacks that in one that has less or more", () =>
    Effect.gen(function* () {
      const { place, objects } = yield* bucketHere();
      yield* keepIn(place);
      const of = yield* folders();
      const { change, put } = yield* withPrograms({});
      yield* bringProvider(of, change);
      const machines = yield* Machines;
      for (const [before, after] of [
        [ZSTD, ZSTD],
        [ZSTD, NO_ZSTD],
        [NO_ZSTD, ZSTD],
      ] as const) {
        yield* put("zstd", before);
        const { box } = yield* awake(of);
        // Nine times as large as what is stored of it with `zstd`, so it goes back in more parts than it came in.
        const sum = yield* inside(
          of,
          box,
          "cd ~/work; head -c 9000000 /dev/urandom > one; cat one one one > all; rm one; cksum all",
        );
        yield* machines.update(box.id, { wanted: "archived" });
        expect(yield* arrived(box.id, "archived")).toMatchObject({ problem: null });
        yield* put("zstd", after);
        expect(yield* using(box, inside(of, box, "cd ~/work; cksum all"))).toBe(sum);
      }
      expect(objects.size).toBeGreaterThan(0);
    }),
  );

  it.effect.skipIf(process.platform !== "linux")(
    "unpacks folders whose inodes change meanwhile, with their modes",
    () =>
      Effect.gen(function* () {
        const of = yield* folders();
        yield* bringProvider(of, yield* withTar(ANOTHER_INODE));
        const { box } = yield* awake(of);
        yield* inside(
          of,
          box,
          [
            "cd ~/work; mkdir shared; echo precious > shared/file; chmod 664 shared/file; ln -s ../shared/file shared/link",
            "head -c 100000 /dev/urandom > shared/more; chmod 3775 shared",
          ].join("\n"),
        );
        yield* (yield* Machines).update(box.id, { wanted: "archived" });
        yield* arrived(box.id, "archived");
        const after = yield* using(
          box,
          inside(of, box, "cd ~/work; [ -d ~/swapped ] && cat shared/link && stat -c %a shared shared/file"),
        );
        expect(after.split("\n")).toEqual(["precious", "3775", "664"]);
      }),
  );

  it.effect("keeps an archive that does not unpack, and no machine of it, however often somebody comes", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const full = `${yield* fs.makeTempDirectoryScoped()}/full`;
      const of = yield* folders();
      yield* bringProvider(
        of,
        yield* withTar(`#!/bin/sh
PATH=/usr/bin:/bin; export PATH
case "$1" in
  -x*) [ -e '${full}' ] && echo "tar: No space left on device" >&2 && exit 2;;
esac
exec tar "$@"
`),
      );
      const { box } = yield* awake(of);
      yield* inside(of, box, "echo precious > ~/work/file");
      yield* (yield* Machines).update(box.id, { wanted: "archived" });
      yield* arrived(box.id, "archived");
      yield* fs.writeFileString(full, "");
      for (const _ of [1, 2]) {
        const refused = yield* Effect.flip(using(box, Effect.void));
        expect(refused).toMatchObject({ detail: expect.stringContaining("No space left on device") });
        expect(yield* machine(box.id)).toMatchObject({ state: "archived", wanted: "archived" });
        expect(yield* made(of)).toEqual([]);
      }
      yield* fs.remove(full);
      expect(yield* using(box, inside(of, box, "cat ~/work/file"))).toBe("precious");
    }),
  );

  it.effect("archives a machine at once where nothing can sleep", () =>
    Effect.gen(function* () {
      const of = yield* folders({ suspend: false, keepsDisk: false });
      yield* bringProvider(of);
      const { box } = yield* awake(of);
      yield* inside(of, box, "echo here > ~/work/file");
      expect((yield* machine(box.id))?.next).toMatchObject({ state: "archived" });
      yield* later("16 minutes");
      expect(yield* arrived(box.id, "archived")).toMatchObject({ state: "archived", problem: null });
      expect(yield* using(box, inside(of, box, "cat ~/work/file"))).toBe("here");
    }),
  );

  it.effect("wakes a machine for who came while it was going to sleep", () =>
    Effect.gen(function* () {
      const of = yield* folders(KEEPS_DISK);
      const cooling = yield* gate;
      yield* bringProvider(of, (provider) => ({
        ...provider,
        cool: (ref) => Effect.andThen(cooling.pass, provider.cool(ref)),
      }));
      const { box } = yield* awake(of);
      yield* (yield* Machines).update(box.id, { wanted: "cold" });
      yield* cooling.reached;
      const { during, isEarly, found } = yield* cameTo(of, box, cooling.open);
      // People are not told that it is awake either.
      expect(during).toMatchObject({ state: "cold", wanted: "hot", problem: null });
      expect(isEarly).toBe(false);
      expect(found).toMatchObject([{ asleep: false }]);
    }),
  );

  it.effect("has who came to another server wait too, while a machine is going to sleep", () =>
    Effect.gen(function* () {
      const another = yield* anotherHere;
      const of = yield* folders(KEEPS_DISK);
      const cooling = yield* gate;
      yield* bringProvider(of, (provider) => ({
        ...provider,
        cool: (ref) => Effect.andThen(cooling.pass, provider.cool(ref)),
      }));
      yield* Effect.provideContext(bringProvider(of), another);
      const { box } = yield* awake(of);
      yield* (yield* Machines).update(box.id, { wanted: "cold" });
      yield* cooling.reached;
      const { isEarly, found } = yield* Effect.provideContext(cameTo(of, box, cooling.open), another);
      expect(isEarly).toBe(false);
      expect(found).toMatchObject([{ asleep: false }]);
      expect(yield* machine(box.id)).toMatchObject({ state: "hot", wanted: "hot", problem: null });
    }),
  );

  it.effect("loses nothing of who came while a machine was given up for its archive", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      const ending = yield* gate;
      yield* bringProvider(of, (provider) => ({
        ...provider,
        destroy: (ref) => Effect.andThen(ending.pass, provider.destroy(ref)),
      }));
      const { box } = yield* awake(of);
      yield* inside(of, box, "echo before > ~/work/before");
      yield* (yield* Machines).update(box.id, { wanted: "archived" });
      yield* ending.reached;
      const { isEarly, found } = yield* cameTo(of, box, ending.open);
      expect(isEarly).toBe(false);
      expect(found).toMatchObject([{ asleep: false }]);
      expect(yield* using(box, inside(of, box, "echo during > ~/work/during; cat ~/work/before ~/work/during"))).toBe(
        "before\nduring",
      );
    }),
  );

  it.effect("keeps a machine for who came while its archive was made", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      const packing = yield* gate;
      yield* bringProvider(of, (provider) => ({
        ...provider,
        // It is started before it is packed, whether it sleeps or not.
        start: (ref) => Effect.andThen(packing.pass, provider.start(ref)),
      }));
      const { box } = yield* awake(of);
      const before = yield* made(of);
      yield* (yield* Machines).update(box.id, { wanted: "archived" });
      yield* packing.reached;
      expect(yield* cameTo(of, box, packing.open)).toMatchObject({ isEarly: false, found: before });
    }),
  );

  it.effect("puts a machine back to sleep that was to be archived, and then only to sleep", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      const packing = yield* gate;
      yield* bringProvider(of, (provider) => ({
        ...provider,
        // It is started before it is packed, whether it sleeps or not.
        start: (ref) => Effect.andThen(packing.pass, provider.start(ref)),
      }));
      const { box } = yield* awake(of);
      const machines = yield* Machines;
      yield* machines.update(box.id, { wanted: "cold" });
      yield* arrived(box.id, "cold");
      yield* machines.update(box.id, { wanted: "archived" });
      yield* packing.reached;
      yield* machines.update(box.id, { wanted: "cold" });
      // It runs, and costs what one costs that runs.
      expect(yield* machine(box.id)).toMatchObject({ state: "hot", wanted: "cold" });
      yield* packing.open;
      yield* arrived(box.id, "cold");
      expect(yield* made(of)).toMatchObject([{ asleep: true }]);
    }),
  );

  it.effect(
    "wakes a machine for who came though it could not be put to sleep, and leaves none awake that does not start",
    () =>
      Effect.gen(function* () {
        const of = yield* folders();
        const [first, second] = [yield* gate, yield* gate];
        const failure = new ProviderError({ reason: "Unavailable", detail: "It is too busy" });
        let cooled = 0;
        let isBusy = false;
        yield* bringProvider(of, (provider) => ({
          ...provider,
          cool: (ref) =>
            Effect.suspend(() => {
              cooled += 1;
              return cooled === 1
                ? Effect.andThen(first.pass, failure)
                : cooled === 2
                  ? Effect.andThen(second.pass, failure)
                  : provider.cool(ref);
            }),
          start: (ref) => Effect.suspend(() => (isBusy ? failure : provider.start(ref))),
        }));
        const { box } = yield* awake(of);
        const machines = yield* Machines;
        yield* machines.update(box.id, { wanted: "cold" });
        yield* first.reached;
        expect(yield* cameTo(of, box, first.open)).toMatchObject({ isEarly: false, found: [{ asleep: false }] });

        yield* machines.update(box.id, { wanted: "cold" });
        yield* second.reached;
        isBusy = true;
        const refused = yield* Effect.flip(cameTo(of, box, second.open));
        expect(refused).toMatchObject({ detail: expect.stringContaining("It is too busy") });
        // Looked at more than once, as in life: the first look may come before the step that failed is quite over.
        const resting = yield* Effect.andThen(later("1 minute"), machine(box.id)).pipe(
          waitUntil("the machine to sleep, with no problem", (now) => now?.state === "cold" && now.problem === null),
        );
        expect(resting).toMatchObject({ wanted: "cold" });
        expect(yield* made(of)).toMatchObject([{ asleep: true }]);
      }),
  );

  it.effect("has what a bucket answered for the log", () =>
    Effect.gen(function* () {
      const { place } = yield* bucketHere({ ways: [undefined, () => true] });
      const id = yield* Effect.orDie((yield* StorageStore).add({ name: "refuses", place }));
      const problem = yield* Effect.flip((yield* Blobs).at(id).put("some/1", new Uint8Array(1)));
      expect(Cause.pretty(Cause.fail(problem))).toMatch(/BlobProblem.*AccessDenied/s);
    }),
  );
});

layer(MachinesPlace, { excludeTestServices: true, timeout: "1 minute" })("a server that stops on the way", (it) => {
  it.effect("goes on with a machine that was going to sleep, for who came and for nobody", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      const boxes = yield* Effect.gen(function* () {
        let left = 2;
        const bothCooling = yield* Deferred.make<void>();
        yield* bringProvider(of, (provider) => ({
          ...provider,
          // It sleeps, and the server never hears of it.
          cool: (ref) =>
            Effect.gen(function* () {
              yield* provider.cool(ref);
              left -= 1;
              if (left === 0) {
                yield* Deferred.succeed(bothCooling, undefined);
              }
              return yield* Effect.never;
            }),
        }));
        const machines = yield* Machines;
        const [one, other] = [(yield* awake(of)).box, (yield* awake(of)).box];
        yield* machines.update(one.id, { wanted: "cold" });
        yield* machines.update(other.id, { wanted: "cold" });
        yield* Deferred.await(bothCooling);
        yield* machines.update(one.id, { wanted: "hot" });
        return { one, other };
      }).pipe(inServerHere);

      yield* Effect.gen(function* () {
        yield* bringProvider(of);
        yield* later(0);
        expect(yield* arrived(boxes.one.id, "hot")).toMatchObject({ state: "hot", wanted: "hot", problem: null });
        expect(yield* arrived(boxes.other.id, "cold")).toMatchObject({ state: "cold", wanted: "cold", problem: null });
      }).pipe(inServerHere);
      const there = yield* made(of);
      expect(there.find(({ label }) => label === boxes.one.id)).toMatchObject({ asleep: false });
      expect(there.find(({ label }) => label === boxes.other.id)).toMatchObject({ asleep: true });
    }),
  );

  it.effect("never makes an archive of what is left of a machine that was half destroyed", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const of = yield* folders();
      const box = yield* Effect.gen(function* () {
        const isHalfGone = yield* Deferred.make<void>();
        yield* bringProvider(of, (provider) => ({
          ...provider,
          destroy: (ref) =>
            fs
              .remove(`${of.root}/${ref}/home/work`, { recursive: true })
              .pipe(
                Effect.orDie,
                Effect.andThen(Deferred.succeed(isHalfGone, undefined)),
                Effect.andThen(Effect.never),
              ),
        }));
        const { box: created } = yield* awake(of);
        yield* inside(of, created, "echo precious > ~/work/file");
        yield* (yield* Machines).update(created.id, { wanted: "archived" });
        yield* Deferred.await(isHalfGone);
        return created;
      }).pipe(inServerHere);

      yield* Effect.gen(function* () {
        yield* bringProvider(of);
        yield* later(0);
        expect(yield* arrived(box.id, "archived")).toMatchObject({ state: "archived", problem: null });
        expect(yield* made(of)).toEqual([]);
        expect(yield* using(box, inside(of, box, "cat ~/work/file"))).toBe("precious");
      }).pipe(inServerHere);
    }),
  );
});
