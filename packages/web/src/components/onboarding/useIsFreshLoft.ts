import { useHarnesses, useModels, useOlder, useProviders, useThreads } from "@loft/client/queries/lists";

import { useArePluginsHere, usePlugins } from "#/plugins/plugins.ts";

/** Whether nobody has set anything up yet, as far as it is known for sure. */
export function useIsFreshLoft(): boolean {
  const lists = [useModels(), useProviders(), useHarnesses(), useThreads(), useOlder()];
  const arePluginsHere = useArePluginsHere();
  const { infos = [] } = usePlugins();
  return arePluginsHere && infos.length > 0 && lists.every((list) => list.length === 0);
}
