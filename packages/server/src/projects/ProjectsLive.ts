import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import { rejectable } from "@loft/database/statements";
import type * as Environment from "@loft/domain/Environment";
import { ENV, kindOf, nameOf, refOf } from "@loft/domain/Equipment";
import type { EquipmentWord } from "@loft/domain/Equipment";
import { NotFound, Rejected } from "@loft/domain/error";
import * as Project from "@loft/domain/Project";
import { insideOf, whyNotInside } from "@loft/domain/projectTree";
import * as Settings from "@loft/domain/Settings";
import type * as Thread from "@loft/domain/Thread";
import type { Zones } from "@loft/domain/Zones";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as SqlClient from "effect/sql/SqlClient";
import * as Schema from "effect/Schema";

import { AgentStoreLive } from "../agents/AgentStoreLive.ts";
import { Catalog } from "../catalog/Catalog.ts";
import { changeSettings } from "../catalog/changeSettings.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import { ThreadStoreLive } from "../history/ThreadStoreLive.ts";
import { PluginRegistry } from "../registry/PluginRegistry.ts";
import { Projects } from "./Projects.ts";
import type { BeginningWithZones, Brought, Settlement } from "./Projects.ts";
import { ProjectStore } from "./ProjectStore.ts";
import { makeEquipped } from "./equipped.ts";
import { ProjectStoreLive } from "./ProjectStoreLive.ts";
import { makeZoneRules } from "./zoneRules.ts";

/** Undoes what was only tried, as the transaction ends with it. */
class Tried extends Schema.TaggedError<Tried>()("Tried", {}) {}

