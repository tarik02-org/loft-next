import * as Schema from "effect/Schema";

/** Lists of which each thing opens over them and has an address of its own, by the parameter that names it. */
export const LISTS = { agent: "/agents" } as const;
export type Listed = keyof typeof LISTS;
const KINDS = Object.keys(LISTS) as ReadonlyArray<Listed>;

/** In the address of any other page, what is open over it. */
export const OPENED = { agent: Schema.optional(Schema.String) } satisfies Readonly<Record<Listed, unknown>>;

/** Of one thing in a list. */
export const pathOf = (kind: Listed, id: string): string => `${LISTS[kind]}/${id}`;

/** The list that the one thing at an address is in. */
export const listOf = (path: string): (typeof LISTS)[Listed] | undefined => {
  const kind = KINDS.find((one) => {
    const [list, key, ...others] = path.slice(1).split("/");
    return `/${list}` === LISTS[one] && key !== undefined && key !== "" && others.length === 0;
  });
  return kind && LISTS[kind];
};

/** What lies open over a list or another page. */
export const openedIn = (path: string, query: URLSearchParams): string | undefined => {
  const kind = KINDS.find((one) => query.has(one));
  return kind === undefined ? listOf(path) && path : pathOf(kind, query.get(kind) ?? "");
};
