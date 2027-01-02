import type { ActionKind } from "@loft/domain/Access";
import type { ProjectId } from "@loft/domain/Project";
import { isSameAction } from "@loft/domain/Request";
import type { WordsPlace } from "@loft/domain/Request";
import type { ThreadId, UserItem } from "@loft/domain/Thread";
import { calledOf, whoKey } from "@loft/domain/Who";
import type { Known } from "@loft/domain/Who";
import type { ApprovalForOthers, ToApproveForOthers } from "@loft/plugin/server/Approvers";
import type { Acquaintance } from "@loft/plugin/server/WhoIs";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";

import { History } from "../history/History.ts";
import { Projects } from "../projects/Projects.ts";
import { Ceilings } from "../threads/Ceilings.ts";
import { Threads } from "../threads/Threads.ts";
import type { AskedForOthers, ByOthers } from "./Approving.ts";
import { MayAsks } from "./MayAsks.ts";
import type { Done } from "./MayAsks.ts";
import { forApprover } from "./outputs.ts";
import { own } from "./personsWords.ts";
import { Requests } from "./Requests.ts";

/**
 * All that others may ever ask for. What shows a secret, speaks for the person or goes further for good is none of it, nor
 * is a change of a file, of which an approver sees only the path. Of a plugin's own kinds, those that say so are, too.
 */
const EVER: ReadonlySet<ActionKind> = new Set(["tool.call", "command.run", "command.type", "credential.use"]);

/** Of a thread, the last ones that are looked through for theirs, and of those the last ones. */
const MOST_LOOKED = 30;
const MOST_ASKED = 5;
const MOST_KEPT = 200;
/** What is longer may be cut where it is shown, and more could stand behind that. */
const LONGEST_DETAIL = 10_000;
const LONGEST_ASKED = 2000;

interface Theirs {
  readonly text: string;
  readonly who: Known;
  readonly place: WordsPlace;
  readonly at: number;
}

/** Of a message only what whoever sent it wrote themselves: nothing that they quote, pass on or answer. */
const saidBy = ({ text, forwarded }: UserItem): string => own(forwarded === undefined ? text : (forwarded.note ?? ""));

