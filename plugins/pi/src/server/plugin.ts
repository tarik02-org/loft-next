import { Speed } from "@loft/domain/Model";
import { EngineId } from "@loft/domain/Engine";
import { AgentProtocol } from "@loft/domain/Provider";
import type { Engine } from "@loft/engine/Engine";
import { limitsIn } from "@loft/plugin-usage/contract/headerLimits";
import { makeHeard } from "@loft/plugin-usage/contract/heard";
import { Limits } from "@loft/plugin-usage/contract/Limits";
import { whileThere } from "@loft/plugin/Others";
import { Models as ModelCatalogs } from "@loft/plugin/server/Models";
import { Engines } from "@loft/plugin/server/Engines";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { askOnce } from "./askOnce.ts";
import { migrations } from "./migrations.ts";
import { catalog } from "./models/catalog.ts";
import { Models, OnHeaders } from "./models/Models.ts";
import type { AnswerHeaders } from "./models/Models.ts";
import { lifetimesOf } from "./models/keptFor.ts";
import { knownOf, supportsSpeed } from "./models/piProvider.ts";
import { ModelsLive } from "./models/ModelsLive.ts";
import { PiOptions } from "./options.ts";
import { openSession } from "./PiSession.ts";
import { StoragesLive } from "./storage/PgStorage.ts";
import { entryPartsOf } from "./storage/reading.ts";
import { Storages } from "./storage/Storages.ts";

export const makePiEngine = Effect.fn("makePiEngine")(function* () {
  const models = yield* Models;
  const storages = yield* Storages;
  // Not all that there is: a session is to close with the scope of who opens it, and not with the plugin's.
  const services = Context.make(Models, models).pipe(Context.add(Storages, storages));
  const engine: Engine = {
    id: EngineId.make("pi"),
    name: "Pi",
    can: { steer: true, goOn: true, streamCalls: true, compact: true },
    protocols: AgentProtocol.literals,
    options: PiOptions,
    speedsOf: ({ protocol, speedPrices }) =>
      Speed.literals.filter(
        (speed) => speed === "normal" || (speedPrices?.[speed] !== undefined && supportsSpeed(protocol, speed)),
      ),
    lifetimesOf: (model) => {
      const known = knownOf(model);
      return known === undefined ? [] : lifetimesOf(known);
    },
    models: Effect.succeed(models.own),
    open: (options) => Effect.provideContext(openSession(options), services),
    ask: (question) => Effect.provideContext(askOnce(question), services),
    forget: storages.remove,
  };
  return engine;
});

/** Tells the plugin that shows limits what services say of them, for as long as that runs. */
const tellingLimits = (heard: ReturnType<typeof makeHeard<AnswerHeaders>>) =>
  whileThere(
    Limits,
    Layer.effectDiscard(
      Effect.gen(function* () {
        const limits = yield* Limits;
        const { providers } = yield* ModelCatalogs;
        yield* heard.listening(
          Effect.fnUntraced(function* ({ provider, model, headers }) {
            const { models = [] } = (yield* providers).find(({ name }) => name === provider) ?? {};
            const all = limitsIn(headers, model, models);
            if (all.length > 0) {
              yield* limits.told(provider, all);
            }
          }),
        );
      }),
    ),
  );

const shorteningOld = Layer.effectDiscard(
  Effect.flatMap(SqlClient.SqlClient, (sql) => Effect.forkScoped(entryPartsOf(sql).shortenOld)),
);

/** Runs agents with Pi, whose records are in this database, so nothing of a conversation is lost with a restart. */
export const piPlugin = ServerPlugin.make({
  id: "pi",
  name: "Pi",
  description:
    "A harness that runs agents on models from any provider you add. Agents continue where a restart interrupted them. It also knows context windows and prices of many models.",
  tables: { migrations },
  layer: Layer.suspend(() => {
    const heard = makeHeard<AnswerHeaders>();
    return Layer.mergeAll(
      Engines.addMade(makePiEngine()),
      ModelCatalogs.add(catalog),
      tellingLimits(heard),
      shorteningOld,
    ).pipe(Layer.provide([Layer.orDie(Layer.provide(ModelsLive, Layer.succeed(OnHeaders, heard.tell))), StoragesLive]));
  }),
});

export default piPlugin;
