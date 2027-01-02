import { estimatedTokens, tokensIn } from "@loft/domain/ThreadContext";
import type { ContextPart, ConversationKind, PendingInstructions, ThreadContext } from "@loft/domain/ThreadContext";

import { shortTokens } from "@loft/domain/usageWords";

/** Key of the pending custom-instructions row in the context inspector. */
export const PENDING_INSTRUCTIONS = "pending:instructions";

/** Something in the context, as a row of the inspector. */
export interface ContextRow {
  readonly key: string;
  readonly title: string;
  readonly detail: string | undefined;
  /** An estimate; `undefined` where nobody can say. */
  readonly tokens: number | undefined;
  /** Whether it takes room now. */
  readonly isCounted: boolean;
  /** What can be read; none for what the thread itself shows. */
  readonly part: ContextPart | undefined;
  /** All of what is said of this kind. */
  readonly kind?: ConversationKind;
  /** Pending instruction update waiting to be delivered on the next turn. */
  readonly pending?: PendingInstructions;
}

export interface ContextGroup {
  readonly name: "Instructions" | "Tools" | "Messages";
  readonly tokens: number;
  readonly rows: ReadonlyArray<ContextRow>;
}

export const KINDS: Record<ConversationKind, string> = {
  person: "Your messages",
  incoming: "What came in",
  answer: "Answers",
  thinking: "Thinking",
  call: "Calls",
  result: "Results of calls",
  image: "Images",
};

const sourceLabel = ({ id, source: { kind, name } }: Pick<ContextPart, "id" | "source">): string | undefined => {
  // It is stored as a kind that older servers know.
  if (id.startsWith("instructions/agent/")) {
    return `agent ${name}`;
  }
  switch (kind) {
    case "loft":
      return undefined;
    case "plugin":
      return name;
    case "server":
      return `MCP server ${name}`;
    case "global":
      return "General";
    case "zone":
    case "policy":
    case "preset":
    case "project":
    case "thread":
      return `${kind} ${name}`;
  }
};

const rowOf = (part: ContextPart, detail = sourceLabel(part), title = part.title): ContextRow => ({
  key: `${part.place}/${part.id}`,
  title,
  detail,
  tokens: estimatedTokens(part.size),
  isCounted: part.state === "here",
  part,
});

/** What an agent has in its context, by where it stands there. */
export function groupsOf(
  { parts, conversation, summedUp }: ThreadContext,
  pendingInstructions: PendingInstructions | null = null,
): ReadonlyArray<ContextGroup> {
  const at = (...places: ReadonlyArray<ContextPart["place"]>) => parts.filter(({ place }) => places.includes(place));
  const group = (name: ContextGroup["name"], rows: ReadonlyArray<ContextRow>): ContextGroup => ({
    name,
    rows,
    tokens: rows.reduce((sum, { tokens = 0, isCounted }) => sum + (isCounted ? tokens : 0), 0),
  });
  const pendingRow: ReadonlyArray<ContextRow> =
    pendingInstructions === null
      ? []
      : [
          {
            key: PENDING_INSTRUCTIONS,
            title: pendingInstructions.cleared ? "Instructions cleared" : "Instructions updated",
            detail: "Will apply on the next turn",
            tokens: tokensIn(pendingInstructions.text),
            isCounted: false,
            part: undefined,
            pending: pendingInstructions,
          },
        ];
  return [
    group("Instructions", [...at("instructions").map((part) => rowOf(part)), ...pendingRow]),
    group(
      "Tools",
      at("tools").map((part) => rowOf(part, part.title, sourceLabel(part) ?? "Loft")),
    ),
    group("Messages", [
      ...at("beginning").map((part) => rowOf(part, "Handed over")),
      ...at("summary").map((part) =>
        rowOf(part, summedUp === 1 ? "Of 1 message" : `Of ${summedUp} messages and answers`),
      ),
      ...conversation.map(({ kind, count, size }) => ({
        key: kind,
        title: KINDS[kind],
        detail: String(count),
        tokens: size === null ? undefined : estimatedTokens(size),
        isCounted: true,
        part: undefined,
        kind,
      })),
      ...at("message").map((part) => rowOf(part)),
    ]),
  ].filter(({ rows }) => rows.length > 0);
}

/** `~1.2K`: only the model's maker can count them. */
export const aboutTokens = (tokens: number): string => `~${shortTokens(tokens)}`;

/** Of the whole, in a hundred; small ones are not nothing. */
export function shareLabel(tokens: number, whole: number): string {
  const share = whole === 0 ? 0 : (tokens / whole) * 100;
  return share > 0 && share < 1 ? "<1%" : `${Math.round(share)}%`;
}
