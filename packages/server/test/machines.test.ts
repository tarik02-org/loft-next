import { waitFor, waitUntil } from "@loft/domain/testing/waiting";
import { EnvironmentId } from "@loft/domain/Environment";
import type { Environment } from "@loft/domain/Environment";
import { CallId } from "@loft/domain/CallId";
import { ThreadId } from "@loft/domain/Thread";
import { PluginId } from "@loft/domain/Plugin";
import { NO_ZONE, onlyIn } from "@loft/domain/Zones";
import { ProviderError } from "@loft/plugin/server/EnvironmentProvider";
import { expect, layer } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Scope from "effect/Scope";

import { changeIn } from "../src/blobs/StorageStoreTest.ts";
import { EnvironmentProviders } from "../src/environments/EnvironmentProviders.ts";
import { MachineRecords } from "../src/environments/MachineRecords.ts";
import { TurnedOff } from "../src/equipment/TurnedOff.ts";
import { makeFolderMachines } from "../src/machines/folderMachines.ts";
import { makeMachineComparing } from "../src/machines/machineComparing.ts";
import { makeMachineSteps } from "../src/machines/machineSteps.ts";
import { makeMachineWork } from "../src/machines/machineWork.ts";
import { makeMachineHolds } from "../src/machines/machineHolds.ts";
import { makeMachineKeeper } from "../src/machines/machineKeeper.ts";
import { AskedBy } from "../src/machines/AskedBy.ts";
import { makeMachineLimits } from "../src/machines/machineLimits.ts";
import { Stopping } from "../src/site/Stopping.ts";
import { Machines } from "../src/machines/Machines.ts";
import { clockWith } from "@loft/domain/testing/clockWith";
import {
  arrived,
  awake,
  bringProvider,
  endMachines,
  folders,
  inside,
  later,
  machine,
  made,
  MISSING_IMAGE,
  template,
  using,
  zoneHere,
} from "./support/kits/machinery.ts";
import type { Folders } from "./support/kits/machinery.ts";
import { inServerHere, MachinesHere, MachinesPlace, rowsHere } from "./support/kits/machinesHere.ts";
import { saveZone } from "./support/saidSettings.ts";
import { projectIn } from "./support/threads.ts";

endMachines();

// What agents and people do in a machine is in `agentsInMachines.test.ts`.

const folderOf = Effect.fnUntraced(function* (of: Folders, { id }: Pick<Environment, "id">) {
  return (yield* made(of)).find(({ label }) => label === id)?.folder ?? "";
});

