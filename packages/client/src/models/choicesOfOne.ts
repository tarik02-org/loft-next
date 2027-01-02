import type { ModelId } from "@loft/domain/Model";
import type { Chosen } from "@loft/domain/Profile";
import { NOTHING } from "@loft/domain/Settings";
import * as Equal from "effect/Equal";

interface Named {
  readonly id: ModelId;
  readonly name: string;
  readonly provider: string;
}

/** Two providers may have the same one. */
export const calledIn = ({ name, provider }: Named): string => `${name} from ${provider}`;

/** By what one is told from all others. */
export const keyOfChosen = (chosen: Chosen): string =>
  typeof chosen === "string" ? chosen : `profile ${chosen.profile}`;

interface Choosing<One extends Chosen> {
  /** Those that may be used there, with what each is called. */
  readonly offered: ReadonlyArray<readonly [chosen: One, name: string]>;
  readonly chosen: One | typeof NOTHING | undefined;
  /** What is taken where nobody has chosen, in words; nothing where a place above has chosen, as there is no default then. */
  readonly usual: string | undefined;
}

/** What is kept, nothing for the default, with what it is called. */
export type ChoiceOfOne<One extends Chosen> = readonly [kept: One | typeof NOTHING | undefined, name: string];

/** What can be chosen for one thing beside threads, such as to make images. */
export const choicesOfOne = <One extends Chosen>({
  offered,
  chosen,
  usual,
}: Choosing<One>): ReadonlyArray<ChoiceOfOne<One>> => {
  const isMissing = chosen !== undefined && chosen !== NOTHING && !offered.some(([one]) => Equal.equals(one, chosen));
  return [
    ...(usual === undefined ? [] : [[undefined, `Default: ${usual}`] as const]),
    ...offered,
    ...(isMissing ? [[chosen, `${typeof chosen === "string" ? chosen : "Profile"}, not available here`] as const] : []),
    [NOTHING, "Nothing"],
  ];
};
