import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

import { BUILT_IN_IDS, LevelId } from "./LevelId.ts";
import {
  BASICS,
  FREE_SANDBOXES,
  isAsStrict,
  isHard,
  Line,
  lookingBeyondFamily,
  saying,
  Thing,
  wordOf,
} from "./Permission.ts";
import type { Chain, Own, Said, Saying } from "./Permission.ts";
import type { ThreadId } from "./Thread.ts";

// A level is a policy that is chosen for a thread.

export const Level = Schema.Struct({
  id: LevelId,
  name: Schema.String,
  lines: Schema.Array(Line),
  /** Set once a person has removed it: what still names it has that one from then on. */
  replacedBy: Schema.NullOr(LevelId),
});
export type Level = typeof Level.Type;

export const SaveLevel = Schema.Struct({
  name: Schema.NonEmptyString.check(Schema.isMaxLength(40)),
  lines: Schema.Array(Line),
});
export type SaveLevel = typeof SaveLevel.Type;

const preferences = {
  hideOriginal: Schema.optionalKey(LevelId),
  makeDefault: Schema.optionalKey(Schema.Boolean),
};

export const CreateLevel = Schema.Struct({ ...SaveLevel.fields, ...preferences });
export type CreateLevel = typeof CreateLevel.Type;

const CREDENTIALS = ["credentials.use", "credentials.see", "credentials.add"] as const satisfies ReadonlyArray<Own>;
const LINES: Readonly<Record<(typeof BUILT_IN_IDS)[number], ReadonlyArray<Line>>> = {
  read: [
    ...saying("never", "write", "dangerous", "files.change"),
    ...saying("sandbox", "commands"),
    ...saying("never", "bring", "threads", "projects", ...CREDENTIALS),
  ],
  ask: saying(
    "ask",
    ...(["read", "write", "dangerous", "files.change", "commands", "computers"] as const),
    ...(["bring", "threads", "projects", ...CREDENTIALS] as const),
  ),
  colleague: saying("ask", "read", "write", "dangerous", "computers", ...CREDENTIALS),
  // It leaves all to the policies.
  work: [],
  full: saying(
    "allow",
    ...(["read", "write", "dangerous", "files.read", "files.change", "commands", "computers"] as const),
    ...(["bring", "threads", "projects", ...CREDENTIALS] as const),
  ),
};

const NAMES = {
  read: "Read only",
  ask: "Ask first",
  colleague: "Colleague",
  work: "Standard",
  full: "Full access",
} as const;
const builtIn = (id: (typeof BUILT_IN_IDS)[number]): Level => ({
  id,
  name: NAMES[id],
  lines: LINES[id],
  replacedBy: null,
});
/** Those that nobody can change or remove. */
export const BUILT_IN: ReadonlyArray<Level> = BUILT_IN_IDS.map(builtIn);
/** For a program with an access that has no limits: it works on whole computers as anywhere. */
export const PROGRAM: Level = {
  ...builtIn("colleague"),
  lines: LINES.colleague.filter(({ thing }) => !(thing._tag === "Own" && thing.what === "computers")),
};

/** Those that can be chosen. */
export const choosable = (made: ReadonlyArray<Level>): ReadonlyArray<Level> => [
  ...BUILT_IN,
  ...made.filter(({ replacedBy }) => replacedBy === null),
];
/** What an ID stands for now. One that is not there counts as the least of those that came with Loft. */
export function levelNamed(made: ReadonlyArray<Level>, id: LevelId): Level {
  const found = [...BUILT_IN, ...made].find((level) => level.id === id);
  if (found === undefined) {
    return builtIn("read");
  }
  // One is removed for another that is there, so this comes to an end.
  return found.replacedBy === null ? found : levelNamed(made, found.replacedBy);
}

