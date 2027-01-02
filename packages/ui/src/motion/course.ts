import * as Record from "effect/Record";

/** Numbers by which something is drawn, by their names. */
export type Values<Name extends string> = Record.ReadonlyRecord<Name, number>;

/** The way of something to its place, which another element may go on from, also from the middle of it. */
export interface Course<Name extends string> {
  /** Nothing before it was anywhere. */
  readonly now: () => Values<Name> | undefined;
  readonly isGoing: () => boolean;
  /** The animation is what takes it there. Without one it is there already. */
  readonly go: (to: Values<Name>, by?: Animation) => void;
}

export function makeCourse<Name extends string>(): Course<Name> {
  let read: (() => Values<Name>) | undefined;
  let clock: Animation | undefined;
  const isGoing = () => clock?.playState === "running";
  return {
    now: () => read?.(),
    isGoing,
    go: (to, by) => {
      const from = read?.() ?? to;
      clock = by;
      read = () => {
        const part = isGoing() ? (by?.effect?.getComputedTiming().progress ?? 1) : 1;
        return Record.map(to, (end, name) => from[name] + (end - from[name]) * part);
      };
    },
  };
}
