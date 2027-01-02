import { useRemoveHarness } from "@loft/client/queries/harnesses";
import { useEnvironments, useHarnesses, useProviders, useZones } from "@loft/client/queries/lists";
import type { Harness } from "@loft/domain/Harness";
import { modelIdOf } from "@loft/domain/Model";
import { PROVIDERS } from "@loft/domain/TurnedOff";
import { GivenProviderName, ProviderName } from "@loft/domain/Provider";
import type { MarkedProvider, Provider, ProviderCheck } from "@loft/domain/Provider";
import { isIn, zonesInRow } from "@loft/domain/Zones";
import { HEALTH, PAGES } from "@loft/domain/settingsPages";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { useView } from "@loft/plugin/client/view";
import { useTurnedOff } from "@loft/plugin/kit/TurnedOff";
import { useZonesField } from "@loft/plugin/kit/ZonesField";
import { ShownThing } from "@loft/ui/ShownThing";
import { Things } from "@loft/ui/Things";
import { Button } from "@loft/ui/button";
import { useClosedByBack } from "@loft/ui/closing";
import { useIsPhone } from "@loft/ui/useIsPhone";
import { DialogPresence, FormDialog, ViewDialog } from "@loft/ui/dialogs";
import { Note, State } from "@loft/ui/notes";
import { SettingsSection } from "@loft/ui/settingsLayout";
import { useIsSearched } from "@loft/ui/settingsSearch";
import { useLeave } from "@loft/ui/unsaved";
import { Spinner } from "@loft/ui/spinner";
import * as Schema from "effect/Schema";
import {
  ArrowLeftIcon,
  BotIcon,
  HourglassIcon,
  ImageIcon,
  InfoIcon,
  PencilIcon,
  RefreshCwIcon,
  ShieldIcon,
} from "lucide-react";
import { useContext, useLayoutEffect, useState } from "react";

import { useOpenSettings } from "#/components/frame/SettingsLink.tsx";
import { SPOTS } from "#/components/onboarding/spots.ts";
import { thingsOf } from "#/components/frame/page.ts";
import type { OwnPage } from "#/components/frame/page.ts";
import { ProviderMark } from "#/components/models/marks.tsx";
import {
  HarnessPage,
  HarnessStanding,
  TurnedOff,
  useHarnessDetail,
} from "#/components/settings/providers/HarnessPage.tsx";
import { MarkDialog } from "#/components/settings/providers/MarkDialog.tsx";
import { FoundModels, ModelList } from "#/components/settings/providers/ModelList.tsx";
import { ProviderHealth } from "#/components/settings/providers/ProviderHealth.tsx";
import { ProviderDialog } from "#/components/settings/providers/ProviderDialog.tsx";
import { limitsInShort, TurnLimitsDialog } from "#/components/settings/providers/TurnLimitsDialog.tsx";
import { useZonesOfProviders } from "#/components/settings/providers/zonesOfProviders.ts";
import { useProviderEntries } from "#/components/settings/providers/useProviderEntries.tsx";
import { usePlaceSettings } from "#/components/settings/place.tsx";
import { PROTOCOLS, nameOf } from "@loft/client/models/providerModels";
import {
  useCheckProvider,
  useProviderMarks,
  useRemoveProvider,
  useSetProviderZones,
} from "@loft/client/queries/models";

const Shown = Schema.NullOr(GivenProviderName);

const detailOf = ({ baseUrl, protocol, variable }: Provider) =>
  [
    baseUrl,
    ...(protocol === null ? [] : [PROTOCOLS[protocol]]),
    ...(variable === null ? [] : [`Key from ${variable}`]),
  ].join(" · ");

const isProviderName = Schema.is(ProviderName);
/** One from elsewhere may have a name that none can be saved with. */
const canBeSaved = ({ name, variable }: Provider) => variable === null && isProviderName(name);

const Broken = ({ provider }: { readonly provider: Provider }) => (
  <Note tone="bad">
    This provider's settings can't be read, so its models aren't used.{" "}
    {canBeSaved(provider) ? "Save it again, or remove it." : "Remove it, and add it under another name."}
  </Note>
);

function Offered({ provider: { models, isBroken } }: { readonly provider: Provider }) {
  if (isBroken === true) {
    return <State tone="bad">Unreadable</State>;
  }
  const count = models.filter(({ isOffered }) => isOffered).length;
  return (
    <State tone={count === 0 ? "quiet" : "good"}>
      <span className="tabular-nums">
        {count} of {models.length} models
      </span>
    </State>
  );
}