/** Whether the word names this credential, by its whole name. */
const names = (words: string, ref: string): boolean =>
  words.split(/[\s,;()"'`“”«»]+/).some((word) => word.replace(/[.:!?]+$/, "") === ref);

const isAt = (one: WordsPlace, other: WordsPlace): boolean =>
  one.threadId === other.threadId && one.position === other.position;

/** What others have an agent do, by what the person has let them ask for. */
export const makeAskedByOthers = Effect.fn("makeAskedByOthers")(function* (
  whoIs: (account: { readonly who: Known; readonly projectId: ProjectId }) => Effect.Effect<Acquaintance | undefined>,
) {
  const ceilings = yield* Ceilings;
  const history = yield* History;
  const mayAsks = yield* MayAsks;
  const projects = yield* Projects;
  const requests = yield* Requests;
  const threads = yield* Threads;

  /** What holds for a work: in all the places that it was begun from, as an agent chooses where it begins something. */
  const holding = Effect.fnUntraced(function* (threadId: ThreadId) {
    const all = yield* mayAsks.list;
    if (all.length === 0) {
      return all;
    }
    const projectIds = new Set((yield* threads.workFrom(threadId)).map(({ projectId }) => projectId));
    const lines = yield* Effect.forEach(projectIds, (id) =>
      Effect.map(projects.equipped(id), (at) => [...at.parents, at.own].map((one) => one.id)),
    );
    return all.filter(({ projectId }) => projectId === null || lines.every((line) => line.includes(projectId)));
  }, Effect.orDie);

  /** What they have written since the person did last, in the work and where it was begun, the oldest first. */
  const askedIn = Effect.fnUntraced(function* (threadId: ThreadId, keys: ReadonlySet<string>) {
    const line = yield* Effect.orDie(threads.workFrom(threadId));
    const found: Array<Theirs> = [];
    for (const [nth, { id }] of line.entries()) {
      const begun = line[nth - 1];
      const callId = (begun?.parent ?? begun?.startedBy)?.callId;
      const before = nth === 0 ? Number.MAX_SAFE_INTEGER : callId && (yield* history.callAt(id, callId));
      const items =
        before === undefined ? [] : yield* history.itemsBefore(id, before, { kinds: ["User"], most: MOST_LOOKED });
      const messages = items.flatMap(({ content, createdAt, position }) =>
        content._tag === "User" ? [{ content, at: createdAt, place: { threadId: id, position } }] : [],
      );
      const last = messages.findLastIndex(({ content: { from, isPersons } }) => from === undefined || isPersons);
      found.push(
        ...messages.slice(last + 1).flatMap(({ content, at, place }) => {
          const { from, writer, report, note } = content;
          const text = saidBy(content);
          return from !== "outside" || writer === undefined || report !== undefined || note !== undefined || text === ""
            ? []
            : keys.has(whoKey(writer))
              ? [{ text, who: writer, at, place }]
              : [];
        }),
      );
      // What was asked before they wrote here is over, wherever it was asked.
      if (last !== -1 || items.length === MOST_LOOKED) {
        break;
      }
    }
    return found.toSorted((one, other) => one.at - other.at).slice(-MOST_ASKED);
  });

  /** What was just allowed, as another call may ask before that is stored. */
  let allowed: ReadonlyArray<Done> = [];
  const oneByOne = Semaphore.withPermits(yield* Semaphore.make(1), 1);
  /** What was done already for messages of these threads, wherever. */
  const doneFor = (theirs: ReadonlyArray<Theirs>) =>
    Effect.map(mayAsks.done([...new Set(theirs.map(({ place }) => place.threadId))]), (stored) => [
      ...stored,
      ...allowed.filter(
        (one) => !stored.some((had) => isAt(had.message, one.message) && isSameAction(had.action, one.action)),
      ),
    ]);

  /** What the approver says, once the server has looked at what it names; nothing if only the person can decide. */
  return Effect.fn("Approving.askedByOthers")(function* (
    { callId, parts, ...one }: AskedForOthers,
    deciding: (asked: Omit<ToApproveForOthers, "standing">) => Effect.Effect<ApprovalForOthers>,
  ): Effect.fn.Return<{ readonly approval: ApprovalForOthers; readonly asked?: ByOthers } | undefined> {
    const { threadId, projectId, action } = one;
    const people = yield* ceilings.askers({ threadId, callId });
    if (
      people.length === 0 ||
      action.detail.length > LONGEST_DETAIL ||
      parts.some(({ kind, mayBeForOthers }) => !EVER.has(kind) && mayBeForOthers !== true) ||
      people.some(({ isShared }) => isShared === true)
    ) {
      return undefined;
    }
    const keys = people.map(whoKey);
    const leaves = (yield* holding(threadId)).flatMap((leave) => {
      const its = new Set(leave.accounts.map(whoKey));
      const of = keys.flatMap((key, index) => (its.has(key) ? [index] : []));
      return of.length === 0 ? [] : [{ leave, of }];
    });
    const isForAll = (those: typeof leaves) => keys.every((_key, index) => those.some(({ of }) => of.includes(index)));
    if (!isForAll(leaves)) {
      return undefined;
    }
    const no = (yield* requests.declined(threadId)).findLast((card) => isSameAction(card.action, action));
    const open = yield* requests.openInWork(threadId);
    const left = open.findLast((card) => card.isLeft && isSameAction(card.action, action));
    // A no of the person stands, and what waits for them is not asked twice, until somebody asks for it anew.
    const before = (yield* requests.ofThread(threadId)).flatMap(({ ask, answer, createdAt }) =>
      ask._tag === "Approval" && answer !== null && isSameAction(ask.action, action) ? [createdAt] : [],
    );
    const since = Math.max(no?.answeredAt ?? 0, left?.createdAt ?? 0, ...before);
    const theirs = (yield* askedIn(threadId, new Set(keys))).filter(({ at }) => at > since);
    if (theirs.length === 0) {
      return undefined;
    }
    const done = yield* doneFor(theirs);
    const known = yield* Effect.forEach(people, (who) => whoIs({ who, projectId }));
    const nameOf = (index: number, who: Known) => known[index]?.name ?? calledOf(who);
    const approval = yield* deciding({
      ...one,
      action: forApprover(action),
      people: people.map((who, index) => ({
        name: nameOf(index, who),
        isBot: who.isBot === true || known[index]?.isBot === true,
      })),
      leaves: leaves.map(({ leave: { words }, of }) => ({ words, of })),
      asked: theirs.map(({ text, who, place }) => ({
        text: Excerpt.start(text, LONGEST_ASKED),
        by: keys.indexOf(whoKey(who)),
        done: done.filter(({ message }) => isAt(message, place)).map((had) => forApprover(had.action)),
      })),
      unanswered: open.map(({ action: other, about }) =>
        Object.assign({ action: forApprover(other) }, about === null ? {} : { about }),
      ),
    });
    if (approval._tag === "Ask") {
      return { approval };
    }
    const asked = theirs[approval.by];
    // It may have been taken back, or said otherwise, while the model thought.
    const now = new Map((yield* holding(threadId)).map((leave) => [leave.id, leave]));
    const used = parts.flatMap(({ kind, target }) => (kind === "credential.use" ? [target] : []));
    const chosen = [...new Set(approval.leaves)];
    const named = chosen
      .flatMap((index) => leaves[index] ?? [])
      .filter(({ leave: { id, words }, of }) => {
        const current = now.get(id);
        const accounts = new Set(current?.accounts.map(whoKey));
        return (
          current?.words === words &&
          of.every((index) => accounts.has(keys[index] ?? "")) &&
          used.every((ref) => names(words, ref))
        );
      });
    const by = asked === undefined ? -1 : keys.indexOf(whoKey(asked.who));
    const its = named.find(({ of }) => of.includes(by))?.leave;
    const isGood =
      asked !== undefined &&
      its !== undefined &&
      named.length === chosen.length &&
      isForAll(named) &&
      !done.some((had) => isAt(had.message, asked.place) && isSameAction(had.action, action));
    if (!isGood) {
      yield* Effect.logInfo("The person is asked: what the approver names does not let others have this done", {
        threadId,
        target: action.target,
      });
      return { approval: { _tag: "Ask" } };
    }
    allowed = [...allowed, { action, message: asked.place }].slice(-MOST_KEPT);
    return {
      approval,
      asked: { mayAskId: its.id, words: its.words, name: nameOf(by, asked.who), message: asked.place },
    };
  }, oneByOne);
});
