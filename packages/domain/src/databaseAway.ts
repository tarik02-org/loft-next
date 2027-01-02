import * as Predicate from "effect/Predicate";

/**
 * What the app is told of a request for which the server did not reach its database: it may be done or not. The app sends
 * what has an identity again, as after a lost connection. An app that does not know this shows the words.
 */
export const DATABASE_AWAY = {
  name: "DatabaseAway",
  message: "Loft can't reach its database. Try again in a moment.",
} as const;

export const isDatabaseAway = (defect: unknown): boolean =>
  Predicate.hasProperty(defect, "name") && defect.name === DATABASE_AWAY.name;
