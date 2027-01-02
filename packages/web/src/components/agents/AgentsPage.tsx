import { useAgents } from "@loft/client/queries/lists";
import { PAGES } from "@loft/domain/settingsPages";
import { useIsSearched } from "@loft/ui/settingsSearch";
import { Things } from "@loft/ui/Things";
import { UserRoundIcon } from "lucide-react";

import { AgentList } from "#/components/agents/AgentList.tsx";
import { thingsOf } from "#/components/frame/page.ts";
import type { OwnPage } from "#/components/frame/page.ts";
import { useOpenSettings } from "#/components/frame/SettingsLink.tsx";

/** Among what a search of the settings has found: each leads to its own address. */
function Found() {
  const openSettings = useOpenSettings();
  return (
    <Things
      id={null}
      title="Agents"
      empty="No agents yet."
      things={useAgents()}
      keyOf={({ id }) => id}
      nameOf={({ name }) => name}
      detail={({ description = "" }) => description}
      iconOf={() => UserRoundIcon}
      onOpen={({ id }) => {
        openSettings("agents", id);
      }}
    />
  );
}

export const agentsPage: OwnPage = {
  ...PAGES.agents,
  icon: UserRoundIcon,
  Things: thingsOf(useAgents, (agents) =>
    agents.map(({ id, name, description }) => ({
      key: id,
      title: name,
      ...(description === undefined ? {} : { detail: description }),
    })),
  ),
  body: () => (useIsSearched() ? <Found /> : <AgentList />),
};
