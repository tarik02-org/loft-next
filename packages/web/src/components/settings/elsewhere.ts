import { allServices } from "#/components/connections/services.ts";
import { agentsPage } from "#/components/agents/AgentsPage.tsx";
import { sandboxesPage } from "#/components/environments/Sandboxes.tsx";
import { byItselfPage, projectsPage } from "#/components/projects/ProjectsPage.tsx";
import { alone, connectionPages, environments, pageOf, pagesOfPlugins } from "#/components/settings/pages.ts";
import type { Page } from "#/components/settings/pages.ts";
import type { Contributed } from "@loft/plugin/host/contributed";

/** What was in the settings, and is on pages of the app now. A search of the settings finds it still. */
export const elsewhere = (contributed: ReadonlyArray<Contributed>): ReadonlyArray<Page> => [
  pageOf(alone(projectsPage)),
  byItselfPage(contributed),
  environments(contributed),
  pageOf(alone(sandboxesPage)),
  pageOf(alone(agentsPage)),
  ...connectionPages(allServices(contributed)),
  ...pagesOfPlugins(contributed),
];
