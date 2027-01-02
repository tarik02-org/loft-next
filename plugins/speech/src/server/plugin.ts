import { Generators } from "@loft/plugin/server/Generators";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { makeHearing, PROTOCOLS } from "./hearing.ts";
import { makeTranscribing } from "./transcribing.ts";

export const speechPlugin = ServerPlugin.make({
  id: "speech",
  name: "Speech",
  description: "Has models of your providers write down what you say.",
  layer: Layer.merge(
    Generators.addMade(
      Effect.map(makeTranscribing(), (make) => ({
        makes: "transcript" as const,
        protocols: ["openai-transcriptions" as const],
        make,
      })),
    ),
    Generators.addMade(
      Effect.map(makeHearing(), (make) => ({ makes: "transcript" as const, protocols: PROTOCOLS, make })),
    ),
  ),
});

export default speechPlugin;
