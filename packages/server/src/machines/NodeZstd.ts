import { Duplex } from "node:stream";
import { createZstdDecompress } from "node:zlib";

/** `DecompressionStream` of Node knows no Zstandard. */
export const zstdDecompression = () => Duplex.toWeb(createZstdDecompress());
