import * as NodeStream from "@effect/platform-node/NodeStream";
import type * as Stream from "effect/Stream";
import { createZstdDecompress } from "node:zlib";

/** What was packed with `zstd`, which the `DecompressionStream` of Node does not know. */
export const unzstd = <E, R, Bad>(packed: Stream.Stream<Uint8Array, E, R>, onError: () => Bad) =>
  NodeStream.pipeThroughDuplex(packed, { evaluate: () => createZstdDecompress(), onError });
