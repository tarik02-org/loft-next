import { useView } from "@loft/plugin/client/view";
import { useMessage } from "@loft/plugin/client/Message";
import { useStart } from "@loft/plugin/client/start";
import { Card, FoldLine, Talk } from "@loft/ui/article";
import { Badge } from "@loft/ui/badge";
import { Button } from "@loft/ui/button";
import { MenuCheckboxItem } from "@loft/ui/menu";
import * as Schema from "effect/Schema";
import type { ReactNode } from "react";

import type { Entry, ItemRef } from "../contract/Forge.ts";
import { CommentForm } from "./CommentForm.tsx";
import { CommentRow } from "./CommentRow.tsx";
import { Ago, PersonLabel, VerdictIcon } from "./presentation.tsx";
import { isEmpty } from "../client/words.ts";
import { REVIEWED, isAside, keyOf, namedAside, useIsNewestFirst } from "../client/talk.ts";
import type { Discussion } from "../client/reviews.ts";

const REVIEWED_BADGES = {
  approved: "success",
  changesRequested: "error",
  dismissed: "outline",
  commented: "outline",
} as const;

/** For the menu of what they are about. */
export function OrderRow() {
  const { isOn, set } = useIsNewestFirst();
  return (
    <MenuCheckboxItem checked={isOn} closeOnClick={false} onCheckedChange={set}>
      Newest comments first
    </MenuCheckboxItem>
  );
}

interface EntryCardProps {
  readonly of: ItemRef;
  readonly entry: Exclude<Entry, Discussion>;
}

function EntryCard({ of, entry }: EntryCardProps) {
  const { quote } = useMessage();
  const start = useStart();
  const { comment } = entry;
  const verdict = entry._tag === "Reviewed" ? entry.verdict : undefined;
  if (entry._tag === "Reviewed" && isEmpty(comment.body)) {
    return (
      <p
        data-anchor={`comment ${comment.id}`}
        className="flex min-w-0 items-center gap-1.5 px-3 text-xs text-muted-foreground"
      >
        <PersonLabel person={comment.author} />
        <VerdictIcon verdict={entry.verdict === "dismissed" ? "commented" : entry.verdict} />
        {REVIEWED[entry.verdict].did} <Ago at={comment.at} />
      </p>
    );
  }
  return (
    <Card>
      <CommentRow of={of} comment={comment}>
        {verdict !== undefined && (
          <Badge size="sm" variant={REVIEWED_BADGES[verdict]}>
            {REVIEWED[verdict].label}
          </Badge>
        )}
        {!isEmpty(comment.body) && (
          <Button
            size="xs"
            variant="ghost-muted"
            className="shrink-0"
            onClick={() => {
              start(quote(comment.body));
            }}
          >
            Add to message
          </Button>
        )}
      </CommentRow>
    </Card>
  );
}

interface ConversationProps {
  readonly of: ItemRef;
  readonly entries: ReadonlyArray<Entry>;
  /** Draws what was said of code; an issue has nothing of the kind. */
  readonly renderThread?: (thread: Discussion) => ReactNode;
}

/** All that was said about a pull request or an issue, and a field to say more. */
export function Conversation({ of, entries, renderThread }: ConversationProps) {
  const [areAllShown, setAreAllShown] = useView("comments/all", Schema.Boolean, false);
  const newestFirst = useIsNewestFirst();
  const inOrder = newestFirst.isOn ? entries.toReversed() : entries;
  const aside = entries.filter(isAside);
  const draw = (entry: Entry) =>
    entry._tag === "Discussion" ? renderThread?.(entry) : <EntryCard key={keyOf(entry)} of={of} entry={entry} />;
  return (
    <Talk>
      {inOrder.filter((entry) => !isAside(entry)).map(draw)}
      {aside.length > 0 && (
        <FoldLine
          isOpen={areAllShown}
          onPress={() => {
            setAreAllShown(!areAllShown);
          }}
        >
          {namedAside(aside)}
        </FoldLine>
      )}
      {areAllShown && inOrder.filter(isAside).map(draw)}
      <CommentForm of={of} placeholder="Leave a comment" />
    </Talk>
  );
}
