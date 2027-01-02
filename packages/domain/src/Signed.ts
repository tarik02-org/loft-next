import * as Bytes from "effect/Bytes";

// What of Loft is signed, and where the signature is. How one is made and checked: `SshSignature` of `@loft/utils`.

/**
 * The public keys of Loft, as `ssh-ed25519 AAAA…` without what stands behind that: the one that CI signs with. While
 * there is none, CI signs nothing. The program `loft` has them too, in `crates/cli/protocol/keys.json`.
 */
export const LOFT_KEYS: ReadonlyArray<string> = [
  "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAzjQV57oW2lnfDPYd+Jy/eZy8DCODQt80ZDtCf+MZAu",
];

/** What a signature is for, so that none is good for something else. */
export const NAMESPACES = {
  bundle: "loft-bundle",
  desktop: "loft-desktop",
  plugin: "loft-plugin",
  program: "loft-program",
} as const;

/** The end of a ZIP without a comment, by its mark. Its last two bytes are the length of the comment. */
const END = [0x50, 0x4b, 5, 6];
const END_SIZE = 22;
const LENGTH_SIZE = 2;
/** More than a signature takes. */
const LONGEST = 1024;
const MARK = "-----BEGIN SSH SIGNATURE-----";

const lengthOf = (length: number) => new Uint8Array([length % 256, Math.floor(length / 256)]);

/** The file of a plugin as it was signed, and the signature that stands behind it as the comment of the ZIP. */
export const signedPlugin = (
  file: Uint8Array,
): { readonly unsigned: Uint8Array; readonly signature: string | undefined } => {
  const from = Math.max(0, file.length - LONGEST);
  const at = from + new TextDecoder("latin1").decode(file.subarray(from)).lastIndexOf(MARK);
  const comment = file.subarray(at);
  const end = at - END_SIZE;
  const isSigned =
    at >= from + END_SIZE &&
    END.every((byte, index) => file[end + index] === byte) &&
    Bytes.Equivalence(file.subarray(at - LENGTH_SIZE, at), lengthOf(comment.length));
  return isSigned
    ? {
        unsigned: Bytes.concat([file.subarray(0, at - LENGTH_SIZE), lengthOf(0)]),
        signature: new TextDecoder().decode(comment),
      }
    : { unsigned: file, signature: undefined };
};

/** Puts the signature of a file that has none behind it. */
export const withSignature = (unsigned: Uint8Array, signature: string): Uint8Array => {
  const comment = new TextEncoder().encode(signature);
  return Bytes.concat([unsigned.subarray(0, -LENGTH_SIZE), lengthOf(comment.length), comment]);
};