layer(MachinesHere, { excludeTestServices: true, timeout: "1 minute" })("machines", (it) => {
  it.effect("says which machines there are while another one is only half made", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      const machines = yield* makeFolderMachines(of);
      const label = EnvironmentId.make("whole");
      const ref = yield* machines.create({
        label,
        image: "debian",
        cpus: 1,
        memoryMb: 512,
        diskGb: 32,
        abandonedAfter: Duration.hours(1),
      });
      yield* (yield* FileSystem.FileSystem).makeDirectory(`${of.root}/half/t`, { recursive: true });
      expect(yield* machines.list).toEqual([{ ref, label, state: "hot" }]);
    }),
  );

  it.effect("lets no more be awake than the settings say, whether one is made or woken", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      yield* bringProvider(of);
      const machines = yield* Machines;
      const { projectId, box, templateId, zoneId } = yield* awake(of);
      // Those of other tests are asleep by then.
      yield* later("5 hours");
      yield* machines.update(box.id, { wanted: "hot" });
      yield* arrived(box.id, "hot");
      yield* saveZone(zoneId, { name: "limited", settings: { machines: { atOnce: 1 } } });
      const tooMany = { detail: expect.stringContaining("the limit is 1") };
      expect(yield* Effect.flip(machines.create({ templateId, projectId }))).toMatchObject({
        _tag: "Rejected",
        ...tooMany,
      });
      // The zone counts for one without a project too.
      expect(yield* Effect.flip(machines.create({ templateId, projectId: null }))).toMatchObject(tooMany);
      yield* machines.update(box.id, { wanted: "cold" });
      yield* arrived(box.id, "cold");
      const second = yield* machines.create({ templateId, projectId });
      yield* arrived(second.id, "hot");
      expect(yield* Effect.flip(using(box, Effect.void))).toMatchObject(tooMany);
    }),
  );

  it.effect("is woken once for all who come for what runs in it, as soon as there is a place", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      let starts = 0;
      yield* bringProvider(of, (provider) => ({
        ...provider,
        together: { sandboxes: 1 },
        start: (ref) =>
          Effect.suspend(() => {
            starts += 1;
            return provider.start(ref);
          }),
      }));
      const machines = yield* Machines;
      const { box, projectId, templateId } = yield* awake(of);
      yield* machines.update(box.id, { wanted: "cold" });
      yield* arrived(box.id, "cold");
      const other = yield* machines.create({ templateId, projectId });
      yield* arrived(other.id, "hot");
      expect(yield* machines.wake(box)).toEqual({ _tag: "Full" });
      expect(yield* machine(box.id)).toMatchObject({ state: "cold", wanted: "cold", problem: null });

      yield* machines.update(other.id, { wanted: "cold" });
      yield* arrived(other.id, "cold");
      const all = yield* Effect.all([machines.wake(box), machines.wake(box), machines.wake(box)], {
        concurrency: "unbounded",
      });
      expect([all.map(({ _tag }) => _tag), starts]).toEqual([["Awake", "Awake", "Awake"], 1]);
      // It is held for nobody.
      yield* later("16 minutes");
      expect(yield* arrived(box.id, "cold")).toMatchObject({ state: "cold" });
    }),
  );

  it.effect("says to who comes for what runs in it why it did not wake, and tries again when asked again", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      let isDown = true;
      yield* bringProvider(of, (provider) => ({
        ...provider,
        start: (ref) =>
          isDown
            ? Effect.fail(new ProviderError({ reason: "Refused", detail: "There is too little room" }))
            : provider.start(ref),
      }));
      const machines = yield* Machines;
      const { box } = yield* awake(of);
      yield* machines.update(box.id, { wanted: "cold" });
      yield* arrived(box.id, "cold");
      expect(yield* Effect.flip(machines.wake(box))).toMatchObject({ detail: "There is too little room" });
      isDown = false;
      expect(yield* machines.wake(box)).toEqual({ _tag: "Awake" });
    }),
  );

  it.effect("is not restored from its archive for who comes for what ran in it", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      yield* bringProvider(of);
      const machines = yield* Machines;
      const { box } = yield* awake(of);
      yield* machines.update(box.id, { wanted: "archived" });
      yield* arrived(box.id, "archived");
      expect(yield* machines.wake(box)).toEqual({ _tag: "Archived" });
      expect(yield* machine(box.id)).toMatchObject({ state: "archived", wanted: "archived" });
    }),
  );

  it.effect("counts each server and project alone, so that one which is full keeps nobody from the others", () =>
    Effect.gen(function* () {
      const [of, other] = [yield* folders(), yield* folders()];
      yield* bringProvider(of, (provider) => ({ ...provider, together: { memoryMb: 1024 } }));
      yield* bringProvider(other);
      const machines = yield* Machines;
      const { projectId, templateId, zoneId } = yield* awake(of);
      const { id: larger } = yield* template(of, [zoneId], { memoryMb: 1024 });
      const { id: elsewhere } = yield* template(other, [zoneId]);
      expect(yield* Effect.flip(machines.create({ templateId: larger, projectId }))).toMatchObject({
        detail: expect.stringContaining("would have 1.5 GB of memory together, and the limit is 1 GB"),
      });
      yield* machines.create({ templateId, projectId });
      expect(yield* Effect.flip(machines.create({ templateId, projectId }))).toMatchObject({
        reason: { _tag: "AtLimit" },
      });

      const { id: small } = yield* projectIn(zoneId, { settings: { machines: { atOnce: 1 } } });
      yield* machines.create({ templateId: elsewhere, projectId: small });
      expect(yield* Effect.flip(machines.create({ templateId: elsewhere, projectId: small }))).toMatchObject({
        detail: expect.stringMatching(/^One sandbox is awake in project .*, and the limit is 1/),
      });
      yield* machines.create({ templateId: elsewhere, projectId });
    }),
  );

  it.effect("lets a person go past a limit who says so, but no agent, and nobody past one that is firm", () =>
    Effect.gen(function* () {
      const [of, firm] = [yield* folders(), yield* folders()];
      yield* bringProvider(of, (provider) => ({ ...provider, together: { sandboxes: 1, usualMemoryMb: 512 } }));
      yield* bringProvider(firm, (provider) => ({ ...provider, together: { sandboxes: 1, memoryMb: 512 } }));
      const machines = yield* Machines;
      const { box, projectId, templateId, zoneId } = yield* awake(of);
      const past = { templateId, projectId, anyway: true } as const;
      const byAgent = Effect.provideService(AskedBy, { threadId: ThreadId.make("t"), callId: CallId.make("c") });
      expect(yield* Effect.flip(machines.create({ templateId, projectId }))).toMatchObject({
        reason: { _tag: "AtLimit", costs: expect.any(String) },
      });
      const refused = yield* Effect.flip(byAgent(machines.create(past)));
      expect(refused).toMatchObject({ reason: { _tag: "AtLimit" } });
      expect(refused.reason).not.toHaveProperty("costs");

      const second = yield* machines.create(past);
      yield* arrived(second.id, "hot");
      yield* machines.update(box.id, { wanted: "cold" });
      yield* arrived(box.id, "cold");
      expect(yield* Effect.flip(machines.update(box.id, { wanted: "hot" }))).toMatchObject({
        reason: { _tag: "AtLimit" },
      });
      yield* machines.update(box.id, { wanted: "hot", anyway: true });
      expect(yield* arrived(box.id, "hot")).toMatchObject({ state: "hot" });

      const { id: ofFirm } = yield* template(firm, [zoneId]);
      yield* machines.create({ templateId: ofFirm, projectId });
      const held = yield* Effect.flip(machines.create({ templateId: ofFirm, projectId, anyway: true }));
      expect(held).toMatchObject({ reason: { _tag: "AtLimit" } });
      expect(held.reason).not.toHaveProperty("costs");
    }),
  );

  it.effect("counts none whose provider is away, as nobody could put it to sleep", () =>
    Effect.gen(function* () {
      const [of, other] = [yield* folders(), yield* folders()];
      const scope = yield* bringProvider(of);
      yield* bringProvider(other);
      const machines = yield* Machines;
      const { projectId, zoneId } = yield* awake(of);
      yield* later("5 hours");
      yield* machines.create({ templateId: (yield* template(of, [zoneId])).id, projectId });
      yield* saveZone(zoneId, { name: `one ${zoneId}`, settings: { machines: { atOnce: 1 } } });
      const { id: templateId } = yield* template(other, [zoneId]);
      expect(yield* Effect.flip(machines.create({ templateId, projectId }))).toMatchObject({
        reason: { _tag: "AtLimit" },
      });
      yield* Scope.close(scope, Exit.void);
      yield* arrived((yield* machines.create({ templateId, projectId })).id, "hot");
    }),
  );

  it.effect("counts one that did not start as one more, once it is tried again", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      yield* bringProvider(of);
      const machines = yield* Machines;
      const { projectId, templateId, zoneId } = yield* awake(of);
      yield* later("5 hours");
      yield* saveZone(zoneId, { name: `one ${zoneId}`, settings: { machines: { atOnce: 1 } } });
      const { id: broken } = yield* template(of, [zoneId], { image: MISSING_IMAGE });
      const failed = yield* machines.create({ templateId: broken, projectId });
      expect(yield* arrived(failed.id, "hot")).toMatchObject({ problem: expect.any(String) });
      yield* arrived((yield* machines.create({ templateId, projectId })).id, "hot");
      expect(yield* Effect.flip(machines.update(failed.id, { wanted: "hot" }))).toMatchObject({
        detail: expect.stringContaining("the limit is 1"),
      });
    }),
  );

  it.effect("changes nothing of one if it refuses a part of what is asked", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      yield* bringProvider(of);
      const machines = yield* Machines;
      const { box } = yield* awake(of);
      yield* machines.update(box.id, { wanted: "archived" });
      yield* arrived(box.id, "archived");
      const refused = yield* Effect.flip(machines.update(box.id, { kept: true, wanted: "cold" }));
      expect(refused).toMatchObject({ _tag: "Rejected", reason: { _tag: "Invalid" } });
      expect(yield* machine(box.id)).toMatchObject({ kept: false, state: "archived" });
    }),
  );

  it.effect("does not delete one that somebody keeps just as its time is over", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      yield* bringProvider(of);
      const { box } = yield* awake(of);
      yield* (yield* Machines).update(box.id, { wanted: "archived" });
      yield* arrived(box.id, "archived");
      const records = yield* MachineRecords;
      const looking = Effect.gen(function* () {
        const limits = yield* makeMachineLimits();
        return yield* (yield* makeMachineKeeper(yield* makeMachineHolds(), limits)).look;
      }).pipe(
        Effect.provideService(MachineRecords, {
          ...records,
          // Each time right after it was read as one that nobody keeps.
          alive: Effect.andThen(
            records.change(box.id, () => ({ kept: false })),
            Effect.tap(records.alive, () => records.change(box.id, () => ({ kept: true }))),
          ),
        }),
      );
      const clock = yield* Clock.Clock;
      const now = () => clock.currentTimeMillisUnsafe() + Duration.toMillis("60 days");
      yield* Effect.provideService(looking, Clock.Clock, clockWith(clock, { now }));
      expect(yield* records.get(box.id)).toMatchObject({ kept: true, state: "archived", wanted: "archived" });
    }).pipe(Effect.scoped),
  );

  it.effect("deletes what is left of a deleted one after an hour, and never what it did not make", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      const fs = yield* FileSystem.FileSystem;
      yield* bringProvider(of);
      const { box } = yield* awake(of);
      yield* (yield* Machines).remove(box.id);
      yield* arrived(box.id, "deleted");
      for (const [name, label] of [
        ["left", box.id],
        ["of-another", "00000000-0000-4000-8000-000000000000"],
      ]) {
        yield* fs.makeDirectory(`${of.root}/${name}/t`, { recursive: true });
        yield* fs.writeFileString(`${of.root}/${name}/label`, `${label}`);
      }
      yield* later(0);
      yield* later("50 minutes");
      expect(yield* made(of)).toHaveLength(2);
      yield* later("61 minutes");
      expect((yield* made(of)).map(({ folder }) => folder.split("/").at(-1))).toEqual(["of-another"]);
    }),
  );

  it.effect("says why one cannot be made, to who needs it too, and makes it when asked again", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      const machines = yield* Machines;
      let isDown = true;
      yield* bringProvider(of, (provider) => ({
        ...provider,
        create: (input) =>
          isDown
            ? Effect.fail(new ProviderError({ reason: "Refused", detail: "There is no such image" }))
            : provider.create(input),
      }));
      const { id: zoneId } = yield* zoneHere;
      const { id: templateId } = yield* template(of, [zoneId]);
      const box = yield* machines.create({ templateId, projectId: (yield* projectIn(zoneId)).id });
      expect(yield* arrived(box.id, "hot")).toMatchObject({ state: "requested", problem: "There is no such image" });
      expect(yield* Effect.flip(using(box, Effect.void))).toMatchObject({
        detail: expect.stringContaining("There is no such image"),
      });
      isDown = false;
      yield* machines.update(box.id, { wanted: "hot" });
      expect(yield* arrived(box.id, "hot")).toMatchObject({ state: "hot", problem: null });
    }),
  );

  it.effect("says that one is lost when its provider has it no more, and never makes an empty one in its place", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      yield* bringProvider(of);
      const { box } = yield* awake(of);
      yield* (yield* FileSystem.FileSystem).remove(yield* folderOf(of, box), { recursive: true });
      yield* later(0);
      expect(yield* machine(box.id)).toMatchObject({
        state: "lost",
        problem: expect.stringContaining("no longer has this sandbox"),
      });
      expect(yield* Effect.flip(using(box, Effect.void))).toMatchObject({ _tag: "EnvironmentUnavailable" });
      expect(yield* made(of)).toEqual([]);
    }),
  );

  it.effect("waits for a provider that is away, and loses nothing by it", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      const scope = yield* bringProvider(of);
      const { box } = yield* awake(of);
      yield* inside(of, box, "echo here > ~/file");
      yield* Scope.close(scope, Exit.void);
      yield* later("16 minutes");
      expect(yield* machine(box.id)).toMatchObject({ state: "hot" });
      expect(yield* Effect.flip(using(box, Effect.void))).toMatchObject({
        detail: expect.stringContaining("isn't available now"),
      });
      yield* bringProvider(of);
      expect(yield* using(box, inside(of, box, "cat ~/file"))).toBe("here");
    }),
  );

  it.effect("makes and wakes nothing at a provider that is turned off, and has all as it was once it is on again", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      yield* bringProvider(of);
      const { box, projectId, templateId } = yield* awake(of);
      yield* inside(of, box, "echo here > ~/file");
      const machines = yield* Machines;
      const { set } = yield* TurnedOff;
      const row = { page: PluginId.make(of.id), row: of.id };
      const shown = Effect.map(machines.providers, (all) => all.find(({ id }) => id === of.id));
      yield* set(row, true);
      expect(yield* shown.pipe(waitUntil("it to be off", (one) => one?.isOff === true))).toMatchObject({ made: 1 });

      const isOff = { detail: expect.stringContaining("is turned off in Settings.") };
      expect(yield* Effect.flip(machines.create({ templateId, projectId }))).toMatchObject(isOff);
      expect(yield* Effect.flip(machines.update(box.id, { wanted: "cold" }))).toMatchObject(isOff);
      expect(yield* Effect.flip(using(box, Effect.void))).toMatchObject(isOff);
      expect(yield* Effect.flip(machines.mayBeReached(box))).toMatchObject(isOff);
      // Nor does Loft itself, for which its time stands still.
      yield* later("16 minutes");
      expect(yield* machine(box.id)).toMatchObject({ state: "hot", wanted: "hot", isAway: true, isOff: true });
      expect(yield* made(of)).toMatchObject([{ label: box.id, asleep: false }]);

      yield* set(row, false);
      yield* shown.pipe(waitUntil("it to be on", (one) => one?.isOff === undefined));
      expect(yield* using(box, inside(of, box, "cat ~/file"))).toBe("here");
      expect(yield* machine(box.id)).toMatchObject({ state: "hot", isAway: false });
    }),
  );

  it.effect("does not count the time that a provider is away, so nothing is deleted as soon as it is back", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      const scope = yield* bringProvider(of);
      const { box } = yield* awake(of);
      yield* (yield* Machines).update(box.id, { wanted: "archived" });
      const before = yield* arrived(box.id, "archived");
      expect(before).toMatchObject({ state: "archived", next: { state: "deleted" } });
      yield* Scope.close(scope, Exit.void);
      yield* later(0);
      // As if all of that had been forty days ago.
      const { machines } = yield* rowsHere;
      const { since = 0, awaySince = null } = machines.get(box.id) ?? {};
      const ago = Duration.toMillis("40 days");
      changeIn(machines, box.id, () => true, { since: since - ago, awaySince: (awaySince ?? 0) - ago });
      yield* bringProvider(of);
      // It is seen at once that it is back, and only then a day goes by.
      yield* later(0);
      yield* later("1 day");
      const after = yield* machine(box.id);
      expect(after).toMatchObject({ state: "archived", wanted: "archived", isAway: false });
      // Within the moments that the test itself took.
      expect(Math.abs((after?.next?.at ?? 0) - (before?.next?.at ?? 0))).toBeLessThan(20_000);
    }),
  );

  it.effect("compares a replacement even if an old snapshot was still being read when it arrived", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      const providers = yield* EnvironmentProviders;
      const steps = yield* makeMachineSteps(yield* makeMachineLimits());
      const comparing = yield* makeMachineComparing(steps, yield* makeMachineWork(steps), Effect.void);
      const old = yield* makeFolderMachines(of);
      const current = { ...old, list: Effect.fail(new ProviderError({ reason: "Unavailable", detail: "Offline" })) };
      yield* providers.register(current);

      // The first pass has the provider from before the reconnect and no awake machines.
      yield* comparing.compareAll({ all: [old], alive: Effect.succeed([]) });
      yield* comparing.compareAll({ all: [current], alive: Effect.succeed([]) });
      expect(comparing.standingOf(of.id).problem).toBe("Offline");
    }),
  );

  it.effect("tells who waits for one to wake when its provider goes away, and wakes it once that is back", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      const scope = yield* bringProvider(of);
      const { box } = yield* awake(of);
      yield* (yield* Machines).update(box.id, { wanted: "cold" });
      yield* arrived(box.id, "cold");
      yield* Scope.close(scope, Exit.void);
      const comparing = yield* Deferred.make<void>();
      const isWaking = yield* Deferred.make<void>();
      const slow = yield* bringProvider(of, (provider) => ({
        ...provider,
        list: Effect.andThen(Deferred.succeed(comparing, undefined), Effect.never),
        start: () => Effect.andThen(Deferred.succeed(isWaking, undefined), Effect.never),
      }));
      yield* Deferred.await(comparing);
      const waiting = yield* Effect.forkScoped(Effect.flip(using(box, Effect.void)));
      yield* Deferred.await(isWaking).pipe(waitFor("a wake while the comparison is blocked"));
      yield* Scope.close(slow, Exit.void);
      expect(yield* Fiber.join(waiting).pipe(waitFor("who waits to be told"))).toMatchObject({
        reason: { _tag: "Unreachable" },
        detail: expect.stringContaining("isn't available now"),
      });
      expect(yield* machine(box.id)).toMatchObject({ state: "cold", wanted: "hot", isAway: true, problem: null });
      yield* bringProvider(of);
      expect(yield* arrived(box.id, "hot")).toMatchObject({ state: "hot", isAway: false, problem: null });
    }),
  );

  it.effect("has files copied that agents show there, unless its template or its provider says otherwise", () =>
    Effect.gen(function* () {
      const [usual, lasting] = [yield* folders(), yield* folders()];
      yield* bringProvider(usual);
      yield* bringProvider(lasting, (provider) => ({ ...provider, copies: "bySize" }));
      const { copies } = yield* Machines;
      const rules = yield* Effect.forEach(
        [awake(usual), awake(usual, { copies: "never" }), awake(lasting), awake(lasting, { copies: "always" })],
        Effect.flatMap(({ box }) => copies(box)),
      );
      expect(rules).toEqual(["always", "never", "bySize", "always"]);
      const own: Environment = {
        id: EnvironmentId.make("own"),
        name: "own",
        target: { _tag: "Local" },
        zones: NO_ZONE,
      };
      expect([yield* copies(own), yield* copies({ ...own, copies: "never" })]).toEqual(["bySize", "never"]);
    }),
  );

  it.effect("ties one to the zone it was made in, though its template is for others too", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      yield* bringProvider(of);
      const [one, other] = [yield* zoneHere, yield* zoneHere];
      const machines = yield* Machines;
      const make = Effect.fnUntraced(function* (zones: ReadonlyArray<typeof one.id>) {
        const { id: templateId } = yield* template(of, zones);
        return yield* machines.create({ templateId, projectId });
      });
      const { id: projectId } = yield* projectIn(one.id);
      yield* make([one.id]);
      expect((yield* make([one.id, other.id])).zones).toEqual(onlyIn(one.id));
      expect(yield* Effect.flip(make([other.id]))).toMatchObject({ _tag: "Rejected", reason: { _tag: "OutsideZone" } });
    }),
  );
});

