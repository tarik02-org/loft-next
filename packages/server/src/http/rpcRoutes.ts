import { LoftRpcs } from "@loft/domain/LoftRpcs";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";

import { requestRpcs } from "../access/rpcs.ts";
import { Caller, outsiderOf } from "../auth/Auth.ts";
import { settingsRpcs, zoneRpcs } from "../catalog/rpcs.ts";
import { changeRpcs } from "../changes/rpcs.ts";
import { contextRpcs } from "../context/rpcs.ts";
import { connectionRpcs, credentialRpcs } from "../credentials/rpcs.ts";
import { computerRpcs, environmentRpcs } from "../environments/rpcs.ts";
import { equipmentRpcs, turnedOffRpcs } from "../equipment/rpcs.ts";
import { subscriptionRpcs } from "../events/rpcs.ts";
import { fileRpcs } from "../files/rpcs.ts";
import { handoverRpcs } from "../engines/rpcs.ts";
import { secretRpcs } from "../keychain/rpcs.ts";
import { machineRpcs } from "../machines/rpcs.ts";
import { mcpRpcs } from "../mcp/rpcs.ts";
import { agentRpcs } from "../agents/rpcs.ts";
import { Limited, LimitedLive } from "../outside/Limited.ts";
import { OutsideRpcs } from "../outside/openRequests.ts";
import { notificationRpcs } from "../notifications/rpcs.ts";
import { outsideRpcs } from "../outside/rpcs.ts";
import { Plugins } from "../plugins/Plugins.ts";

import { pluginRpcs } from "../plugins/rpcs.ts";
import { profileRpcs } from "../profiles/rpcs.ts";
import { harnessRpcs, providerRpcs } from "../providers/rpcs.ts";
import { referenceRpcs } from "../references/rpcs.ts";
import { projectCommandRpcs } from "../commandFiles/rpcs.ts";
import { folderRpcs } from "../folders/rpcs.ts";
import { searchRpcs } from "../search/rpcs.ts";
import { skillRpcs } from "../skills/rpcs.ts";
import { speechRpcs } from "../speech/rpcs.ts";
import { storageRpcs } from "../storages/rpcs.ts";
import { diagnosticsRpcs } from "../telemetry/rpcs.ts";
import { updateRpcs } from "../updates/rpcs.ts";
import { terminalRpcs } from "../terminals/rpcs.ts";
import { themeRpcs } from "../themes/rpcs.ts";
import { threadRpcs } from "../threads/rpcs.ts";
import { usageRpcs } from "../usage/rpcs.ts";
import { draftRpcs } from "../drafts/rpcs.ts";
import { viewRpcs } from "../views/rpcs.ts";
import { projectRpcs } from "../projects/rpcs.ts";
import { serveRpcs } from "../rpc/serveRpcs.ts";
import { untilLedAway } from "./ledAway.ts";
import { SignedIn, SignedInLive } from "./SignedIn.ts";
import { licenseRpcs } from "./licenses.ts";

/** What answers the app, and scripts with a token without limits. */
const Everything = Layer.mergeAll(
  SignedInLive,
  agentRpcs,
  changeRpcs,
  computerRpcs,
  connectionRpcs,
  contextRpcs,
  credentialRpcs,
  diagnosticsRpcs,
  updateRpcs,
  draftRpcs,
  environmentRpcs,
  equipmentRpcs,
  fileRpcs,
  handoverRpcs,
  machineRpcs,
  mcpRpcs,
  notificationRpcs,
  licenseRpcs,
  pluginRpcs,
  profileRpcs,
  providerRpcs,
  harnessRpcs,
  referenceRpcs,
  folderRpcs,
  projectCommandRpcs,
  requestRpcs,
  searchRpcs,
  secretRpcs,
  settingsRpcs,
  skillRpcs,
  speechRpcs,
  storageRpcs,
  subscriptionRpcs,
  terminalRpcs,
  themeRpcs,
  threadRpcs,
  turnedOffRpcs,
  usageRpcs,
  viewRpcs,
  projectRpcs,
  zoneRpcs,
);

/** What answers an access with limits. It knows no other requests. */
const FromOutside = Layer.merge(LimitedLive, outsideRpcs);

/** Everything in `LoftRpcs`, for the app over the WebSocket, with what plugins answer, and for scripts over the POST. */
export const rpcRoutes = HttpRouter.use((router) =>
  Effect.gen(function* () {
    // Each with its own answers: both have some requests of the same names.
    const plugins = yield* Plugins;
    const all = yield* Effect.provideContext(
      serveRpcs(LoftRpcs.middleware(SignedIn), (plugin) =>
        Effect.map(plugins.answering(plugin), (served) => served?.end),
      ),
      yield* Layer.build(Everything),
    );
    const some = yield* Effect.provideContext(
      serveRpcs(OutsideRpcs.middleware(Limited)),
      yield* Layer.build(FromOutside),
    );
    const forCaller = Effect.map(Caller, ({ identity }) => (outsiderOf(identity) === undefined ? all : some));
    yield* router.add("GET", "/api/rpc", untilLedAway(Effect.flatMap(forCaller, ({ socket }) => socket)));
    yield* router.add(
      "POST",
      "/api/rpc",
      Effect.flatMap(forCaller, ({ post }) => post),
    );
  }),
);