export const makeProjects = Effect.fn("makeProjects")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* ProjectStore;
  const catalog = yield* Catalog;
  const threads = yield* ThreadStore;
  const spendings = (yield* PluginRegistry).spendings;
  const atomically = yield* makeAtomically();
  const { cross, mustFit, zoneFor } = yield* makeZoneRules();
  /** What changes the tree or a zone, one after another. */
  const alone = Effect.fnUntraced(function* <A, E, R>(effect: Effect.Effect<A, E, R>) {
    return yield* Effect.andThen(store.lockTree, effect).pipe(atomically, orDieAway);
  });

  const transaction = <A, E, R>(effect: Effect.Effect<A, E, R>) => orDieAway(atomically(effect));

  const get = Effect.fn("Projects.get")(function* (id: Project.ProjectId) {
    return (yield* ask(store.get(id))) ?? (yield* new NotFound({ entity: "Project", id }));
  });

  const say = (id: Project.ProjectId, word: EquipmentWord, zones: Zones | null = null) =>
    ask(store.say(id, word, zones));

  /** Refuses an environment that Loft made for another project. */
  const mustBeOwn = Effect.fnUntraced(function* (
    id: Project.ProjectId,
    environmentIds: ReadonlyArray<Environment.EnvironmentId>,
  ) {
    const strange = yield* ask(store.madeForOther(id, environmentIds));
    return strange === undefined
      ? undefined
      : yield* new Rejected({
          reason: { _tag: "InUse" },
          detail: `${strange} was made for another project, and goes with that. Keep it for good to use it elsewhere`,
        });
  });

  /** Within `alone`. */
  const equip = Effect.fn("Projects.equip")(function* (
    id: Project.ProjectId,
    environmentIds: ReadonlyArray<Environment.EnvironmentId>,
    { by, instances = [], zoneIds = [] }: Omit<Brought, "environmentIds">,
  ) {
    const { environmentIds: before, zoneId } = yield* get(id);
    yield* Effect.forEach(environmentIds, catalog.environment, { discard: true });
    yield* mustBeOwn(
      id,
      environmentIds.filter((one) => !before.includes(one)),
    );
    yield* ask(store.setEnvironments(id, environmentIds));
    for (const { id: environmentId, name } of yield* catalog.environments) {
      const isHere = environmentIds.includes(environmentId);
      if (isHere !== before.includes(environmentId)) {
        yield* say(id, { ref: refOf(ENV, name), isHere, by });
      }
    }
    for (const { ref, zones } of instances) {
      yield* say(id, { ref, isHere: true, by }, zones);
    }
    return yield* mustFit(id, zoneId, { zoneIds, instances });
  });

  /** The same for one thread. Within `alone`. What its project has already, it has as that does. */
  const bringFor = Effect.fnUntraced(function* (
    threadId: Thread.ThreadId,
    id: Project.ProjectId,
    { environmentIds, instances, zoneIds, by }: Required<Omit<Brought, "threadId">>,
  ) {
    const { zoneId, environmentIds: attached, equipment } = yield* get(id);
    const wanted = yield* Effect.forEach(new Set(environmentIds), catalog.environment);
    yield* mustBeOwn(id, environmentIds);
    const words = [
      ...wanted.map((one) => ({ ref: refOf(ENV, one.name), zones: null, isShared: attached.includes(one.id) })),
      ...instances.map(({ ref, zones }) => ({
        ref,
        zones,
        isShared: equipment.some((word) => word.ref === ref && word.isHere && word.by === "person"),
      })),
    ];
    for (const { ref, zones, isShared } of words) {
      yield* ask(isShared ? store.forgetFor(threadId, ref) : store.sayFor(threadId, { ref, isHere: true, by }, zones));
    }
    return yield* mustFit(id, zoneId, { zoneIds, instances });
  });

  const mustGoInside = Effect.fnUntraced(function* (id: string, parentId: Project.ProjectId | null) {
    if (parentId === null) {
      return undefined;
    }
    yield* get(parentId);
    const problem = whyNotInside(yield* ask(store.branches), id, parentId);
    return problem === undefined ? undefined : yield* new Rejected({ reason: { _tag: "Invalid" }, detail: problem });
  });

  const insert = Effect.fnUntraced(function* (
    { parentId, zoneId, name }: Pick<BeginningWithZones, "parentId" | "zoneId" | "name">,
    newId?: string,
  ) {
    yield* mustGoInside("", parentId);
    const inherited = parentId === null ? undefined : (yield* get(parentId)).zoneId;
    return yield* ask(store.add({ parentId, zoneId: yield* zoneFor(zoneId, inherited), name }, newId));
  });

  const followTitle = Effect.fnUntraced(function* (id: Project.ProjectId) {
    return yield* ask(store.followTitle(id));
  });

  const settlements = yield* Queue.unbounded<Settlement>();
  const notify = (work: Settlement) => sql.afterCommit(Effect.asVoid(Queue.offer(settlements, work)));

  const settle = Effect.fnUntraced(function* (id: Project.ProjectId, settled: boolean) {
    yield* store.settle(id, settled);
    if (settled) {
      // Who is done with it does not want its agents to begin again.
      const ids = yield* store.settledIn(id);
      yield* threads.cancelResumesIn(ids);
      yield* notify({ projectIds: ids });
    }
  });

  /** Within `alone`. */
  const move = Effect.fn("Projects.move")(function* (id: Project.ProjectId, parentId: Project.ProjectId | null) {
    const { zoneId: from } = yield* get(id);
    yield* mustGoInside(id, parentId);
    // At the top it keeps its own.
    if (parentId !== null) {
      yield* cross(yield* ask(store.downFrom(id)), from, (yield* get(parentId)).zoneId);
    }
    yield* ask(store.setParent(id, parentId));
    return yield* get(id);
  });

  const { configured, configuredFor, equipped, saidIn, settingsIn, settingsOfMany } = yield* makeEquipped();

  const nextSettlement = Queue.take(settlements);
  const settledThread: Projects["Service"]["settledThread"] = Effect.fn("Projects.settledThread")(({ id, projectId }) =>
    notify({ projectIds: [projectId], threadId: id }),
  );
  const list = ask(store.list);
  const some: Projects["Service"]["some"] = Effect.fnUntraced(function* (ids) {
    return yield* ask(store.some(ids));
  });
  // Some are deleted by what is inside, so none may be missing without a word.
  const inside: Projects["Service"]["inside"] = Effect.fn("Projects.inside")((id) =>
    Effect.map(ask(store.whole), (all) => insideOf(all, id)),
  );

  const create = Effect.fn("Projects.create")(function* ({
    instances = [],
    environmentIds,
    ...place
  }: BeginningWithZones) {
    const id = yield* insert(place);
    yield* equip(id, environmentIds, {
      instances: instances.filter(({ isHere }) => isHere),
      by: "person",
    });
    for (const { ref } of instances.filter(({ isHere }) => !isHere)) {
      yield* say(id, { ref, isHere: false, by: "person" });
    }
    return yield* get(id);
  }, alone);

  const make: Projects["Service"]["make"] = Effect.fn("Projects.make")(function* ({ settings, ...place }, newId) {
    const id = yield* insert(place, newId);
    yield* ask(store.setSettings(id, settings));
    return yield* get(id);
  }, alone);

  const update: Projects["Service"]["update"] = Effect.fn("Projects.update")(function* (
    id,
    { name, pinned, settled, snoozedUntil, settlesOnlyByHand },
  ) {
    if (name !== undefined) {
      yield* store.setName(id, name);
      yield* store.followTitle(id);
    }
    if (pinned !== undefined) {
      yield* store.setPinned(id, pinned);
    }
    if (settled !== undefined) {
      yield* settle(id, settled);
    }
    if (snoozedUntil !== undefined) {
      yield* store.snooze(id, snoozedUntil);
    }
    if (settlesOnlyByHand !== undefined) {
      yield* store.setSettlesOnlyByHand(id, settlesOnlyByHand);
    }
    return yield* get(id);
  }, transaction);

  const configure: Projects["Service"]["configure"] = Effect.fn("Projects.configure")(function* (id, change) {
    if (!(yield* changeSettings(["projects", id], change))) {
      return yield* new NotFound({ entity: "Project", id });
    }
    return yield* get(id);
  }, transaction);

  const moveInProjects: Projects["Service"]["move"] = Effect.fnUntraced(function* (id, parentId, name, newId) {
    if (name === undefined) {
      return yield* move(id, parentId);
    }
    // Where it was moved since, it stays: only the answer was lost.
    const wasMade = newId !== undefined && (yield* ask(store.some([Project.ProjectId.make(newId)]))).length > 0;
    if (wasMade) {
      return yield* get(id);
    }
    const beside = parentId === null ? { zoneId: (yield* get(id)).zoneId } : {};
    return yield* move(id, yield* insert({ parentId, name, ...beside }, newId));
  }, alone);

  const tryMove: Projects["Service"]["tryMove"] = Effect.fn("Projects.tryMove")(function* (id, parentId) {
    return yield* move(id, parentId).pipe(
      Effect.andThen(Effect.fail(new Tried({}))),
      alone,
      Effect.catchTags({ Tried: () => Effect.succeed(null), Rejected: ({ detail }) => Effect.succeed(detail) }),
    );
  });

  const enter: Projects["Service"]["enter"] = Effect.fn("Projects.enter")(function* (id, zoneId) {
    const { parentId, zoneId: from } = yield* get(id);
    if (parentId !== null) {
      return yield* new Rejected({
        reason: { _tag: "Invalid" },
        detail: "It has the zone of its parent project. Move it to the top level first",
      });
    }
    if (!(yield* catalog.zones).some((zone) => zone.id === zoneId)) {
      return yield* new NotFound({ entity: "Zone", id: zoneId });
    }
    yield* cross(yield* ask(store.downFrom(id)), from, zoneId);
    return yield* get(id);
  }, alone);

  const pin: Projects["Service"]["pin"] = Effect.fnUntraced(function* (ids) {
    return yield* ask(store.pinOnly(ids));
  });

  const touch: Projects["Service"]["touch"] = Effect.fnUntraced(function* (id) {
    return yield* ask(store.reopen(id, { isFirst: true }));
  });

  const reopen: Projects["Service"]["reopen"] = Effect.fnUntraced(function* (id) {
    return yield* ask(store.reopen(id, { isFirst: false }));
  });

  const comeBack: Projects["Service"]["comeBack"] = Effect.fnUntraced(function* (id) {
    return yield* ask(store.comeBack(id));
  });

  const lift: Projects["Service"]["lift"] = Effect.fn("Projects.lift")((id) => alone(store.lift(id)));

  const setAside: Projects["Service"]["setAside"] = Effect.fn("Projects.setAside")(function* (ids) {
    if (!(yield* store.setAside(ids)) && (yield* store.some(ids)).length > 0) {
      return yield* new Rejected({ reason: { _tag: "InUse" }, detail: "Another project is inside" });
    }
    // Once it is restored, no agent begins again by itself.
    yield* threads.cancelResumesIn(ids);
    return undefined;
  }, alone);

  const deleted = ask(store.aside);

  const deletedWith = Effect.fnUntraced(function* (id: string) {
    return yield* ask(store.asideOf(id));
  });

  const overdue = Effect.flatMap(Clock.currentTimeMillis, (now) =>
    ask(store.asideBefore(now - Duration.toMillis(Duration.days(Project.RESTORABLE_DAYS)))),
  );

  const deletedTogether: Projects["Service"]["deletedTogether"] = Effect.fnUntraced(function* (id) {
    return yield* ask(store.asideWith(id));
  });

  const restore: Projects["Service"]["restore"] = Effect.fn("Projects.restore")(function* (id) {
    yield* store.restore(id);
    return yield* get(id);
  }, alone);

  const remove: Projects["Service"]["remove"] = Effect.fn("Projects.remove")(function* (ids) {
    const above = yield* store.above(ids);
    // Credentials that are only for them or their threads go along, and their names may be another one's later.
    yield* store.forgetUsesOfOwn(ids);
    if (yield* rejectable(store.remove(ids))) {
      // What it cost was spent all the same.
      yield* spendings.passedOn(ids, above ?? null);
    }
  }, alone);

  const bring: Projects["Service"]["bring"] = Effect.fn("Projects.bring")(function* (
    id,
    { environmentIds = [], threadId, ...brought },
  ) {
    const { zoneIds = [], instances = [], by } = brought;
    if (environmentIds.length + zoneIds.length + instances.length === 0) {
      yield* get(id);
      return;
    }
    if (threadId !== undefined) {
      yield* bringFor(threadId, id, { environmentIds, instances, zoneIds, by }).pipe(alone);
      return;
    }
    yield* Effect.gen(function* () {
      const { environmentIds: attached } = yield* get(id);
      const all = [...new Set([...attached, ...environmentIds])];
      if (all.length > attached.length || zoneIds.length > 0 || instances.length > 0) {
        yield* equip(id, all, brought);
      }
    }).pipe(alone);
  });

  const share: Projects["Service"]["share"] = Effect.fn("Projects.share")(function* (
    id,
    threadId,
    { environmentIds = [], instances = [] },
  ) {
    const { environmentIds: attached } = yield* get(id);
    yield* equip(id, [...new Set([...attached, ...environmentIds])], { instances, by: "person" });
    const environments = yield* Effect.forEach(environmentIds, catalog.environment);
    for (const ref of [...environments.map(({ name }) => refOf(ENV, name)), ...instances.map((one) => one.ref)]) {
      yield* ask(store.forgetFor(threadId, ref));
    }
  }, alone);

  const sendAway: Projects["Service"]["sendAway"] = Effect.fn("Projects.sendAway")(function* (id, ref, threadId) {
    yield* get(id);
    if (threadId !== undefined) {
      yield* ask(store.sayFor(threadId, { ref, isHere: false, by: "person" }, null));
      return;
    }
    if (kindOf(ref) === ENV) {
      yield* ask(store.detach(id, nameOf(ref)));
    }
    yield* say(id, { ref, isHere: false, by: "person" });
  }, alone);

  const equipInProjects: Projects["Service"]["equip"] = Effect.fnUntraced(function* (id, { attach = [], detach = [] }) {
    const { environmentIds: attached } = yield* get(id);
    const all = [...new Set([...attached, ...attach])].filter((one) => !detach.includes(one));
    yield* equip(id, all, { by: "person" });
    return yield* get(id);
  }, alone);

  const copyEquipment: Projects["Service"]["copyEquipment"] = Effect.fnUntraced(function* (from, to) {
    return yield* ask(store.copyWords(from, to));
  });

  const settingsOf: Projects["Service"]["settingsOf"] = Effect.fn("Projects.settingsOf")(function* (thread) {
    const own = Settings.layerOfThread(thread, yield* Clock.currentTimeMillis);
    if (thread.agent !== undefined || thread.parent !== null) {
      return (yield* configuredFor(thread.projectId, thread.id, own)).settings;
    }
    const { layers, settings } = yield* configured(thread.projectId);
    return own.length === 0 ? settings : Settings.resolve([...layers, ...own]);
  });

  const layoutInProjects: Projects["Service"]["layout"] = Effect.fn("Projects.layout")(function* (id) {
    const found = yield* ask(store.layout(id));
    return found === undefined ? yield* new NotFound({ entity: "Project", id }) : found.layout;
  });

  const saveLayout: Projects["Service"]["saveLayout"] = Effect.fn("Projects.saveLayout")(function* (id, layout) {
    if (!(yield* ask(store.setLayout(id, layout)))) {
      return yield* new NotFound({ entity: "Project", id });
    }
    return undefined;
  });

  return Projects.of({
    withTree: alone,
    nextSettlement,
    settledThread,
    list,
    some,
    get,
    inside,
    create,
    make,
    update,
    configure,
    move: moveInProjects,
    tryMove,
    enter,
    pin,
    touch,
    reopen,
    comeBack,
    followTitle,
    lift,
    setAside,
    deleted,
    deletedWith,
    overdue,
    deletedTogether,
    restore,
    remove,
    bring,
    share,
    sendAway,
    equip: equipInProjects,
    copyEquipment,
    equipped,
    settingsIn,
    settingsOfMany,
    saidIn,
    settingsOf,
    layout: layoutInProjects,
    saveLayout,
  });
});

export const ProjectsLive = Layer.effect(Projects, makeProjects()).pipe(
  Layer.provide(Layer.mergeAll(AgentStoreLive, ProjectStoreLive, ThreadStoreLive)),
);