/** One that holds somebody, with the tools that the person is asked about for them, whatever it says of those. */
export interface Held extends Level {
  readonly asks?: ReadonlyArray<string>;
  /** Set for the level of another thread whose agent has a hand in it: which one, as far as that is known. */
  readonly ofThread?: ThreadId | null;
  /** Set for that of an agent which the person has chosen, or which one of these has given the work to. */
  readonly ofAgent?: string;
}

export const sayingOf = ({ name, lines, asks = [] }: Pick<Held, "name" | "lines" | "asks">): Saying => ({
  by: { kind: "level", name },
  lines,
  asks,
});
/**
 * What holds on a level where nobody says anything. Full access has no rule for this, as a level is nearer than a policy
 * and would loosen one that asks.
 */
export const basicsOn = ({ id }: Pick<Level, "id">, basics: Saying = BASICS): Saying =>
  id === "full" ? lookingBeyondFamily(basics) : basics;
/** What a level says of one of Loft's own things, by itself. */
export const saidBy = (level: Level, what: Own): Said | undefined =>
  wordOf([{ _tag: "Own", what }], [[sayingOf(level)]]);

const ownWord = ({ lines }: Level, thing: Thing) => lines.find((line) => Equal.equals(line.thing, thing))?.word;
/** One that changes no files and leaves nothing to anybody is there to look. */
const isToLook = (level: Level): boolean =>
  saidBy(level, "files.change")?.word === "never" && level.lines.every(({ word }) => isHard(word));
/**
 * Whether one goes nowhere further than the other. One that is there to look goes further than none. What only the first
 * allows may be asked by some policy on the second, so that is further.
 */
export const isWithin = (one: Level, other: Level): boolean => isToLook(one) || isWithinByWords(one, other);

const isWithinByWords = (one: Level, other: Level): boolean => {
  const word = (level: Level, thing: Thing) => wordOf([thing], [[basicsOn(level)], [sayingOf(level)]])?.word ?? "ask";
  return (
    [...other.lines, ...BASICS.lines].every(({ thing }) => isAsStrict(word(one, thing), word(other, thing))) &&
    one.lines.every((line) => line.word !== "allow" || ownWord(other, line.thing) === "allow")
  );
};

/** One of them whose words are as strict as those of all others, or else the least there is. */
export const strictestLevel = (levels: ReadonlyArray<Level>): Level =>
  levels.find((one) => levels.every((other) => one.id === other.id || isWithinByWords(one, other))) ?? builtIn("read");

/** The level as it was shown, not instructions for replacing it. */
export const LevelChoice = Schema.Struct({
  ...preferences,
  source: Level,
  copy: Schema.optionalKey(SaveLevel.fields.name),
  things: Schema.Array(Thing),
});
export type LevelChoice = typeof LevelChoice.Type;

// Unlike the built-in, a custom level gets free sandboxes unless it says otherwise.
export function linesWithRule(
  source: Level,
  things: ReadonlyArray<Thing>,
  word: "allow" | "never",
): ReadonlyArray<Line> {
  const keepAsking =
    source.id === "colleague" &&
    !things.some(
      (thing) =>
        Equal.equals(thing, FREE_SANDBOXES.thing) ||
        (thing._tag === "Own" && thing.what === "bring" && thing.target === undefined),
    );
  return [
    ...source.lines,
    ...(keepAsking ? [{ thing: FREE_SANDBOXES.thing, word: "ask" } as const] : []),
    ...things.map((thing) => ({ thing, word })),
  ];
}

export function problemWithLevel(
  source: Level,
  things: ReadonlyArray<Thing>,
  word: "allow" | "never",
  chains: ReadonlyArray<Chain>,
): string | undefined {
  for (const thing of things) {
    const existing = ownWord(source, thing);
    if (existing !== undefined) {
      return existing === word ? "This rule is already there." : "Change the existing rule in Settings → Permissions.";
    }
  }

  const level = sayingOf({ ...source, lines: linesWithRule(source, things, word) });
  if (chains.some((chain) => wordOf(chain, [[level]])?.word !== word)) {
    return "Another rule on this level takes precedence.";
  }
  return undefined;
}