/** Whoever answers for models: a service, or a program that somebody has signed in to. */
type One = { readonly name: Provider["name"]; readonly service?: Provider; readonly harness?: Harness };

/** Whether threads of the zone that the page is shown for may use one. The search finds all of them. */
function useIsUsableHere() {
  const {
    zoneId,
    there: { providers },
  } = usePlaceSettings();
  const isSearched = useIsSearched();
  const zonesOf = useZonesOfProviders();
  return (name: string) =>
    zoneId === undefined || isSearched || (isIn(zonesOf(name), zoneId) && (providers.get(name)?.value ?? true));
}

/** The services that answer for models, or the models of one of them. */
function Providers() {
  const services = useProviders();
  const harnesses = useHarnesses();
  const environments = useEnvironments();
  const isUsableHere = useIsUsableHere();
  const providers: ReadonlyArray<One> = [
    ...services.map((service) => ({ name: service.name, service })),
    ...harnesses.map((harness) => ({ name: harness.name, harness })),
  ]
    .filter(({ name }) => isUsableHere(name))
    .toSorted((one, other) => one.name.localeCompare(other.name));
  const detailOfHarness = useHarnessDetail();
  const removeHarness = useRemoveHarness();
  const [shown, setShown] = useView("settings/provider", Shown, null);
  const { id: cameFor, visit } = useContext(ShownThing);
  const [firstVisit] = useState(visit);
  /** Which visit was for a model whose list the person has left since. */
  const [left, setLeft] = useState<number>();
  const { ask, dialog: checkDialog } = useCheck();
  const remove = useRemoveProvider();
  const [changing, setChanging] = useState<Provider>();
  const marks = useProviderMarks();
  const [marking, setMarking] = useState<ProviderName>();
  const marked = marks.find(({ name }) => name === marking);
  const zones = useZones();
  const zonesOf = useZonesOfProviders();
  const [placing, setPlacing] = useState<ProviderName>();
  const placed = marks.find(({ name }) => name === placing);
  const [limiting, setLimiting] = useState<ProviderName>();
  const limited = marks.find(({ name }) => name === limiting);
  // Whoever came to see something sees that, and not what they looked at last.
  const wanted =
    cameFor === undefined || left === visit
      ? shown
      : (providers.find(({ name }) => cameFor.startsWith(modelIdOf(name, "")))?.name ?? null);
  // Whoever goes to this page while they are on it wants the list.
  const isCalledAgain = cameFor === undefined && visit !== firstVisit && left !== visit;
  useLayoutEffect(() => {
    if (isCalledAgain) {
      setShown(null);
    }
  }, [isCalledAgain, setShown]);
  const { service: provider, harness } = providers.find(({ name }) => name === wanted) ?? {};
  const leave = useLeave();
  const show = (name: ProviderName | null) => {
    leave(() => {
      setLeft(visit);
      setShown(name);
    });
  };
  const isSearched = useIsSearched();
  const openSettings = useOpenSettings();
  const { isOff, entry: turning } = useTurnedOff(PROVIDERS);
  const { entriesOf, dialog: pluginDialog } = useProviderEntries();
  if (harness !== undefined && !isSearched) {
    return (
      <HarnessPage
        key={harness.name}
        harness={harness}
        onBack={() => {
          show(null);
        }}
      />
    );
  }
  if (provider !== undefined && !isSearched) {
    return (
      <ProviderModels
        provider={provider}
        onBack={() => {
          show(null);
        }}
      />
    );
  }
  return (
    <>
      <Things
        ref={SPOTS.providers.ref}
        id={null}
        title="Providers"
        description="Where models come from, with an API key or your own account."
        empty={services.length + harnesses.length === 0 ? "No providers yet." : "No providers in this zone."}
        things={providers}
        keyOf={({ name }) => name}
        nameOf={({ name }) => name}
        detail={({ name, service, harness: program }) =>
          [
            service === undefined ? (program === undefined ? "" : detailOfHarness(program)) : detailOf(service),
            ...zonesInRow(zonesOf(name), zones),
            limitsInShort(marks.find((one) => one.name === name)?.turnLimits),
          ]
            .filter((one) => one !== "")
            .join(" · ")
        }
        markOf={({ name }) => <ProviderMark provider={name} />}
        state={({ name, service, harness: program }) =>
          isOff(name) ? (
            <TurnedOff />
          ) : service === undefined ? (
            program !== undefined && <HarnessStanding harness={program} />
          ) : (
            <Offered provider={service} />
          )
        }
        onOpen={({ name }) => {
          show(name);
        }}
        entries={({ name, service: one }) => [
          one !== undefined &&
            (one.variable !== null || canBeSaved(one)) && {
              label: one.variable === null ? "Change…" : "Where it comes from…",
              icon: one.variable === null ? PencilIcon : InfoIcon,
              onSelect: () => {
                setChanging(one);
              },
            },
          {
            label: "Icon…",
            icon: ImageIcon,
            onSelect: () => {
              setMarking(name);
            },
          },
          zones.length > 1 && {
            label: "Zones…",
            icon: ShieldIcon,
            onSelect: () => {
              setPlacing(name);
            },
          },
          {
            label: "Limits…",
            icon: HourglassIcon,
            onSelect: () => {
              setLimiting(name);
            },
          },
          one !== undefined &&
            one.isBroken !== true && {
              label: "Check",
              icon: RefreshCwIcon,
              detail: "Lists its models and sends a test message",
              onSelect: () => {
                ask(one.name);
              },
            },
          ...(one === undefined ? [] : entriesOf(one)),
          turning(name),
        ]}
        more={({ service: one }) =>
          one?.isBroken === true && (
            <div className="pt-1.5">
              <Broken provider={one} />
            </div>
          )
        }
        dialog={(_one, onClose) => <ProviderDialog onSaved={show} onClose={onClose} />}
        warning={({ service, harness: program }) =>
          [
            "Threads that use its models will need another one.",
            ...(service?.ownsKey === true ? ["Its key is deleted too, unless something else uses it."] : []),
            ...(program === undefined
              ? []
              : [
                  `You stay signed in on ${environments.find(({ id }) => id === program.environmentId)?.name ?? "its server"}: ${program.folder} is kept.`,
                ]),
          ].join(" ")
        }
        isLasting={({ service }) => service !== undefined && service.variable !== null}
        onRemove={({ name, harness: program }) =>
          program === undefined ? remove.mutateAsync(name) : removeHarness.mutateAsync(name)
        }
      />
      <ProviderHealth isShown={isUsableHere} />
      {services.map((one) => (
        <FoundModels
          key={one.name}
          provider={one}
          keyOf={(model) => modelIdOf(one.name, model)}
          onOpen={() => {
            openSettings(providersPage.name, modelIdOf(one.name, ""));
          }}
        />
      ))}
      {checkDialog}
      {pluginDialog}
      <DialogPresence>
        {marked === undefined ? undefined : (
          <MarkDialog
            provider={marked}
            onClose={() => {
              setMarking(undefined);
            }}
          />
        )}
      </DialogPresence>
      <DialogPresence>
        {placed === undefined ? undefined : (
          <ZonesOfProvider
            provider={placed}
            onClose={() => {
              setPlacing(undefined);
            }}
          />
        )}
      </DialogPresence>
      <DialogPresence>
        {limited === undefined ? undefined : (
          <TurnLimitsDialog
            provider={limited}
            onClose={() => {
              setLimiting(undefined);
            }}
          />
        )}
      </DialogPresence>
      <DialogPresence>
        {changing === undefined ? undefined : (
          <ChangeProvider
            provider={changing}
            onClose={() => {
              setChanging(undefined);
            }}
          />
        )}
      </DialogPresence>
    </>
  );
}

