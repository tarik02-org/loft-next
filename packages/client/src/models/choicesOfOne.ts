import type { ModelId } from "@loft/domain/Model";
import { NOTHING } from "@loft/domain/Settings";
import type { ModelForOne } from "@loft/domain/Settings";

interface Named {
  readonly id: ModelId;
  readonly name: string;
  readonly provider: string;
}

/** Two providers may have the same one. */
export const calledIn = ({ name, provider }: Named): string => `${name} from ${provider}`;

interface Choosing {
  /** Those that may be used there. */
  readonly allowed: ReadonlyArray<Named>;
  readonly chosen: ModelForOne | undefined;
  /** What is taken where nobody has chosen, in words; nothing where a place above has chosen, as there is no default then. */
  readonly usual: string | undefined;
}

/**
 * What can be chosen for one thing beside threads, such as to make images, by what is kept, with what each is called; `""`
 * is to choose nothing.
 */
export const choicesOfOne = ({
  allowed,
  chosen,
  usual,
}: Choosing): ReadonlyArray<readonly [value: string, name: string]> => {
  const isMissing = chosen !== undefined && chosen !== NOTHING && !allowed.some(({ id }) => id === chosen);
  return [
    ...(usual === undefined ? [] : [["", `Default: ${usual}`] as const]),
    ...allowed.map((model) => [model.id, calledIn(model)] as const),
    ...(isMissing ? [[chosen, `${chosen}, not available here`] as const] : []),
    [NOTHING, "Nothing"],
  ];
};
