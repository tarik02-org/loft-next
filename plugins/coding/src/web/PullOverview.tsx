import { useViewRef } from "@loft/plugin/client/view";
import { DiffStat } from "@loft/ui/DiffStat";
import { Tip } from "@loft/ui/Tip";
import { Anchor } from "@loft/ui/anchor";
import { ArticleBody, ArticleScroll, Fact, FactLead, FactPerson, Facts } from "@loft/ui/article";
import type { ArticleHandle } from "@loft/ui/article";
import { useIsPhone } from "@loft/ui/useIsPhone";
import { cn } from "@loft/ui/utils";
import * as Plural from "@loft/utils/Plural";
import { ArrowRightIcon } from "lucide-react";
import type { Ref } from "react";

import { useRights } from "../client/coding.ts";
import type { useEditing } from "../client/editing.ts";
import { reviewersOf } from "../client/reviews.ts";
import { VERDICT_WORDS } from "../client/words.ts";
import { isOver } from "../contract/Forge.ts";
import type { Pull } from "../contract/Forge.ts";
import { Conversation } from "./Conversation.tsx";
import { Description, Head } from "./Head.tsx";
import { Obstacles } from "./Obstacles.tsx";
import { BasePicker, LabelPicker, PeoplePicker } from "./Pickers.tsx";
import { ThreadCard } from "./ReviewThread.tsx";
import { Speakers } from "./Speakers.tsx";
import { StackRows } from "./StackRows.tsx";
import { Avatar, LabelChip, PersonLabel, VerdictIcon, lookOf } from "./presentation.tsx";

interface PullOverviewProps {
  readonly pull: Pull;
  readonly editing: ReturnType<typeof useEditing>;
  readonly scroll: Ref<ArticleHandle>;
}

/** All of a pull request but its changes. */
export function PullOverview({ pull, editing, scroll }: PullOverviewProps) {
  const { ref, head, base, files, added, removed, labels, assignees, body, entries } = pull;
  const kept = useViewRef("overview/scroll", Anchor);
  const reviewers = reviewersOf(pull);
  const isPhone = useIsPhone();
  const look = lookOf(ref, pull.state);
  const { mayEdit, mayManage } = useRights(pull);
  const isOpen = !isOver(pull.state);
  return (
    <ArticleScroll kept={kept} handle={scroll}>
      <Head item={pull} editing={mayEdit ? editing : undefined}>
        {isPhone && (
          <span className={cn("flex items-center gap-1 font-medium", look.tone)}>
            <look.icon aria-hidden className="size-3.5" />
            {look.label}
          </span>
        )}
        <span className="flex min-w-0 items-center gap-1.5 font-mono">
          <Tip says={head} whenCut>
            <span className="min-w-0 truncate">{head}</span>
          </Tip>
          <ArrowRightIcon aria-label="into" className="size-3 shrink-0 opacity-60" />
          {/* That of one in a stack is the branch of the one below it. */}
          {mayEdit && isOpen && pull.stack === undefined ? (
            <BasePicker pull={pull} />
          ) : (
            <Tip says={base} whenCut>
              <span className="min-w-0 truncate">{base}</span>
            </Tip>
          )}
        </span>
      </Head>
      <Facts>
        {(reviewers.length > 0 || (mayManage && isOpen)) && (
          <Fact
            label="Reviewers"
            action={mayManage && isOpen && <PeoplePicker of={pull} what="reviewers" now={pull.reviewers} />}
          >
            {reviewers.map(({ person, verdict }) => (
              <FactPerson
                key={person.login}
                tip={`${person.login}: ${VERDICT_WORDS[verdict]}`}
                face={<Avatar person={person} />}
                name={person.login}
                sign={<VerdictIcon verdict={verdict} />}
              />
            ))}
          </Fact>
        )}
        {(assignees.length > 0 || mayManage) && (
          <Fact label="Assignees" action={mayManage && <PeoplePicker of={pull} what="assignees" now={assignees} />}>
            {/* In a line, where no fact has its label, they would look like reviewers. */}
            {assignees.length > 0 && <FactLead>Assigned to</FactLead>}
            {assignees.map((person) => (
              <PersonLabel key={person.login} person={person} />
            ))}
          </Fact>
        )}
        {(labels.length > 0 || mayManage) && (
          <Fact label="Labels" action={mayManage && <LabelPicker of={ref} now={labels} />}>
            {labels.map((label) => (
              <LabelChip key={label.name} label={label} />
            ))}
          </Fact>
        )}
        <Fact label="Changes">
          <span className="tabular-nums">{Plural.count(files, "file")}</span>
          {added !== null && removed !== null && <DiffStat added={added} removed={removed} inline />}
        </Fact>
        <Speakers of={ref} />
      </Facts>
      <ArticleBody>
        {pull.stack !== undefined && <StackRows of={ref} stack={pull.stack} mayMerge={mayManage} />}
        <Obstacles pull={pull} />
        {editing.edit === undefined && <Description text={body} />}
        <Conversation
          of={ref}
          entries={entries}
          renderThread={(thread) => <ThreadCard key={thread.id} pull={pull} thread={thread} />}
        />
      </ArticleBody>
    </ArticleScroll>
  );
}
