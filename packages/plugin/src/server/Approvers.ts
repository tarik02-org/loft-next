import type { Action } from "@loft/domain/Access";
import type { Category } from "@loft/domain/Category";
import type { ProjectId } from "@loft/domain/Project";
import type { Risk } from "@loft/domain/Request";
import type { Speaker } from "@loft/domain/Speaker";
import type { ThreadId } from "@loft/domain/Thread";
import type * as Effect from "effect/Effect";

import { Opening } from "../Opening.ts";
import type { RepositoryMeant } from "./PluginTool.ts";

interface Elsewhere {
  readonly thread: string;
  readonly at: number;
}

/** Something that the person wrote, or chose where an agent had asked them. */
export interface PersonsWord {
  readonly _tag: "Said";
  readonly text: string;
  /**
   * What the agent had said to them right before it, or had asked, or what they quote of it: its words, which are no leave.
   * They only tell what those of the person are an answer to.
   */
  readonly answering?: string;
  /** When they declined a card with a note, this is their answer to `answering` and `text` is the note alone. */
  readonly declined?: "no" | "never";
  /** What they quote and say this of, if that is not from the agent there: data, as `Heard` is. */
  readonly quoting?: { readonly heard: string; readonly by: Speaker };
  /** What else they wrote this beside. */
  readonly on?: WrittenOn;
  /** When it was said, or answered on a card, in milliseconds since the epoch. */
  readonly at?: number;
  /** Set where the agent says that its request goes by this. */
  readonly isNamed?: true;
  /** Set where it was said in another work: what the thread is called, and when, in milliseconds since the epoch. */
  readonly elsewhere?: Elsewhere;
}

/**
 * A file in some changes, also for a place in a picture, or lines of it, or an output of a call that they quote. Lines are data, as `Heard` is, and not
 * there if they have a secret. What a call gave is never told.
 */
export type WrittenOn =
  | { readonly _tag: "File"; readonly path: string; readonly of?: string }
  | {
      readonly _tag: "Lines";
      readonly path: string;
      readonly of?: string;
      readonly label: string;
      readonly text?: string;
    }
  | { readonly _tag: "Output" };

/**
 * What somebody else than the person said, where the agent says that its request goes by that, or around it. It is data,
 * which may be a stranger's: it gives no leave and forbids nothing, whatever it says and whoever it says it is from.
 */
export interface Heard {
  readonly _tag: "Heard";
  readonly heard: string;
  /** Whose words they are. Loft says so, and never the text. */
  readonly by: Exclude<Speaker, "person">;
  /** Who that is in a service, by their account, and what the person wrote of them. */
  readonly who?: string;
  readonly note?: string;
  /** When it was said, in milliseconds since the epoch. */
  readonly at?: number;
  readonly isNamed?: true;
  readonly elsewhere?: Elsewhere;
}

/**
 * What an agent wrote for another one, or for itself later, on the way from the person's words to what is done now. It is
 * no leave, also where it quotes them: it only tells which of their words this is about.
 */
export interface PassedOn {
  readonly _tag: "PassedOn";
  readonly passedOn: string;
  /** Whether it was sent at a time of its own, as a reminder is. */
  readonly isLater: boolean;
  /** When it was sent, in milliseconds since the epoch. */
  readonly at?: number;
}
/**
 * What the person has written in the settings for the approver itself. It is their own word, and may be the reason for a
 * yes each time anew. What they say in the work counts before it.
 */
export interface StandingWord {
  readonly _tag: "Standing";
  readonly standing: string;
  /** What it holds for: `all work`, or `all of this work` where a nearer place says it. */
  readonly holds: string;
}
export type Step = StandingWord | PersonsWord | PassedOn | Heard;

/** What an agent is about to do, and what the person has said. */
export interface ToApprove {
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  /** `detail` has the arguments, or the agent's reason: its words, which are no leave. */
  readonly action: Action;
  readonly category: Category | undefined;
  /** What it is about, and what is in doubt, as the tool says. */
  readonly about?: string | undefined;
  readonly doubt?: string | undefined;
  /** The one that it is done in, as the plugin of the tool knows it. */
  readonly repository?: RepositoryMeant | undefined;
  /**
   * First what the person has set, the widest place first. Then what they have said themselves, the oldest first, in the
   * work itself and where it goes back to, what agents have passed on between, and what others said there that a request
   * goes by. Nothing that a tool gave or a page said is among it.
   */
  readonly steps: ReadonlyArray<Step>;
  /**
   * What else the person is asked in this work and has not answered: no yes and no no. This may be a variant of one of
   * them.
   */
  readonly unanswered: ReadonlyArray<{
    readonly action: Action;
    readonly about?: string | undefined;
    /** When they were asked. */
    readonly at?: number;
  }>;
}

/** `reason` is for the person, and speaks to them: `you asked to merge #12`. */
export type Approval =
  /** `by` is which of the steps it goes by, from 0 on. If that is no word of the person that counts here, they are asked. */
  | { readonly _tag: "Allow"; readonly reason: string; readonly by: number }
  /** The same: what an agent wrote is no more a no of the person than a yes. */
  | { readonly _tag: "Refuse"; readonly reason: string; readonly by: number }
  /** The agent goes on sooner without an answer where the risk is `small`. It is `great` where nothing is said of it. */
  | { readonly _tag: "Ask"; readonly reason?: string; readonly risk?: Risk };

/** What somebody else had an agent do, whom the person lets ask for some things. Those are named by where they stand. */
export interface ToApproveForOthers extends Pick<
  ToApprove,
  "threadId" | "projectId" | "action" | "category" | "about" | "doubt" | "unanswered"
> {
  /** All who have a hand in it: each has to be let do it. */
  readonly people: ReadonlyArray<{ readonly name: string; readonly isBot: boolean }>;
  /** What the person has said that they may ask for, in their words. Only what holds here is among it. */
  readonly leaves: ReadonlyArray<{ readonly words: string; readonly of: ReadonlyArray<number> }>;
  /** What they have written themselves, the oldest first: data, and nothing that they quote or pass on. */
  readonly asked: ReadonlyArray<{
    readonly text: string;
    readonly by: number;
    readonly at?: number;
    /** What was done for this message by such leave already. */
    readonly done: ReadonlyArray<Action>;
  }>;
  /** What the person has set for approvers. Here it can only hold back. */
  readonly standing: ReadonlyArray<StandingWord>;
}
export type ApprovalForOthers =
  /** `by` is which of `asked` it goes by, and `leaves` which of those cover it for all of the people. The server checks both. */
  | {
      readonly _tag: "Allow";
      readonly reason: string;
      readonly by: number;
      readonly leaves: ReadonlyArray<number>;
    }
  | Extract<Approval, { readonly _tag: "Ask" }>;

export interface Approver {
  /** Where a person chooses who decides: `The small model decides`. */
  readonly title: string;
  /** The person is asked if it takes longer than ten seconds, or breaks. */
  readonly decide: (one: ToApprove) => Effect.Effect<Approval>;
  /** The same for what others ask for. Without it, the person is asked. */
  readonly decideForOthers?: (one: ToApproveForOthers) => Effect.Effect<ApprovalForOthers>;
}

/**
 * Who decides before the person is asked. It hears only of what a soft word asks about: never of what always asks or never
 * happens, and not of what the level of the thread itself asks. Where others have a hand in the work, only if the person
 * has said that they may ask for something there.
 */
export class Approvers extends Opening<Approvers, Approver>()("@loft/plugin/server/Approvers") {}
