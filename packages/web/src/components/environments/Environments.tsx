import { isSandbox } from "@loft/client/equipment/sandboxes";
import { ENVIRONMENTS } from "@loft/domain/TurnedOff";
import { useTurnedOff } from "@loft/plugin/kit/TurnedOff";
import { computerState, updateWord } from "@loft/client/equipment/computers";
import { UpdateButton } from "#/components/environments/ComputerUpdate.tsx";
import { SPOTS } from "#/components/onboarding/spots.ts";
import { ComputerDialog } from "#/components/environments/ComputerDialog.tsx";
import { ENV, refOf } from "@loft/domain/Equipment";
import type { Environment, Target } from "@loft/domain/Environment";
import { zonesInRow } from "@loft/domain/Zones";
import { ConfirmDialog, DialogPresence } from "@loft/ui/dialogs";
import { State } from "@loft/ui/notes";
import { SettingsRow } from "@loft/ui/settingsLayout";
import { Things } from "@loft/ui/Things";
import { useNow } from "@loft/ui/useNow";
import { BoxesIcon, KeyRoundIcon, LaptopIcon, PencilIcon, ServerIcon, ShieldQuestionIcon } from "lucide-react";
import * as Plural from "@loft/utils/Plural";
import * as PosixPath from "@loft/utils/PosixPath";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { environmentIn } from "@loft/client/equipment/environments";
import { useComputers, useEnvironments, useMachines } from "@loft/client/queries/lists";
import { useEquipmentLists } from "@loft/client/queries/together";
import { useNewKey } from "@loft/client/queries/computers";
import { useRemoveEnvironment, useVisits } from "@loft/client/queries/environments";
import { useLinksTo } from "@loft/client/queries/files";
import { EnvironmentDialog } from "#/components/environments/EnvironmentDialog.tsx";
import { NewEnvironmentDialog } from "#/components/environments/NewEnvironmentDialog.tsx";
import { usePlaceEntries } from "@loft/plugin/web/Entries";
import { wayEntries } from "#/components/environments/newWays.ts";
import type { NewWay } from "#/components/environments/newWays.ts";
import { ThisComputer } from "#/components/environments/ThisComputer.tsx";
import { useThisComputer } from "#/components/environments/useThisComputer.ts";
import { WaitingComputers } from "#/components/environments/WaitingComputers.tsx";
import { TrustDialog } from "#/components/environments/Trust.tsx";
import { useNewSandboxes } from "#/components/environments/Sandboxes.tsx";
import { useShownSandboxes } from "#/components/environments/useSandboxes.ts";
import { toSettings } from "#/components/frame/SettingsLink.tsx";
import type { OwnPage } from "#/components/frame/page.ts";
import { thingsOf } from "#/components/frame/page.ts";
import { whereOf } from "@loft/client/equipment/equipment";
import { describeVisits, linksGo } from "@loft/client/equipment/machines";
import { VitalsContext, VitalsLine } from "@loft/plugin/kit/Vitals";
import { useVitals } from "#/components/environments/useVitals.ts";
import { isShownIn } from "@loft/client/projects/zoneOfPlace";
import { useShownZone } from "@loft/client/finding/shownZone";

const addressOf = (target: Target): string => {
  switch (target._tag) {
    case "Ssh":
      return [
        `${target.user === undefined ? "" : `${target.user}@`}${target.host}`,
        ...(target.via === undefined ? [] : [`through ${target.via.map(({ name }) => name).join(", ")}`]),
      ].join(" ");
    case "Local":
      return "";
    case "Made":
      return "Sandbox";
    case "Computer":
      return "Loft Link";
  }
};

