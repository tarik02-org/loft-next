import { useHarnesses, useModels, useProviders } from "@loft/client/queries/lists";

/** Whether what was added is of use already. Why it is not, its page says. */
export function BusyWithModels() {
  const hasModels = useModels().length > 0;
  const hasProviders = [useProviders(), useHarnesses()].some(({ length }) => length > 0);
  if (hasModels) {
    return "Your models are ready. Choose Next to go on.";
  }
  return hasProviders
    ? "No model can be used yet. This page says what is missing. You can also choose Next and come back to it later."
    : "Save a provider to get its models, or choose Next to go on without one.";
}
