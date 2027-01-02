import type * as Project from "@loft/domain/Project";
import { partId } from "@loft/domain/SettingsPart";
import type * as Thread from "@loft/domain/Thread";
import { PROVIDERS } from "@loft/domain/TurnedOff";
import type { PLACE } from "@loft/domain/settingsPages";
import { EllipsisIcon, HistoryIcon, UnplugIcon } from "lucide-react";
import type { ReactNode } from "react";

import type { Banner } from "@loft/ui/Banners";
import { Button } from "@loft/ui/button";
import { useIsPhone } from "@loft/ui/useIsPhone";
import { useNow } from "@loft/ui/useNow";
import { AddPlugin } from "#/components/banners/AddPlugin.tsx";
import { bannerOf, bannersOf } from "#/components/banners/drawn.tsx";
import { EnvironmentMenu } from "#/components/environments/EnvironmentMenu.tsx";
import { StateIcon } from "#/components/environments/EnvironmentState.tsx";
import { TrustButton } from "#/components/environments/TrustOffer.tsx";
import { TrustEquipment } from "#/components/equipment/TrustEquipment.tsx";
import { useOpenSettings } from "#/components/frame/SettingsLink.tsx";
import { useOpenSource } from "#/components/settings/useOpenSource.ts";
import type { GoingOn } from "@loft/ui/SendButton";
import { untakenSaid } from "@loft/client/drafts/versions";
import type { Trouble } from "@loft/client/message/trouble";
import { askedNotice } from "@loft/client/notices/asked";
import type { waitingIn } from "@loft/client/notices/asked";
import { shownOf } from "@loft/client/notices/notice";
import { useEnvironmentNotices } from "@loft/client/notices/useEnvironmentNotices";
import { useStoppedHosts } from "@loft/client/notices/useStoppedHosts";
import { useThreadNotices } from "@loft/client/notices/useThreadNotices";
import { usePluginActions } from "@loft/client/plugins/plugins";
import { useIsOff } from "@loft/plugin/kit/TurnedOff";

/** A version that has nothing yet of what makes it one, and what leads to the others. */
export interface Untaken {
  readonly versions: Thread.Versions;
  readonly leads: ReactNode;
}

/** What waits for the person out of their sight, and what brings them there. */
export interface Unseen {
  readonly of: NonNullable<ReturnType<typeof waitingIn>["unseen"]>;
  readonly goTo: () => void;
}

interface ThreadBannersOptions {
  readonly thread: Thread.Thread;
  readonly project: Project.Project;
  readonly state: Thread.ThreadState;
  readonly turns: ReadonlyArray<Thread.Turn>;
  readonly troubles: ReadonlyArray<Trouble>;
  /** Has the agent go on with what was cut off, where that can be. */
  readonly goOn: GoingOn | undefined;
  readonly untaken: Untaken | undefined;
  readonly unseen: Unseen | undefined;
}

const HOUR_WAKES: keyof typeof PLACE = "hourWakes";
const MINUTE_WAKES: keyof typeof PLACE = "minuteWakes";
const STARTED_AT_ONCE: keyof typeof PLACE = "startedAtOnce";

/** All that is said above the message field of a thread. */
export function useThreadBanners({
  thread,
  project,
  state,
  turns,
  troubles,
  goOn,
  untaken,
  unseen,
}: ThreadBannersOptions): ReadonlyArray<Banner> {
  const now = useNow();
  const environments = useEnvironmentNotices(project, { isPhone: useIsPhone(), now });
  const hosts = useStoppedHosts(project, turns);
  const actions = usePluginActions();
  const isOff = useIsOff();
  const openSettings = useOpenSettings();
  const openSource = useOpenSource();
  const { isOurs, gone, off, failed, turn, heldBack, held, offer, ...ofNotices } = useThreadNotices({
    thread,
    project,
    state,
    turns,
    goOn,
    now,
    isOff: (provider) => isOff(PROVIDERS, provider),
    openProvider: (provider) => {
      openSettings(PROVIDERS, provider);
    },
    openHealth: () => {
      openSettings(PROVIDERS, partId("providerHealth"));
    },
    openLimit: ({ of, source }) => {
      openSource(source, partId(of === "hour" ? HOUR_WAKES : MINUTE_WAKES));
    },
    openStartedAtOnce: (source) => {
      openSource(source, partId(STARTED_AT_ONCE));
    },
  });
  const saidOfUntaken = untaken && untakenSaid(untaken.versions);
  return shownOf<Banner>(
    {
      environments: environments.map(({ notice, name, machine }) =>
        machine === undefined
          ? bannerOf(notice, { icon: <UnplugIcon aria-hidden className="size-3 shrink-0" /> })
          : bannerOf(notice, {
              icon: <StateIcon machine={machine} />,
              marks: (
                <EnvironmentMenu
                  machine={machine}
                  render={
                    <Button
                      size="icon-xs"
                      variant="ghost-muted"
                      aria-label={`What to do with ${name}`}
                      title="What to do"
                    />
                  }
                >
                  <EllipsisIcon />
                </EnvironmentMenu>
              ),
            }),
      ),
      hosts: hosts.map(({ notice, name, place }) =>
        bannerOf(notice, {
          actions: place === undefined ? <TrustButton name={name} /> : <TrustEquipment place={place} />,
        }),
      ),
      gone: gone && bannerOf(gone, gone.acts === undefined ? { actions: <AddPlugin /> } : {}),
      off: off && bannerOf(off),
      failed: bannerOf(failed),
      troubles: bannersOf([...troubles, ...ofNotices.troubles]),
      turn: turn && bannerOf(turn),
      heldBack: heldBack && bannerOf(heldBack),
      held: held && bannerOf(held),
      untaken: untaken &&
        saidOfUntaken && { id: "untaken", ...saidOfUntaken, icon: <HistoryIcon />, actions: untaken.leads },
      offer: offer && bannerOf(offer),
      asked: unseen && bannerOf(askedNotice(unseen.of, { actions, goTo: unseen.goTo })),
    },
    { state, isOurs, isResuming: ofNotices.isResuming },
  );
}
