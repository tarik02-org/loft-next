import * as Effect from "effect/Effect";

/** Something that a tour points at, wherever it is drawn. */
export interface Spot {
  /** Of the element that is meant. */
  readonly ref: (element: HTMLElement | null) => (() => void) | undefined;
  /** The one that a person can see now: a project that is only kept has such a one too. */
  readonly find: () => HTMLElement | undefined;
  /** Whether there is one, also where nobody sees it. */
  readonly isDrawn: () => boolean;
  /** Ends as soon as there is one, for what may be gone again before anybody looks. */
  readonly comes: Effect.Effect<void>;
}

function makeSpot(): Spot {
  const marked = new Set<HTMLElement>();
  const waiting = new Set<() => void>();
  return {
    ref: (element) => {
      if (element === null) {
        return undefined;
      }
      marked.add(element);
      for (const tell of waiting) {
        tell();
      }
      return () => {
        marked.delete(element);
      };
    },
    find: () => [...marked].find((one) => one.checkVisibility({ visibilityProperty: true })),
    isDrawn: () => marked.size > 0,
    comes: Effect.callback((resume) => {
      const tell = () => {
        resume(Effect.void);
      };
      waiting.add(tell);
      return Effect.sync(() => {
        waiting.delete(tell);
      });
    }),
  };
}

/** All of them. `onboarding*.page.test.ts` and `lookAround*.page.test.ts` go to each that a tour needs. */
export const SPOTS = {
  providers: makeSpot(),
  environments: makeSpot(),
  connections: makeSpot(),
  passkeys: makeSpot(),
  composer: makeSpot(),
  /** The sidebar, or what is open on the first page of a phone. */
  threads: makeSpot(),
  newThread: makeSpot(),
  newTab: makeSpot(),
  filesTab: makeSpot(),
  /** What a message is for, with how far the agent goes. */
  model: makeSpot(),
  search: makeSpot(),
  searchField: makeSpot(),
  settings: makeSpot(),
};
