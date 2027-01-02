import { useAuthStatus } from "@loft/client/auth/entering";

/** Whether this Loft runs on the person's own computer. */
export const useIsLocalLoft = (): boolean => useAuthStatus().data?.isOwnComputer === true;
