import { partsOf } from "@loft/domain/Model";
import type * as Project from "@loft/domain/Project";
import type { Source } from "@loft/domain/Settings";
import type * as Thread from "@loft/domain/Thread";
import { inWords } from "@loft/domain/providerWords";
import { useState } from "react";

import type { Trouble } from "#/message/trouble.ts";
import type { Notice } from "#/notices/notice.ts";
import { useAllowOffer } from "#/notices/useAllowOffer.ts";
import { useGone } from "#/notices/useGone.ts";
import { useHeldBack } from "#/notices/useHeldBack.ts";
import type { WakeLimit } from "#/notices/useHeldBack.ts";
import { useKeepOffer } from "#/notices/useKeepOffer.ts";
import { useLimit } from "#/notices/useLimit.ts";
import { useModelWait } from "#/notices/useModelWait.ts";
import { useTurn } from "#/notices/useTurn.ts";
import { useWholeItem } from "#/thread/longParts.ts";
import type { ThreadRun } from "#/thread/useThreadRun.ts";
import { betweenTurns, failureIn, reasonIn } from "#/timeline/failure.ts";

export interface ThreadNoticesOptions {
  readonly thread: Thread.Thread;
  readonly project: Project.Project;
  readonly state: Thread.ThreadState;
  readonly turns: ReadonlyArray<Thread.Turn>;
  /** Has the agent go on with what was cut off, where that can be. */
  readonly goOn: ThreadRun["goOn"];
  readonly now: number;
  /** Whether a person has turned the provider of its model off. */
  readonly isOff: (provider: string) => boolean;
  readonly openProvider: (provider: string) => void;
  /** Leads to why providers and models are skipped. */
  readonly openHealth: () => void;
  readonly openLimit: (limit: WakeLimit) => void;
  /** Leads to where it is said how many that an agent started may be at work at once. */
  readonly openStartedAtOnce: (source: Source) => void;
}

const heldNotice = (held: number, role: Notice["role"]): Notice | undefined =>
  held === 0
    ? undefined
    : {
        kind: "held",
        id: "held",
        tone: "warning",
        title: held === 1 ? "The agent didn't get the last message" : `The agent didn't get the last ${held} messages`,
        detail: `${held === 1 ? "It will be sent" : "They will be sent"} when you continue or send another message.`,
        role,
      };

/** What there is to say above the message field of a thread. `shownOf` says which of it is shown. */
export function useThreadNotices({
  thread,
  project,
  state,
  turns,
  goOn,
  now,
  isOff,
  openProvider,
  openHealth,
  openLimit,
  openStartedAtOnce,
}: ThreadNoticesOptions) {
  /** Whether the agent has worked while somebody was here: only then is its end news. */
  const [hasWorked, setHasWorked] = useState(false);
  if (state === "running" && !hasWorked) {
    setHasWorked(true);
  }

  // Continue can end at a cooling model, without a new turn ever starting.
  const last = turns.at(-1);
  const [previous, setPrevious] = useState<{ first: number; held: number }>();
  const isResuming = previous !== undefined && last?.first === previous.first && betweenTurns(thread, state, last);
  const held = isResuming ? previous.held : (thread.held ?? 0);
  const first = state === "failed" || isResuming ? last?.first : undefined;
  if (first !== previous?.first || (first !== undefined && previous?.held !== held)) {
    setPrevious(first === undefined ? undefined : { first, held });
  }

  const failure = state === "failed" || isResuming ? failureIn(turns) : undefined;
  const whole = useWholeItem(thread.id, failure?.item);
  const reason = (whole === undefined ? undefined : reasonIn(whole)) ?? failure?.text;
  const isOurs = failure?.item.content._tag === "Failure";
  const limit = useLimit({ thread, project, goOn, now, isResuming });
  const heldBack = useHeldBack({ thread, project, now, openLimit });
  const turn = useTurn({ thread, project, openStartedAtOnce, openProvider });
  const modelWait = useModelWait({ thread, now, openHealth });
  const gone = useGone(thread, isOurs);
  const toKeep = useKeepOffer(project);
  const toAllow = useAllowOffer(thread, project);
  const failed: Notice = {
    kind: "failed",
    id: `failed ${turns.at(-1)?.first ?? ""}`,
    tone: "error",
    title: failure?.title ?? "The last run failed",
    detail: reason === undefined ? undefined : inWords(reason),
    whole: reason,
    isQuoted: true,
    role: hasWorked ? "alert" : undefined,
  };
  const { provider } = partsOf(thread.model);
  const off: Notice | undefined = !isOff(provider)
    ? undefined
    : {
        kind: "off",
        id: "off",
        tone: "warning",
        title: `${provider} is turned off`,
        detail: "Turn it on, or choose another model.",
        acts: [
          {
            label: "Providers…",
            look: "first",
            isOff: false,
            run: () => {
              openProvider(provider);
            },
          },
        ],
      };
  const troubles: ReadonlyArray<Trouble> = [
    ...limit.troubles,
    ...heldBack.troubles,
    ...turn.troubles,
    ...modelWait.troubles,
  ];
  return {
    isOurs,
    isResuming,
    gone,
    off,
    failed: failure?.limit === undefined ? failed : limit.notice(failed, failure.limit),
    turn: turn.notice ?? modelWait.notice,
    heldBack: heldBack.notice,
    held: heldNotice(held, hasWorked ? "status" : undefined),
    // One at a time.
    offer: toKeep ?? toAllow,
    troubles,
  };
}