interface ZonesOfProviderProps {
  readonly provider: MarkedProvider;
  readonly onClose: () => void;
}

/** Asks for which zones a provider is, whatever it is. */
function ZonesOfProvider({ provider: { name, zones }, onClose }: ZonesOfProviderProps) {
  const { zones: chosen, field } = useZonesField({ of: "use", first: zones });
  const save = useSetProviderZones();
  return (
    <FormDialog title={name} action="Save" onClose={onClose} onSubmit={() => save.mutateAsync({ name, zones: chosen })}>
      {field}
    </FormDialog>
  );
}

interface ChangeProviderProps {
  readonly provider: Provider;
  readonly onClose: () => void;
}

const ChangeProvider = ({ provider, onClose }: ChangeProviderProps) =>
  provider.variable === null ? (
    <ProviderDialog provider={provider} onClose={onClose} />
  ) : (
    <FromVariable provider={provider} variable={provider.variable} onClose={onClose} />
  );

/** What came of a check, in words. */
const Result = ({ check: { listed, problem, probes } }: { readonly check: ProviderCheck }) => (
  <div role="status" aria-label="What the check found" className="grid gap-1">
    {problem === null ? (
      <Note tone="good">
        {listed === null ? "It has no list of models, which is fine." : `It lists ${listed} models.`}
      </Note>
    ) : (
      <Note tone="bad">This provider can't be used: {problem}.</Note>
    )}
    {probes.map(({ model, protocol, problem: wrong }) => (
      <Note key={protocol} tone={wrong === null ? "good" : "bad"}>
        {PROTOCOLS[protocol]}: {wrong === null ? `${model} answers.` : `asked for ${model}, ${wrong}.`}
      </Note>
    ))}
  </div>
);

