import { replaceMentions } from "@loft/domain/Mention";
import type { Step, ToApprove } from "@loft/plugin/server/Approvers";

const nameOnly = (repository: string): string => repository.slice(repository.lastIndexOf("/") + 1).toLowerCase();

/** What may be a repository or the address of something in it, with no letters of another alphabet after it. */
const WORDS = /[a-z0-9_./:-]+/g;

/** Of a mention, what it leads to and not its label, which is mostly a title that somebody else wrote. */
const wordsOf = (text: string): ReadonlyArray<string> =>
  Array.from(
    replaceMentions(text, ({ plugin, id }) => (plugin === undefined ? " " : ` ${id.replace(/^[0-9a-f-]{36}\//, "")} `))
      .toLowerCase()
      .matchAll(WORDS),
    ([word]) => word.replace(/^https?:\/\/[^/]+\//, "").replaceAll(/^[.:/-]+|[.:/-]+$/g, ""),
  );

/** Whether a text names it: whole, in the address of something there, or by its name alone if no other one is called so. */
const namesIn = ({ name, others }: NonNullable<ToApprove["repository"]>) => {
  const whole = name.toLowerCase();
  const isOnly = others.every((other) => nameOnly(other) !== nameOnly(name));
  return (text: string): boolean =>
    wordsOf(text).some(
      (word) =>
        word === whole ||
        (isOnly && word === nameOnly(name)) ||
        // In a group of a group, `acme/shop/web` is another one.
        (word.startsWith(`${whole}/`) && /^(?:-\/|pull\/|issues\/|\d+$)/.test(word.slice(whole.length + 1))),
    );
};

/** What is the person's own in a step, and what they were told right before that or wrote it beside. */
const textsOf = (step: Step): { readonly own: string; readonly beside: ReadonlyArray<string> } => {
  switch (step._tag) {
    case "Said": {
      const { text, answering = "", on } = step;
      const of = on === undefined || on._tag === "Output" ? "" : (on.of ?? "");
      // Of `#12 Tides (pull acme/shop/12)`, the title is not theirs.
      return { own: text, beside: [answering, of.slice(of.lastIndexOf("(") + 1)] };
    }
    case "Standing":
      return { own: step.standing, beside: [] };
    case "Heard":
    case "PassedOn":
      return { own: "", beside: [] };
  }
};

/** Whose repository it is, as a small model takes "#12" for that of any, and whether the person knows that it is about this one. */
export const repositoryIn = ({
  repository,
  steps,
}: Pick<ToApprove, "repository" | "steps">): { readonly text: string; readonly isKnown: boolean } | undefined => {
  if (repository === undefined) {
    return undefined;
  }
  const { name, isOfProject, isOfThread, others } = repository;
  const isNamed = namesIn(repository);
  const numbered = steps.map((step, index) => ({ n: index + 1, ...textsOf(step) }));
  const where = (among: typeof numbered) => among.map(({ n }) => n).join(", ");

  const byPerson = numbered.filter(({ own }) => isNamed(own));
  if (byPerson.length > 0) {
    const text = `${name}, which the person speaks of in ${where(byPerson)}: look whether they want this there, or only elsewhere`;
    return { text, isKnown: true };
  }
  const told = numbered.filter(({ beside }) => beside.some(isNamed));
  if (told.length > 0) {
    return { text: `${name}, which they were told of right before ${where(told)}`, isKnown: true };
  }
  if (isOfProject && others.length === 0) {
    return { text: `${name}, the one of this project`, isKnown: true };
  }

  if (isOfThread) {
    return { text: `${name}, and this conversation is about this very one`, isKnown: true };
  }

  const owner = name.slice(0, name.lastIndexOf("/"));
  const byOwner = numbered.filter(({ own }) => wordsOf(own).includes(owner.toLowerCase()));
  const only = byOwner.length === 0 ? "" : `, only of ${owner}, in ${where(byOwner)}`;
  const project = others.length === 0 ? "" : ` This project has ${others.join(", ")}${isOfProject ? " too" : ""}.`;
  return { text: `${name}. Nobody has spoken of it to the person${only}.${project}`, isKnown: false };
};

/** Whether the words that it goes by have only its number, and nobody has said of which repository: then it is another one's. */
export const isOfAnother = (one: Pick<ToApprove, "repository" | "steps">, by: number): boolean => {
  const step = one.steps[by];
  if (one.repository === undefined || step === undefined || repositoryIn(one)?.isKnown !== false) {
    return false;
  }
  const { own, beside } = textsOf(step);
  const number = new RegExp(String.raw`(?<!\d)${one.repository.number}(?!\d)`);
  return [own, ...beside].some((text) => number.test(text));
};