layer(MachinesPlace, { excludeTestServices: true, timeout: "1 minute" })("a server that stops", (it) => {
  it.effect("does not remember shutdown or a pending reconnect as an outage", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      const box = yield* Effect.gen(function* () {
        const scope = yield* bringProvider(of);
        const { box: created } = yield* awake(of);
        yield* (yield* Stopping).begin;
        yield* Scope.close(scope, Exit.void);
        yield* (yield* Machines).look;
        return created;
      }).pipe(inServerHere);

      const reconnect = bringProvider(of, (one) => ({ ...one, away: "not here", connecting: true }));
      yield* Effect.gen(function* () {
        yield* reconnect;
        yield* (yield* Machines).look;
        expect((yield* (yield* MachineRecords).get(box.id))?.awaySince).toBeNull();
        const use = yield* Effect.forkChild(using(box, Effect.void), { startImmediately: true });
        const scope = yield* bringProvider(of);
        yield* Fiber.join(use);
        yield* Scope.close(scope, Exit.void);
        yield* (yield* Machines).look;
      }).pipe(inServerHere);

      yield* Effect.gen(function* () {
        yield* reconnect;
        expect((yield* (yield* EnvironmentProviders).all).find(({ id }) => id === of.id)?.connecting).toBe(false);
      }).pipe(inServerHere);
    }),
  );

  it.effect("finds a machine again that was made just before", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      const box = yield* Effect.gen(function* () {
        const isMade = yield* Deferred.make<void>();
        yield* bringProvider(of, (provider) => ({
          ...provider,
          // It is there, and the server never hears of it.
          create: (input) =>
            Effect.andThen(provider.create(input), Effect.andThen(Deferred.succeed(isMade, undefined), Effect.never)),
        }));
        const { id: zoneId } = yield* zoneHere;
        const { id: templateId } = yield* template(of, [zoneId]);
        const { id: projectId } = yield* projectIn(zoneId);
        const created = yield* (yield* Machines).create({ templateId, projectId });
        yield* Deferred.await(isMade);
        return created;
      }).pipe(inServerHere);

      yield* Effect.gen(function* () {
        // The provider comes later than the first look, as one does whose server has to be reached first.
        yield* later(0);
        yield* bringProvider(of);
        expect(yield* arrived(box.id, "hot")).toMatchObject({ state: "hot", problem: null });
        expect(yield* made(of)).toMatchObject([{ label: box.id, asleep: false }]);
      }).pipe(inServerHere);
    }),
  );
});
