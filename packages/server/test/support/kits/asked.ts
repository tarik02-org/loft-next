import type { StandIn } from "@loft/plugin-claude/testing/standIn";

/** How often an agent has asked the stand-in with these words. Whoever only wants a title for a thread has no tools. */
export const askedWith = ({ requests }: Pick<StandIn, "requests">, words: string): number =>
  requests.filter(({ body }) => {
    const { tools } = body;
    return Array.isArray(tools) && tools.length > 0 && JSON.stringify(body).includes(words);
  }).length;