function RemoveEnvironmentDialog({
  environment: { id, name, target },
  onClose,
}: {
  readonly environment: Environment;
  readonly onClose: () => void;
}) {
  const remove = useRemoveEnvironment();
  const links = useLinksTo(id);
  return (
    <ConfirmDialog
      title={`Remove ${name}?`}
      description={`Threads can no longer work there. ${target._tag === "Computer" ? "Running commands stop, and Loft Link is removed from the computer. Its folders stay as they are." : "Nothing changes on the server itself."}${linksGo(links)}`}
      action="Remove"
      onConfirm={() => remove.mutateAsync(id)}
      onClose={onClose}
    />
  );
}

function NewKeyDialog({ environment, onClose }: { readonly environment: Environment; readonly onClose: () => void }) {
  const newKey = useNewKey();
  return (
    <ConfirmDialog
      title={`Give ${environment.name} a new key?`}
      description="The computer uses it to connect to Loft, and the old key stops working. If someone else may have a copy of the old key, remove the computer and add it again instead."
      action="New key"
      onConfirm={() => newKey.mutateAsync(environment.id)}
      onClose={onClose}
    />
  );
}

/** Leads to the page that has them all. */
function ToSandboxes({ count }: { readonly count: number }) {
  const navigate = useNavigate();
  return (
    <SettingsRow
      id={null}
      icon={BoxesIcon}
      title={Plural.count(count, "sandbox", "sandboxes")}
      onOpen={() => {
        void navigate({ to: "/sandboxes", search: toSettings(undefined) });
      }}
    />
  );
}

