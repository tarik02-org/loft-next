import { useDesktop } from "#/host/useDesktop.ts";

/** Whether the person is to be told of a newer version of the desktop app that this page is open in. */
export const useHasNewerApp = (): boolean => {
  const app = useDesktop()?.app;
  return app !== undefined && app.newer !== null && app.mode === "tell" && app.step === null;
};
