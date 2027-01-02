import { ask as askStore } from "@loft/database/Store";
import type { PluginId } from "@loft/domain/Plugin";
import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import { makeAdded } from "@loft/plugin/Opening";
import { underOwnName } from "@loft/plugin/host/ownName";
import type { Underway } from "@loft/plugin/host/underway";
import { Balancers } from "@loft/plugin/server/Balancers";
import { Belongings } from "@loft/plugin/server/Belongings";
import { Items } from "@loft/plugin/server/Items";
import { NotificationChannels } from "@loft/plugin/server/NotificationChannels";
import { Outcomes } from "@loft/plugin/server/Outcomes";
import { People } from "@loft/plugin/server/People";
import { ProjectSplits } from "@loft/plugin/server/ProjectSplits";
import { Projections } from "@loft/plugin/server/Projections";
import { Rests } from "@loft/plugin/server/Rests";
import { Returns } from "@loft/plugin/server/Returns";
import { AboutThreads } from "@loft/plugin/server/AboutThreads";
import { Approvers } from "@loft/plugin/server/Approvers";
import { Origins } from "@loft/plugin/server/Origins";
import { Waits } from "@loft/plugin/server/Waits";
import { Wants } from "@loft/plugin/server/Wants";
import { WaysOut } from "@loft/plugin/server/WaysOut";
import type { PluginWaysOut } from "@loft/plugin/server/WaysOut";
import { WhoIs } from "@loft/plugin/server/WhoIs";
import { Spending } from "@loft/plugin/server/Spending";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { Approving } from "../access/Approving.ts";
import { Changes } from "../changes/Changes.ts";
import { turnOnChannel } from "../notifications/channels.ts";
import { NotificationStore } from "../notifications/NotificationStore.ts";
import { Projections as ProjectionsHere } from "../projections/Projections.ts";
import { Waiting } from "../threads/Waiting.ts";
import { PluginRegistry } from "../registry/PluginRegistry.ts";
import type { Hooks as HooksHere } from "./hooks.ts";
import { makePluginPeople } from "./people.ts";
import { makeAgentOpenings } from "./agentOpenings.ts";
import { makeHttpOpenings } from "./httpOpenings.ts";
import { providerOpenings } from "./providerOpenings.ts";

/** Where plugins add to the server, and what of it only plugins have. */
export const makeOpenings = Effect.fn("makeOpenings")(function* ({
  underway,
  hooks,
  usedIn,
  versionOf,
}: {
  readonly underway: Underway;
  readonly hooks: HooksHere;
  /** Which plugins are used in a project. */
  readonly usedIn: (id: ProjectId, threadId?: ThreadId) => Effect.Effect<ReadonlySet<PluginId>>;
  /** Of one that did not come with Loft. */
  readonly versionOf: (id: PluginId) => string | undefined;
}) {
  const { openings: agents, offers, contexts, mentioned } = yield* makeAgentOpenings(underway, versionOf);
  const { openings: http, answering, programs, hosts, requested } = yield* makeHttpOpenings(underway, hooks);
  const providers = yield* providerOpenings;

  const changes = yield* Changes;
  const projections = yield* ProjectionsHere;
  const approving = yield* Approving;
  const threadWaits = yield* Waiting;
  const registry = yield* PluginRegistry;
  const notifications = yield* NotificationStore;
  const sql = yield* SqlClient.SqlClient;

  const people = yield* makePluginPeople({
    mentioned: (projectId, { plugin, kind }) =>
      Effect.map(usedIn(projectId), (used) => (used.has(plugin) ? mentioned.get(`${plugin}/${kind}`) : undefined)),
  });

  const projects = Context.make(Items, {
    add: (items, { id }) =>
      underOwnName(id, { what: "a kind of items", name: items.kind }, registry.kinds.register(items)),
  }).pipe(
    Context.add(Projections, { add: (projection, { id }) => projections.register(id, projection) }),
    Context.add(ProjectSplits, { add: registry.splits.register }),
    Context.add(People, { ...people.service, add: (source, { id }) => people.register(id, source) }),
    Context.add(WhoIs, { add: (whoIs, { id }) => approving.registerWhoIs(id, whoIs) }),
    Context.add(Belongings, { add: registry.belongings.register }),
    Context.add(Rests, { add: (run, { id }) => registry.restHooks.resting.register({ plugin: id, run }) }),
    Context.add(AboutThreads, {
      add: ({ of }, { id }) => registry.restHooks.about.register({ plugin: id, run: of }),
    }),
    Context.add(Returns, { add: (run, { id }) => registry.restHooks.returning.register({ plugin: id, run }) }),
    Context.add(Balancers, { add: (run, { id }) => registry.balancers.register({ plugin: id, run }) }),
    Context.add(Approvers, { add: (approver, { id }) => approving.register(id, approver) }),
    Context.add(Origins, { add: (origins, { id }) => approving.registerOrigins(id, origins) }),
    Context.add(NotificationChannels, { add: registry.channels.add, turnOn: turnOnChannel(notifications) }),
    Context.add(Waits, { add: (waits, { id }) => threadWaits.register(id, waits) }),
    Context.add(Wants, {
      add: registry.wants.add,
      changed: (id) => Effect.andThen(askStore(notifications.putOff(id, 0)), changes.tell("waits")),
    }),
    Context.add(WaysOut, yield* makeAdded<PluginWaysOut>()),
    Context.add(Outcomes, { add: (all, { id }) => registry.outcomes.register(id, all) }),
    Context.add(Spending, {
      add: registry.spendings.register,
      ofThreads: sql`(
        SELECT b.thread_id, o.project_id, t.ended_at AS at, t.usage AS used
        FROM turns t JOIN branches b ON b.id = t.branch_id JOIN threads o ON o.id = b.thread_id
        UNION ALL SELECT id, project_id, updated_at, side_used FROM threads
      )`,
    }),
  );
  const openings = Context.mergeAll(agents, http, providers, projects);

  return { openings, offers, contexts, mentioned, answering, programs, hosts, requested };
});