/** What a person added. Those that Loft made from templates have a page of their own. */
function Environments() {
  const lists = {
    ...useEquipmentLists(),
    machines: useMachines(),
    computers: useComputers(),
  };
  const { environments, zones } = lists;
  const now = useNow();
  const [trusting, setTrusting] = useState<Environment>();
  const [changing, setChanging] = useState<Environment>();
  const [renewing, setRenewing] = useState<Environment>();
  const [adding, setAdding] = useState<NewWay>();
  const zone = useShownZone();
  const newSandboxes = useNewSandboxes();
  const sandboxes = useShownSandboxes().length;
  const computerOf = ({ id }: Environment) => environmentIn(lists, id).computer;

  const here = useThisComputer();
  const { entry: turning } = useTurnedOff(ENVIRONMENTS);
  const vitals = useVitals();
  const visits = useVisits();
  const placeEntries = usePlaceEntries();
  const reachedBy = (environment: Environment): ReadonlyArray<string> => {
    const computer = computerOf(environment);
    const folders = (computer?.rules?.folders ?? []).filter(({ access }) => access !== "none");
    const isHere = computer !== undefined && computer.key === here?.key;
    return [
      ...(isHere ? ["This computer"] : []),
      // In the place of what it is anyway, so that the row does not become longer by it.
      (computer === undefined ? "" : updateWord(computer)) || (isHere ? "" : addressOf(environment.target)),
      folders.map(({ path }) => PosixPath.name(path.replaceAll("\\", "/"))).join(", "),
    ];
  };
  const stateOf = (environment: Environment) => {
    const computer = computerOf(environment);
    if (computer !== undefined) {
      const { word, tone } = computerState(computer, now);
      return (
        <>
          <UpdateButton computer={computer} />
          <State tone={tone}>{word}</State>
        </>
      );
    }
    return environment.isTurnedOff === true && <State tone="quiet">Turned off</State>;
  };
  return (
    <VitalsContext value={vitals}>
      <WaitingComputers />
      <Things
        ref={SPOTS.environments.ref}
        compact
        id={null}
        title="Environments"
        description="Where agents run commands and find files."
        learnMore="Your servers and computers, and sandboxes that Loft makes from templates. A sandbox sleeps when nothing runs in it, and wakes for the next command."
        first={<ThisComputer />}
        last={sandboxes > 0 && <ToSandboxes count={sandboxes} />}
        empty={sandboxes > 0 ? "No servers or computers yet." : "No environments yet."}
        // Once there are sandboxes, others are made beside these.
        ways={[...(sandboxes === 0 ? newSandboxes : []), "separator", ...wayEntries(setAdding)]}
        things={environments.filter((one) => isShownIn(zone, one.zones) && !isSandbox(one))}
        keyOf={({ id }) => id}
        nameOf={({ name }) => name}
        detail={(environment) =>
          [
            ...reachedBy(environment),
            ...whereOf(lists, refOf(ENV, environment.name)),
            ...zonesInRow(environment.zones, zones),
            describeVisits(visits, environment),
          ]
            .filter((part) => part !== "")
            .join(" · ")
        }
        wordsOf={({ name }) => refOf(ENV, name)}
        iconOf={({ target }) => (target._tag === "Computer" ? LaptopIcon : ServerIcon)}
        state={(environment) => (
          <>
            {stateOf(environment)}
            <VitalsLine of={environment.isTurnedOff === true ? undefined : environment.id} />
          </>
        )}
        entries={(environment) => [
          environment.target._tag === "Computer" && {
            label: "Change…",
            icon: PencilIcon,
            onSelect: () => {
              setChanging(environment);
            },
          },
          computerOf(environment)?.state === "Connected" && {
            label: "New key…",
            icon: KeyRoundIcon,
            onSelect: () => {
              setRenewing(environment);
            },
          },
          environment.target._tag === "Ssh" &&
            // The key of one that follows a host is looked at there.
            environment.target.follows === undefined &&
            environment.isTurnedOff !== true && {
              label: "Check key and connection…",
              icon: ShieldQuestionIcon,
              onSelect: () => {
                setTrusting(environment);
              },
            },
          ...placeEntries({ environment }),
          // A computer has a rest of its own: it is paused.
          environment.target._tag === "Ssh" && turning(environment.id),
        ]}
        opens={({ target }) => (target._tag === "Computer" ? "look" : "change")}
        isLasting={({ target, isTurnedOff }) => target._tag === "Local" && isTurnedOff !== true}
        dialog={(environment, onClose) => {
          const computer = environment === undefined ? undefined : computerOf(environment);
          return environment !== undefined && computer !== undefined ? (
            <ComputerDialog environment={environment} computer={computer} onClose={onClose} />
          ) : (
            <EnvironmentDialog {...(environment === undefined ? {} : { environment })} onClose={onClose} />
          );
        }}
        removal={(environment, onClose) => <RemoveEnvironmentDialog environment={environment} onClose={onClose} />}
      />
      <DialogPresence>
        {adding === undefined ? undefined : (
          <NewEnvironmentDialog
            way={adding}
            zoneId={zone?.id}
            onClose={() => {
              setAdding(undefined);
            }}
          />
        )}
      </DialogPresence>
      <DialogPresence>
        {renewing === undefined ? undefined : (
          <NewKeyDialog
            environment={renewing}
            onClose={() => {
              setRenewing(undefined);
            }}
          />
        )}
      </DialogPresence>
      <DialogPresence>
        {changing === undefined ? undefined : (
          <EnvironmentDialog
            environment={changing}
            onClose={() => {
              setChanging(undefined);
            }}
          />
        )}
      </DialogPresence>
      <DialogPresence>
        {trusting === undefined ? undefined : (
          <TrustDialog
            environment={trusting}
            onClose={() => {
              setTrusting(undefined);
            }}
          />
        )}
      </DialogPresence>
    </VitalsContext>
  );
}

export const environmentsPage: OwnPage = {
  name: ENVIRONMENTS,
  title: "Environments",
  icon: ServerIcon,
  words: "ssh server host machine computer remote key port connection sandbox",
  Things: thingsOf(useEnvironments, (environments) =>
    environments
      .filter((one) => !isSandbox(one))
      .map(({ id, name, target }) => ({
        key: id,
        title: name,
        words: `${refOf(ENV, name)} ${addressOf(target)}`,
      })),
  ),
  body: Environments,
};
