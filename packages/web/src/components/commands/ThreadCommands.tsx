import { useOpenProjectSettings, ALL_SETTINGS, useOpenSettings } from "#/components/frame/SettingsLink.tsx";
import { unheard } from "@loft/utils/answering";
import { copyText } from "@loft/ui/copying";
import { useNow } from "@loft/ui/useNow";
import { useNavigate, useParams } from "@tanstack/react-router";

import { host } from "#/host/here.ts";
import { projectLink, threadLink } from "#/components/links/appLinks.ts";
import { useKeepPlaces } from "#/components/projects/keepPlaces.ts";
import { useStepping } from "@loft/client/finding/stepping";
import { useCommands } from "@loft/client/commands/offers";
import { useAsk } from "#/components/projects/ProjectDialogs.tsx";
import { useNewProject } from "#/components/projects/useNewProject.ts";
import { useProjectChanges } from "@loft/client/finding/projectChanges";
import { useThreadChanges } from "@loft/client/finding/threadChanges";
import { leadOfRow } from "@loft/client/projects/listed";
import { membersOf } from "@loft/client/projects/threadList";
import type { Branch } from "@loft/client/projects/threadList";

/** Goes from row to row as the sidebar has them, also while that is folded away. */
export function ThreadCommands() {
  const now = useNow();
  const navigate = useNavigate();
  const newProject = useNewProject();
  const openSettings = useOpenSettings();
  const { threadId, projectId } = useParams({ strict: false });
  useKeepPlaces({ threadId, projectId }, now);
  const { current, listed, previous, next, around } = useStepping({ threadId, projectId }, now);
  const goTo = (branch: Branch | undefined) => {
    if (branch === undefined) {
      return undefined;
    }
    const open = leadOfRow(branch, { threadId });
    return () => {
      unheard(
        open === undefined
          ? navigate({ to: "/projects/$projectId", params: { projectId: branch.project.id }, search: {} })
          : navigate({ to: "/threads/$threadId", params: { threadId: open } }),
      );
    };
  };
  useCommands({
    "thread.new": () => {
      void navigate({ to: "/", search: {} });
    },
    "thread.newInProject": () => {
      void navigate({ to: "/", search: around === undefined ? {} : { project: around } });
    },
    "thread.previous": goTo(previous),
    "thread.next": goTo(next),
    "projects.open": () => {
      void navigate({ to: "/projects", search: {} });
    },
    "project.new": () => {
      newProject();
    },
    "settings.open": () => {
      openSettings(ALL_SETTINGS);
    },
    "updates.open": () => {
      host.desktop?.updateApp("check");
      openSettings("updates");
    },
    "diagnostics.open": () => {
      openSettings("diagnostics");
    },
    "docs.open": () => {
      window.open("/docs/", "_blank", "noopener");
    },
    ...Object.fromEntries(Array.from({ length: 9 }, (_, index) => [`thread.go${index + 1}`, goTo(listed[index])])),
  });
  return current === undefined ? null : <CurrentProject key={current.project.id} branch={current} />;
}

function CurrentProject({ branch }: { readonly branch: Branch }) {
  const { project } = branch;
  const openProject = useOpenProjectSettings();
  const ask = useAsk();
  const newProject = useNewProject();
  const { threadId } = useParams({ strict: false });
  const thread = membersOf(branch).find(({ id }) => id === threadId);
  const changes = useProjectChanges({ ...branch, branch });
  const changesOf = useThreadChanges();
  const closing = thread?.parent === null ? changesOf(thread, branch).settle : undefined;
  const link = thread === undefined ? projectLink(project.id) : threadLink(thread.id);
  const commands: Parameters<typeof useCommands>[0] = {
    "thread.settle": changes.settle.onSelect,
    "thread.close": closing?.onSelect,
    "thread.snooze": () => {
      ask({ kind: "snooze", projects: [project] });
    },
    "thread.pin": changes.pin.onSelect,
    "thread.copyLink": () => {
      copyText(link);
    },
    "project.open": () => {
      unheard(openProject(project.id));
    },
    "project.newInside": () => {
      newProject(project.id);
    },
    "project.move": () => {
      ask({ kind: "move", projects: [project] });
    },
    "project.rename": () => {
      ask(
        branch.isProject || project.isNamed || thread === undefined
          ? { kind: "rename", project }
          : { kind: "renameThread", thread },
      );
    },
  };
  useCommands(commands, {
    standings: () => ({
      "thread.settle": { label: `${changes.settle.label} the ${branch.isProject ? "project" : "thread"}` },
      "thread.close": closing && { label: `${closing.label} the thread` },
      "thread.pin": { label: changes.pin.label },
    }),
  });
  return null;
}
