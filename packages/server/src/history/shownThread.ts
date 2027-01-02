import { AgentOfThread } from "@loft/domain/Agent";
import { LevelId } from "@loft/domain/LevelId";
import { ProfileId } from "@loft/domain/Profile";
import { ThreadSettings } from "@loft/domain/Settings";
import { PendingFailover, Thread } from "@loft/domain/Thread";
import type { InsteadOf } from "@loft/domain/Thread";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

import { KeptInstead } from "./ThreadStore.ts";

/** A thread's own columns, without the five subquery-derived fields (`forkedFrom`, `held`, `leftCalls`, `endedCalls`, `equipment`). */
export type ThreadMeta = Omit<Thread, "forkedFrom" | "held" | "leftCalls" | "endedCalls" | "equipment" | "slot">;

export const ThreadMetaRow = Schema.Struct({
  ...Struct.omit(Thread.fields, ["forkedFrom", "held", "leftCalls", "endedCalls", "equipment", "slot"]),
  result: Schema.NullOr(Thread.fields.result.schema),
  context: Schema.NullOr(Schema.Int),
  cache: Schema.NullOr(Schema.Int),
  resumesAt: Schema.NullOr(Schema.Finite),
  wakesAt: Schema.NullOr(Schema.Finite),
  wakesCount: Schema.Int,
  queuedAt: Schema.NullOr(Schema.Finite),
  settings: Schema.NullOr(ThreadSettings),
  settingsUntil: Schema.NullOr(Schema.Finite),
  level: Schema.NullOr(LevelId),
  levelChosenAt: Schema.NullOr(Schema.Finite),
  reopenedAt: Schema.NullOr(Schema.Finite),
  isKeptOpen: Schema.Boolean,
  isQuiet: Schema.Boolean,
  profile: Schema.NullOr(Schema.Struct({ id: Schema.NullOr(ProfileId), name: Schema.String })),
  agent: Schema.NullOr(
    Schema.Struct({ ...AgentOfThread.fields, level: Schema.NullOr(LevelId), isRemoved: Schema.Boolean }),
  ),
  insteadOf: Schema.NullOr(KeptInstead),
  pendingFailover: Schema.NullOr(PendingFailover),
});

/** As it is shown, but for what is left out there if there is none. */
export const ThreadRow = Schema.Struct({
  ...ThreadMetaRow.fields,
  forkedFrom: Thread.fields.forkedFrom,
  held: Schema.Int,
  leftCalls: Schema.NullOr(Thread.fields.leftCalls.schema),
  endedCalls: Schema.NullOr(Thread.fields.endedCalls.schema),
  equipment: Schema.NullOr(Thread.fields.equipment.schema),
  slot: Schema.NullOr(Thread.fields.slot.schema),
});

const shownInstead = ({ choice: { model, engine, setup }, why, until }: KeptInstead): InsteadOf => ({
  model,
  engine,
  ...(setup === null ? {} : { profile: setup.profile }),
  why,
  until,
});

const shownAgent = ({
  id,
  name,
  level,
  isRemoved,
}: NonNullable<(typeof ThreadMetaRow.Type)["agent"]>): AgentOfThread => ({
  id,
  name,
  ...(level === null ? {} : { level }),
  ...(isRemoved ? { isRemoved } : {}),
});

export const metaOf = ({
  profile,
  result,
  speed = "normal",
  context,
  cache,
  resumesAt,
  wakesAt,
  wakesCount,
  queuedAt,
  settings,
  settingsUntil,
  level,
  levelChosenAt,
  reopenedAt,
  isKeptOpen,
  isQuiet,
  agent,
  insteadOf,
  pendingFailover,
  ...thread
}: typeof ThreadMetaRow.Type): ThreadMeta => ({
  ...thread,
  ...(result === null ? {} : { result }),
  ...(profile === null ? {} : { profile }),
  ...(speed === "normal" ? {} : { speed }),
  ...(context === null ? {} : { context }),
  ...(cache === null ? {} : { cache }),
  ...(resumesAt === null ? {} : { resumesAt }),
  ...(wakesAt === null ? {} : { wakesAt, wakesCount }),
  ...(queuedAt === null ? {} : { queuedAt }),
  ...(settings === null || settingsUntil === null ? {} : { settings: { settings, until: settingsUntil } }),
  ...(level === null ? {} : { level }),
  ...(levelChosenAt === null ? {} : { levelChosenAt }),
  ...(reopenedAt === null ? {} : { reopenedAt }),
  ...(isKeptOpen ? { isKeptOpen } : {}),
  ...(isQuiet ? { isQuiet } : {}),
  ...(pendingFailover === null ? {} : { pendingFailover }),
  ...(agent === null ? {} : { agent: shownAgent(agent) }),
  ...(insteadOf === null ? {} : { insteadOf: shownInstead(insteadOf) }),
});

export const shownOf = ({
  forkedFrom,
  held,
  leftCalls,
  endedCalls,
  equipment,
  slot,
  ...row
}: typeof ThreadRow.Type): Thread => ({
  ...metaOf(row),
  forkedFrom,
  ...(held === 0 ? {} : { held }),
  ...(leftCalls === null ? {} : { leftCalls }),
  ...(endedCalls === null ? {} : { endedCalls }),
  ...(equipment === null ? {} : { equipment }),
  ...(slot === null ? {} : { slot }),
});
