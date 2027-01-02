import { ask } from "@loft/database/Store";
import { levelsOver } from "@loft/domain/grants";
import { levelNamed, PROGRAM } from "@loft/domain/Level";
import type { Held } from "@loft/domain/Level";
import type { Project, ProjectId } from "@loft/domain/Project";
import { byId, lineTo } from "@loft/domain/projectTree";
import { levelIn } from "@loft/domain/Settings";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { AccessLimits } from "../auth/AccessLimits.ts";
import { AccessLimitsLive } from "../auth/AccessLimitsLive.ts";
import { Catalog } from "../catalog/Catalog.ts";
import { countingIn, isOfOthers, levelsIn, limitingIn } from "../history/Mark.ts";
import type { Mark } from "../history/Mark.ts";
import { MarkStore } from "../history/MarkStore.ts";
import type { MarkedPlace } from "../history/MarkStore.ts";
import { MarkStoreLive } from "../history/MarkStoreLive.ts";
import { Projects } from "../projects/Projects.ts";
import { Ceilings } from "./Ceilings.ts";
import type { Ceiling } from "./Ceilings.ts";
import { Threads } from "./Threads.ts";
import { makeWithin } from "./within.ts";

export const makeCeilings = Effect.fn("makeCeilings")(function* () {
  const accessLimits = yield* AccessLimits;
  const catalog = yield* Catalog;
  const marks = yield* MarkStore;
  const projects = yield* Projects;
  const threads = yield* Threads;
  const within = yield* makeWithin();

  /** Of each of them, as they are now. None is what an access has that has none. */
  const limitsIn = Effect.fnUntraced(function* (outsiders: Mark) {
    const people = outsiders.flatMap(({ person }) => (person === undefined ? [] : [person.limits]));
    const accesses = outsiders.flatMap(({ id, person }) => (person === undefined ? [id] : []));
    return [...people, ...(accesses.length === 0 ? [] : yield* accessLimits.of(accesses))];
  });

  const under = Effect.fnUntraced(function* (mark: Mark | null): Effect.fn.Return<Ceiling | undefined> {
    const outsiders = limitingIn(mark);
    if (outsiders === null) {
      return undefined;
    }
    const limits = (yield* limitsIn(outsiders)).filter((one) => one !== null);
    return { ...within(limits), programs: [...new Set(outsiders.map(({ name }) => name))] };
  });

  const hadMade = Effect.fn("Ceilings.hadMade")(function* (place: MarkedPlace, made: Mark | null) {
    const makers = new Set((made ?? []).map(({ id }) => id));
    return (limitingIn(yield* ask(marks.of(place))) ?? []).every(({ id }) => makers.has(id));
  });

  const behind = Effect.fn("Ceilings.behind")(function* (place: MarkedPlace) {
    const mark = yield* ask(marks.of(place));
    const { levelChosenAt } = yield* Effect.orDie(threads.meta(place.threadId));
    return Arr.dedupe([...(limitingIn(mark) ?? []), ...levelsIn(countingIn(mark, levelChosenAt))].map(({ id }) => id));
  });

  const of = Effect.fn("Ceilings.of")(function* (place: MarkedPlace) {
    return yield* under(yield* ask(marks.of(place)));
  });

  const isForOthers = Effect.fn("Ceilings.isForOthers")(function* (place: MarkedPlace) {
    return isOfOthers(yield* ask(marks.of(place)));
  });

  const askers = Effect.fn("Ceilings.askers")(function* (place: MarkedPlace) {
    const mark = yield* ask(marks.of(place));
    const outsiders = limitingIn(mark) ?? [];
    const people = outsiders.flatMap(({ person }) => person?.who ?? []);
    const isReported = mark?.some(({ isReport }) => isReport === true) === true;
    return isReported || people.length < outsiders.length ? [] : people;
  });

  const levels = Effect.fn("Ceilings.levels")(function* (place: MarkedPlace, destination?: ProjectId) {
    const thread = yield* Effect.orDie(threads.meta(place.threadId));
    const settings = yield* Effect.orDie(projects.settingsOf(thread));
    const mark = yield* ask(marks.of(place));
    const made = yield* catalog.levels;
    const outsiders = limitingIn(mark) ?? [];
    const limits = yield* limitsIn(outsiders.filter(({ person }) => person === undefined));
    const line = lineTo<ProjectId, Project>(
      byId(outsiders.length === 0 ? [] : yield* projects.list),
      destination ?? thread.projectId,
    );
    const own = levelNamed(made, levelIn(settings));
    const others: Array<Held> = [
      ...settings.agentLevels.map(({ source, value }): Held =>
        Object.assign({}, levelNamed(made, value), { ofAgent: source.name }),
      ),
      ...levelsIn(countingIn(mark, thread.levelChosenAt))
        .map(({ level, threadId = null }): Held => Object.assign({}, levelNamed(made, level), { ofThread: threadId }))
        .filter(({ id }) => id !== own.id),
      ...outsiders.flatMap(({ person }) =>
        person === undefined
          ? []
          : levelsOver(person.limits, line, made).map((level): Held =>
              person.asks === undefined ? level : Object.assign({}, level, { asks: person.asks }),
            ),
      ),
      ...limits.flatMap((one) => (one === null ? [] : levelsOver(one, line, made))),
    ];
    if (limits.includes(null)) {
      others.push(PROGRAM);
    }
    return [own, ...Arr.dedupe(others).filter((one) => one !== own)] as const;
  });

  return Ceilings.of({ under, hadMade, behind, of, isForOthers, askers, levels });
});

export const CeilingsLive = Layer.effect(Ceilings, makeCeilings()).pipe(
  Layer.provide([AccessLimitsLive, MarkStoreLive]),
);
