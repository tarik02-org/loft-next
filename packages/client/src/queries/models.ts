import { KEYS } from "#/connection/keys.ts";
import { loft } from "#/connection/rpc.ts";
import { useChange } from "#/queries/change.ts";
import { toldBy } from "#/queries/followChanges.ts";
import type { EngineInfo } from "@loft/domain/Engine";
import type { ImageModel } from "@loft/domain/imageModels";
import type { SpeechModel } from "@loft/domain/speechModels";
import type * as Profile from "@loft/domain/Profile";
import type { HealthKey } from "@loft/domain/ProviderHealth";
import type * as Provider from "@loft/domain/Provider";
import type { TurnLimits } from "@loft/domain/TurnSlot";
import { ask } from "@loft/plugin/host/ask";
import { useQuery } from "@tanstack/react-query";

export const useProviderHealth = () =>
  useQuery({
    queryKey: KEYS.providerHealth,
    queryFn: () => ask(loft["providers.health"]()),
    refetchInterval: 3000,
  });

export const useResetHealth = () =>
  useChange((key: HealthKey) => loft["providers.resetHealth"](key), { reads: [KEYS.providerHealth] });

export const useSaveProvider = () =>
  useChange(
    (provider: Provider.SaveProvider & { readonly name: Provider.ProviderName }) => loft["providers.save"](provider),
    { reads: [KEYS.providers, KEYS.models, KEYS.secrets] },
  );

/** What can make images, whether it may be used somewhere or not. */
export const useImageModels = () =>
  useQuery({ ...toldBy([...KEYS.models, "images"]), queryFn: () => ask(loft["providers.imageModels"]()) }).data ??
  NO_IMAGE_MODELS;

const NO_IMAGE_MODELS: ReadonlyArray<ImageModel> = [];

/** What can write down speech, whether it may be used somewhere or not. */
export const useSpeechModels = () =>
  useQuery({ ...toldBy([...KEYS.models, "speech"]), queryFn: () => ask(loft["speech.models"]()) }).data ??
  NO_SPEECH_MODELS;

const NO_SPEECH_MODELS: ReadonlyArray<SpeechModel> = [];

/** Services that are well known, to begin with. */
export const useProviderPresets = () =>
  useQuery({ ...toldBy([...KEYS.providers, "presets"]), queryFn: () => ask(loft["providers.presets"]()) }).data ??
  NO_PRESETS;

/** How providers look, by their names. A page does not wait for it: until it is there, they have their letters. */
export const useProviderMarks = () =>
  useQuery({ ...toldBy([...KEYS.providers, "marks"]), queryFn: () => ask(loft["providers.marks"]()) }).data ?? NO_MARKS;

const NO_MARKS: ReadonlyArray<Provider.MarkedProvider> = [];

export const useSetProviderMark = () =>
  useChange(
    (marked: { readonly name: Provider.Provider["name"]; readonly mark: Provider.ProviderMark | null }) =>
      loft["providers.setMark"](marked),
    { reads: [KEYS.providers] },
  );

export const useSetProviderZones = () =>
  useChange((placed: Pick<Provider.MarkedProvider, "name" | "zones">) => loft["providers.setZones"](placed), {
    reads: [KEYS.providers, KEYS.models],
  });

export const useSetTurnLimits = () =>
  useChange(
    (limited: { readonly name: Provider.MarkedProvider["name"]; readonly limits: TurnLimits }) =>
      loft["providers.setTurnLimits"](limited),
    { reads: [KEYS.providers] },
  );

const NO_PRESETS: ReadonlyArray<Provider.ProviderPreset> = [];

export const useCheckProvider = () =>
  useChange((name: Provider.ProviderName) => loft["providers.check"]({ name }), {
    reads: [KEYS.providers, KEYS.models],
  });

export const useSaveModels = (name: Provider.ProviderName) =>
  useChange((models: ReadonlyArray<Provider.SaveModel>) => loft["providers.saveModels"]({ name, models }), {
    reads: [KEYS.providers, KEYS.models],
  });

export const useAddModel = (name: Provider.ProviderName) =>
  useChange((id: string) => loft["providers.addModel"]({ name, id }), { reads: [KEYS.providers, KEYS.models] });

export const useRemoveModel = (name: Provider.ProviderName) =>
  useChange((id: string) => loft["providers.removeModel"]({ name, id }), { reads: [KEYS.providers, KEYS.models] });

export const useRemoveProvider = () =>
  useChange((name: Provider.ProviderName) => loft["providers.remove"]({ name }), {
    reads: [KEYS.providers, KEYS.models, KEYS.secrets],
  });

/** What can run agents now, with a form for what can be set of each. */
export const useEngines = () =>
  useQuery({ ...toldBy([...KEYS.models, "engines"]), queryFn: () => ask(loft["profiles.engines"]()) }).data ??
  NO_ENGINES;

const NO_ENGINES: ReadonlyArray<EngineInfo> = [];

export const useSaveProfile = () =>
  useChange(
    ({ id, ...profile }: Profile.SaveAnyProfile & { readonly id?: Profile.ProfileId | undefined }) =>
      id === undefined ? loft["profiles.create"]({ profile }) : loft["profiles.update"]({ profileId: id, profile }),
    { reads: [KEYS.profiles] },
  );

export const useRemoveProfile = () =>
  useChange((profileId: Profile.ProfileId) => loft["profiles.remove"]({ profileId }), { reads: [KEYS.profiles] });
