let isByKey = false;

/** Whether the command that runs was asked for by its keys, which are down then. */
export const isRunByKey = (): boolean => isByKey;

export function runByKey(run: () => void): void {
  isByKey = true;
  try {
    run();
  } finally {
    isByKey = false;
  }
}
