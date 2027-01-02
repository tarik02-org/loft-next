import { startedHere, startingHere } from "@loft/client/drafts/starting";
import { addedTo } from "@loft/plugin/host/contributed";
import { EnvironmentServers } from "@loft/plugin/web/EnvironmentServers";
import { isCarrying } from "@loft/ui/flight";
import { isPhoneNow } from "@loft/ui/useIsPhone";
import { useNavigate } from "@tanstack/react-router";
import * as Effect from "effect/Effect";

import { pluginServices } from "#/components/connections/service.ts";
import { toSettings, useOpenSettings } from "#/components/frame/SettingsLink.tsx";
import { BusyWithModels } from "#/components/onboarding/BusyWithModels.tsx";
import { isThreadInSight } from "#/components/onboarding/commands.ts";
import { FORGES, HARNESSES, isOn } from "#/components/onboarding/pluginsCatalog.ts";
import type { SetupStop } from "#/components/onboarding/progress.ts";
import { SPOTS } from "#/components/onboarding/spots.ts";
import { until } from "#/components/onboarding/tour.ts";
import type { Stop } from "#/components/onboarding/tour.ts";
import { useIsLocalLoft } from "#/components/onboarding/useIsLocalLoft.ts";
import { hasPasskeys } from "#/connection/passkeys.ts";
import { usePlugins } from "#/plugins/plugins.ts";

const isOnPage = (...paths: ReadonlyArray<string>) => paths.some((path) => window.location.pathname.startsWith(path));
const said = (name: string) => new URLSearchParams(window.location.search).get(name);
const isInSection = (...sections: ReadonlyArray<string>) => sections.includes(said("settings") ?? "");

/** Whether a thread has taken the place of the page that it was started on. */
const isInSight = () => SPOTS.composer.find() === undefined && !isCarrying() && (isPhoneNow() || isThreadInSight());

/** From the press that sends the first message until its thread is in sight. */
const isStarting = (): boolean => {
  const { last } = startedHere.getState();
  const { pathname } = window.location;
  if (pathname === "/") {
    const draft = said("draft");
    return draft !== null && (startingHere.getState().has(draft) || last?.draft === draft);
  }
  return pathname === `/threads/${last?.threadId ?? ""}` && !isInSight();
};

/** Comes to its end once the person sees the thread that they have started there. */
const startsThread = Effect.suspend(() => {
  const { last: before } = startedHere.getState();
  return until(() => {
    const { last } = startedHere.getState();
    return last !== before && window.location.pathname === `/threads/${last?.threadId ?? ""}` && !isStarting();
  });
});

/** What is to be set up in a new Loft, by where it runs and by the plugins that are on. */
export function useSetupStops(): ReadonlyArray<Stop<SetupStop>> {
  const isLocal = useIsLocalLoft();
  const { contributed, infos = [] } = usePlugins();
  const navigate = useNavigate();
  const openSettings = useOpenSettings();
  const openPage = (to: "/" | "/environments") =>
    Effect.sync(() => {
      void navigate({ to, search: toSettings(undefined) });
    });
  const openSection = (section: Parameters<typeof openSettings>[0]) =>
    Effect.sync(() => {
      openSettings(section);
    });

  const isAnyOn = (ids: ReadonlySet<string>) => infos.some((one) => ids.has(one.id) && isOn(one));
  const services = pluginServices(contributed);
  const hasForge = isAnyOn(FORGES) && services.some((service) => service.for === "coding");
  const hasChats = services.some((service) => service.for === "chats");
  /** On the page of those for the same, of one of them or of what it has, or on the one with all. */
  const isAtConnections = (kind: string) => () => {
    const at = said("section") ?? said("bot")?.split(":")[0] ?? "overview";
    return (
      isOnPage("/connections") &&
      (at === "overview" || at === kind || services.some((service) => service.for === kind && service.name === at))
    );
  };
  const hasSandboxes = addedTo(contributed, EnvironmentServers).length > 0;

  return [
    {
      id: "models",
      title: "Add a model in Settings → Models",
      body: isAnyOn(HARNESSES)
        ? "Choose Add to enter a provider’s API key or sign in to a harness with your account."
        : "Choose Add to enter an API key from a provider such as Anthropic or OpenAI. Then choose the models to use.",
      go: openSection("models"),
      opensPage: true,
      spot: SPOTS.providers,
      isAt: () => isInSection("models", "apis"),
      Busy: BusyWithModels,
      isInSettings: true,
    },
    {
      id: "environments",
      title: isLocal ? "Work on this computer" : "Give agents somewhere to work",
      body: isLocal
        ? "This computer is already connected. Choose a folder under your first message. Agents run as you, with access to your files."
        : `Add a computer with Loft Link${hasSandboxes ? ", a server over SSH or a sandbox template" : " or a server over SSH"}. You can also start in the server workspace.`,
      go: openPage("/environments"),
      opensPage: true,
      spot: SPOTS.environments,
      isAt: () => isOnPage("/environments", "/sandboxes"),
    },
    ...(hasForge
      ? [
          {
            id: "coding" as const,
            title: "Connect your coding accounts",
            body: "Connect an account so agents can work with your repositories or issues.",
            isOptional: true,
            go: openSection("coding"),
            opensPage: true,
            spot: SPOTS.connections,
            isAt: isAtConnections("coding"),
          },
        ]
      : []),
    ...(hasChats
      ? [
          {
            id: "chats" as const,
            title: "Connect your chats",
            body: "Connect a chat to talk to agents away from Loft. Choose who they may answer.",
            isOptional: true,
            go: openSection("chats"),
            opensPage: true,
            spot: SPOTS.connections,
            isAt: isAtConnections("chats"),
          },
        ]
      : []),
    ...(!isLocal && hasPasskeys
      ? [
          {
            id: "security" as const,
            title: "Add a passkey in Settings → Sign-in",
            body: "Use your fingerprint, face or security key instead of typing your password next time.",
            isOptional: true,
            go: openSection("security"),
            opensPage: true,
            spot: SPOTS.passkeys,
            isAt: () => isInSection("security"),
            isInSettings: true,
          },
        ]
      : []),
    {
      id: "composer",
      title: "Start your first thread",
      body: "Write what you want done. Choose a model, a folder and a permission level under your message, then send it.",
      go: openPage("/"),
      opensPage: true,
      spot: SPOTS.composer,
      isAt: () => window.location.pathname === "/",
      isGoingOn: isStarting,
      side: "top",
      leavesFocus: true,
      done: startsThread,
    },
  ];
}