/** Asks a provider how it does. A dialog waits for the answer, and says it. */
function useCheck() {
  const check = useCheckProvider();
  const [name, setName] = useState<ProviderName>();
  return {
    ask: (asked: ProviderName) => {
      setName(asked);
      check.mutate(asked, { failed: SHOWN_HERE });
    },
    dialog: (
      <DialogPresence>
        {name === undefined ? undefined : (
          <ViewDialog
            title={`Check of ${name}`}
            className="min-h-20 content-start"
            closing="Close"
            error={check.error}
            onClose={() => {
              setName(undefined);
            }}
          >
            {check.isPending ? (
              <Spinner tone="muted" aria-label="Checking" />
            ) : (
              check.data !== undefined && <Result check={check.data} />
            )}
          </ViewDialog>
        )}
      </DialogPresence>
    ),
  };
}

interface ProviderModelsProps {
  readonly provider: Provider;
  readonly onBack: () => void;
}

function ProviderModels({ provider, onBack }: ProviderModelsProps) {
  const { isOff } = useTurnedOff(PROVIDERS);
  const { ask, dialog: checkDialog } = useCheck();
  const [editing, setEditing] = useState(false);
  // The way back of a phone goes to the others first, as this has no address.
  useClosedByBack(useIsPhone(), onBack);
  return (
    <>
      <span hidden data-alone="" />
      <Button size="xs" variant="ghost-muted" className="-mb-5 ms-1 self-start max-md:hidden" onClick={onBack}>
        <ArrowLeftIcon />
        All providers
      </Button>
      <SettingsSection
        id={provider.name}
        title={provider.name}
        description={detailOf(provider)}
        action={
          <>
            {isOff(provider.name) && <TurnedOff />}
            {provider.isBroken !== true && (
              <Button
                size="xs"
                variant="outline"
                onClick={() => {
                  ask(provider.name);
                }}
              >
                <RefreshCwIcon />
                Check
              </Button>
            )}
            {(provider.variable !== null || canBeSaved(provider)) && (
              <Button
                size="xs"
                variant="outline"
                onClick={() => {
                  setEditing(true);
                }}
              >
                {provider.variable === null ? "Change…" : "Where it comes from…"}
              </Button>
            )}
          </>
        }
      >
        {provider.isBroken === true ? (
          <div className="px-3 py-3 sm:px-4">
            <Broken provider={provider} />
          </div>
        ) : (
          <ModelList key={provider.name} provider={provider} keyOf={(model) => modelIdOf(provider.name, model)} />
        )}
      </SettingsSection>
      {checkDialog}
      <DialogPresence>
        {editing ? (
          <ChangeProvider
            provider={provider}
            onClose={() => {
              setEditing(false);
            }}
          />
        ) : undefined}
      </DialogPresence>
    </>
  );
}

interface FromVariableProps {
  readonly provider: Provider;
  readonly variable: string;
  readonly onClose: () => void;
}

const FromVariable = ({ provider, variable, onClose }: FromVariableProps) => (
  <ViewDialog
    title={provider.name}
    description={`Loft's server was started with ${variable}, and this provider is there for as long as that is set. To set it up here instead, add a provider with the same name.`}
    closing="Close"
    onClose={onClose}
  />
);

export const providersPage: OwnPage = {
  ...PAGES.apis,
  icon: BotIcon,
  Things: thingsOf(
    () => ({ providers: useProviders(), harnesses: useHarnesses() }),
    ({ providers, harnesses }) => [
      { key: HEALTH.providerHealth.id, title: HEALTH.providerHealth.title, words: HEALTH.providerHealth.words ?? "" },
      ...providers.flatMap((provider) => [
        { key: provider.name, title: provider.name, words: provider.baseUrl },
        ...provider.models.map((model) => ({
          key: modelIdOf(provider.name, model.id),
          title: nameOf(model),
          detail: provider.name,
          words: model.id,
        })),
      ]),
      ...harnesses.flatMap(({ name, kind, models }) => [
        { key: name, title: name, words: `${kind} sign in account plan` },
        ...models.map((model) => ({
          key: modelIdOf(name, model.id),
          title: model.name,
          detail: name,
          words: model.id,
        })),
      ]),
    ],
  ),
  isUsedInZones: true,
  body: Providers,
};
