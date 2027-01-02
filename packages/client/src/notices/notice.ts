import type { ThreadState } from "@loft/domain/Thread";

/** Something that a person can do about it. */
export interface Act {
  readonly label: string;
  /** What it is called where the label alone does not say it. */
  readonly name?: string | undefined;
  /** One of each at most: `first` is done most, `least` is put away without room for all, `settings` leads there. */
  readonly look: "first" | "other" | "least" | "settings";
  readonly isOff: boolean;
  /** Why it cannot be done now. */
  readonly problem?: string | undefined;
  readonly run: () => void;
}

/** Something that a person has to know or decide before they write on, in words: how it looks is up to each app. */
export interface Notice {
  readonly kind:
    | "allow"
    | "asked"
    | "computer"
    | "failed"
    | "gone"
    | "held"
    | "heldBack"
    | "host"
    | "limit"
    | "machine"
    | "off"
    | "offer"
    | "turn";
  readonly id: string;
  readonly tone: "plain" | "info" | "warning" | "error";
  readonly title: string;
  readonly detail?: string | undefined;
  /** All there is to it, where the detail says it in short. */
  readonly whole?: string | undefined;
  /** Whether it is what somebody else said, which one may want to pass on. */
  readonly isQuoted?: boolean;
  /** Set for what has happened while the person was here: heard at once, or in its turn. */
  readonly role?: "alert" | "status" | undefined;
  readonly acts?: ReadonlyArray<Act>;
  /** Set for one that leads elsewhere, and has nothing else to press. */
  readonly leads?: { readonly note?: string | undefined; readonly run: () => void } | undefined;
}

/** All that can be said above the message field of a thread, each as an app draws it. */
interface Told<Drawn> {
  readonly environments: ReadonlyArray<Drawn>;
  readonly hosts: ReadonlyArray<Drawn>;
  readonly gone: Drawn | undefined;
  readonly off: Drawn | undefined;
  readonly failed: Drawn | undefined;
  readonly troubles: ReadonlyArray<Drawn>;
  readonly turn: Drawn | undefined;
  readonly heldBack: Drawn | undefined;
  readonly held: Drawn | undefined;
  readonly untaken: Drawn | undefined;
  readonly offer: Drawn | undefined;
  readonly asked: Drawn | undefined;
}

interface Now {
  readonly state: ThreadState;
  /** It was not the model that failed: the agent was not run, or Loft broke. */
  readonly isOurs: boolean;
  readonly isResuming?: boolean;
}

/** Which of them are shown, in their order: the last one is next to the message field. */
export function shownOf<Drawn>(told: Told<Drawn>, { state, isOurs, isResuming }: Now): ReadonlyArray<Drawn> {
  // A turn that goes on comes to its end.
  const rested = <Of>(one: Of | undefined) => (state === "running" ? undefined : one);
  // That says why the agent does not go on. What a model answered is something else.
  const isSaid = isOurs && told.gone !== undefined;
  return [
    ...told.environments,
    ...told.hosts,
    told.gone,
    rested(told.off),
    (state === "failed" || isResuming) && !isSaid ? told.failed : undefined,
    ...told.troubles,
    told.turn,
    told.heldBack,
    isResuming ? told.held : rested(told.held),
    rested(told.untaken),
    told.offer,
    told.asked,
  ].filter((one) => one !== undefined);
}
