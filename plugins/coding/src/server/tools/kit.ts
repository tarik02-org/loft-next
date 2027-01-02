import type { PluginAction } from "@loft/domain/Access";
import * as Tool from "@loft/engine/Tool";
import { Caller } from "@loft/plugin/server/Caller";
import { People } from "@loft/plugin/server/People";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import * as Iso from "@loft/utils/Iso";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { ItemList, commentsOf, isFor, isOver, isSameRepository, itemKey } from "../../contract/Forge.ts";
import type {
  Ability,
  AccountId,
  Entry,
  ForgeProblem,
  IssueItem,
  ItemRef,
  Person,
  RelatedIssue,
} from "../../contract/Forge.ts";
import { Accounts } from "../../contract/Accounts.ts";
import { Forges } from "../Forges.ts";
import type { WatchEvents } from "../news.ts";
import { Links } from "../Links.ts";
import type { Said } from "../Links.ts";
import { Repositories } from "../Repositories.ts";
import { abilitiesOf } from "../abilities.ts";
import { makeMeaning } from "../meaning.ts";
import { makeMeet, meeting } from "../people.ts";
import { makeReading } from "../reading.ts";
import { refused } from "../usable.ts";
import { answerOf } from "./answer.ts";
import type { Said as SaidOf } from "./answers.ts";
import { makePicturing } from "./picturing.ts";
import type { Files } from "./picturing.ts";

export const said = (entry: Entry): SaidOf => ({
  ...(entry._tag === "Discussion"
    ? {
        discussion: entry.id,
        file: entry.path,
        ...(entry.place === undefined
          ? entry.isOnFile
            ? { isOnFile: true }
            : { line: entry.line }
          : { place: entry.place }),
        ...(entry.isResolved ? { isResolved: true } : {}),
        ...(entry.isOutdated ? { isOutdated: true } : {}),
      }
    : entry._tag === "Reviewed"
      ? { review: entry.verdict }
      : {}),
  comments: commentsOf(entry).map(({ author, at, body }) => ({
    by: author?.login ?? "somebody",
    at: Iso.of(at),
    text: body,
  })),
});

/** Answers an agent, and keeps with the call whom it was told of. */
export const answering = <Answer extends Schema.Json, R>(run: Effect.Effect<Answer, ForgeProblem, R>) =>
  meeting(run).pipe(
    Effect.map(({ answer, people }): Tool.Valued<Answer> & Tool.ToolOutput => ({
      value: answer,
      text: answerOf(answer),
      ...(people.length === 0 ? {} : { people }),
    })),
    Effect.catchTag("ForgeProblem", (problem) => Effect.fail(Tool.toFailure(problem))),
  );

/** What only some hosts say of issues. */
export const trackedOf = ({ status, type, priority }: Pick<IssueItem, "status" | "type" | "priority">) => ({
  ...(status === undefined ? {} : { status: status.name }),
  ...(type === undefined ? {} : { type }),
  ...(priority === undefined ? {} : { priority }),
});

export const As = {
  /** What it is for is said once, in the instructions. */
  account: Schema.optionalKey(Schema.String),
};
export const Text = Schema.NonEmptyString.annotate({ description: "Markdown." });
export const Words = Schema.optionalKey(Schema.String.annotate({ description: "Words that are in it" }));
export const State = Schema.optionalKey(ItemList.annotate({ description: "`open` without it." }));

export const tool = <Input, Encoded, Output extends Schema.Json>({
  run,
  shows,
  asks,
  ...options
}: {
  readonly name: string;
  readonly knownAs?: string;
  readonly category: PluginTool.PluginTool["category"];
  readonly mayBeUsual?: true;
  readonly description: string;
  readonly input: Schema.Codec<Input, Encoded>;
  /** `Schema.String` for what is only to be read. */
  readonly output: Schema.Codec<Output, Schema.Json>;
  readonly shows?: (
    input: Input,
    asking: Pick<PluginTool.Asking, "callId">,
  ) => Effect.Effect<PluginTool.Shown, ForgeProblem, Caller>;
  readonly asks?: {
    readonly action: PluginAction;
    readonly mayBeForOthers?: true;
    readonly of: (
      input: Input,
      asking: PluginTool.Asking,
    ) => Effect.Effect<ReadonlyArray<PluginTool.Intent>, ForgeProblem, Caller>;
  };
  readonly rareFor?: string;
  readonly leavable?: boolean;
  readonly run: (input: Input, call: PluginTool.PluginCall) => Effect.Effect<NoInfer<Output>, ForgeProblem, Caller>;
}): PluginTool.PluginTool =>
  PluginTool.make<Input, Encoded, Output>({
    ...options,
    ...(shows === undefined
      ? {}
      : { shows: (input, asking) => Effect.catchTag(shows(input, asking), "ForgeProblem", Tool.toFailure) }),
    ...(asks === undefined
      ? {}
      : {
          asks: {
            ...asks,
            of: (input, asking) => Effect.catchTag(asks.of(input, asking), "ForgeProblem", Tool.toFailure),
          },
        }),
    // SAFETY: an `Output` is JSON, so it is something, which the type of an answer asks of one that is not known yet.
    run: (input, call) =>
      answering(run(input, call)) as Effect.Effect<Tool.Answer<NoInfer<Output>>, Tool.ToolFailure, Caller>,
  });

/** What an agent says of the item that it writes into. */
interface InItem {
  readonly name: string | undefined;
  readonly account: string | undefined;
  readonly files: typeof Files.files.Type | undefined;
}

/** What the tools have in common. */
export const makeKit = Effect.fn("makeKit")(function* () {
  const accounts = yield* Accounts;
  const forges = yield* Forges;
  const links = yield* Links;
  const people = yield* People;
  const { using } = yield* Repositories;
  const reading = yield* makeReading();
  const meet = yield* makeMeet();
  const picturing = yield* makePicturing();
  const meant = yield* makeMeaning();
  const { naming } = meant;
  /** What one is called. */
  const named = (ref: ItemRef) => Effect.map(naming, (nameOf) => nameOf(ref));
  /** A text of an agent as it goes to the host of the account: whom it names is named there as the host does it. */
  const outgoing = Effect.fnUntraced(function* (accountId: AccountId, text: string) {
    const account = (yield* accounts.list).find(({ id }) => id === accountId);
    return account === undefined ? text : yield* people.written(text, { service: account.kind, key: accountId });
  });

  /** The link of the thread to this one. */
  const linkOf = Effect.fnUntraced(function* (ref: ItemRef) {
    const { threadId } = yield* Caller;
    const all = yield* accounts.list;
    const keyOf = (one: ItemRef) => itemKey(all.find(({ id }) => id === one.accountId)?.address, one);

    // Another account may stand in for that of the link, and the repository be written in other letters.
    return (yield* links.ofThread(threadId)).find((one) => keyOf(one.ref) === keyOf(ref));
  });

  /** Where it is done, for an approver. The key of a project in a tracker is a part of each of its names. */
  const whereIs = Effect.fnUntraced(function* (goal: Effect.Effect<ItemRef, ForgeProblem, Caller>) {
    const caller = yield* Caller;
    const repository = Effect.gen(function* () {
      const ref = yield* goal;
      const { accountId, repository: name, kind, number } = ref;
      if (!name.includes("/")) {
        return undefined;
      }
      const address = (yield* accounts.list).find(({ id }) => id === accountId)?.address;
      const here = yield* links.checkouts(caller.projectId);
      const isOfProject = here.some((one) => one.address === address && isSameRepository(one.repository, name));
      const others = here.map((one) => one.repository).filter((one) => !isSameRepository(one, name));
      const numbered = (yield* links.ofThread(caller.threadId)).filter(
        (one) => one.ref.kind === kind && one.ref.number === number,
      );
      const isOfThread =
        (isOfProject || here.length === 0) && numbered.length === 1 && (yield* linkOf(ref)) !== undefined;
      return { name, number, isOfProject, isOfThread, others: [...new Set(others)].toSorted() };
    });
    return {
      repository: repository.pipe(
        Effect.provideService(Caller, caller),
        Effect.catchTag("ForgeProblem", Tool.toFailure),
      ),
    };
  });

  return {
    accounts,
    links,
    linkOf,
    whereIs,
    using,
    reading,
    meet,
    outgoing,
    picturing,
    meant,
    naming,
    named,
    /** What is known of a text, and of the pictures with it, that go into an item. */
    showsIn: Effect.fnUntraced(function* (
      kind: ItemRef["kind"],
      { name, account, ...wanted }: InItem & { readonly texts: ReadonlyArray<string | undefined> },
      { callId }: Pick<PluginTool.Asking, "callId">,
    ) {
      const goal = meant.item(name, kind, account);
      const pictures = yield* picturing.shows(wanted, { goal, called: named }, callId);
      return { ...pictures, ...(yield* whereIs(goal)) };
    }),
    /** Whether it goes through a workflow. */
    isTracked: Effect.fnUntraced(function* ({ accountId }: Pick<ItemRef, "accountId">) {
      const account = (yield* accounts.list).find(({ id }) => id === accountId);
      return account !== undefined && (yield* forges.adapters).get(account.kind)?.tracker !== undefined;
    }),
    /** Whether the thread has an account on a host that can do this. */
    areUseful: (wants: Ability) =>
      Effect.gen(function* () {
        const { projectId, threadId } = yield* Caller;
        const adapters = yield* forges.adapters;
        return (yield* accounts.hereIn(projectId, threadId)).some((account) => {
          const adapter = adapters.get(account.kind);
          return adapter !== undefined && isFor(account, adapter.forge) && abilitiesOf(adapter).includes(wants);
        });
      }),
    listed: (issues: ReadonlyArray<IssueItem>) =>
      Effect.map(naming, (nameOf) =>
        issues.map((issue) => ({
          issue: nameOf(issue.ref),
          title: issue.title,
          ...trackedOf(issue),
          by: issue.author?.login ?? null,
          ...(issue.assignees === undefined ? {} : { assigned: issue.assignees.map(({ login }) => login) }),
          labels: issue.labels.map((label) => label.name),
          updated: Iso.of(issue.updatedAt),
        })),
      ),
    relatedTo: (issue: RelatedIssue) =>
      Effect.map(named(issue.ref), (name) => ({
        issue: name,
        title: issue.title,
        ...(issue.status === undefined ? { state: issue.state } : { status: issue.status.name }),
      })),
    comment: Effect.fnUntraced(function* (
      kind: ItemRef["kind"],
      { name, account, files, said: words }: InItem & { readonly said: Said },
      { callId }: Pick<PluginTool.PluginCall, "callId">,
    ) {
      const { threadId } = yield* Caller;
      const { url } = yield* using(
        meant.item(name, kind, account),
        Effect.fnUntraced(function* (ref) {
          const shown = yield* picturing.put(ref, { files, texts: [words.body] }, callId);
          const body = shown(yield* outgoing(ref.accountId, words.body));
          return yield* links.say(ref, { ...words, body }, threadId);
        }),
      );
      return { url };
    }),
    /** Whom a call gave something to. */
    given: (ref: ItemRef, there: ReadonlyArray<Person>, names: ReadonlyArray<string> = []) =>
      meet(
        ref.accountId,
        there.filter(({ login }) => names.some((name) => name.toLowerCase() === login.toLowerCase())),
        "given",
      ),
    /** What an agent made is what its conversation is about. It is there whether or not that works. */
    linkMade: Effect.fnUntraced(function* (ref: ItemRef) {
      const { threadId, isSubagent } = yield* Caller;
      if (!isSubagent) {
        yield* Effect.ignore(links.add(threadId, ref, "agent"), {
          log: "Debug",
          message: "What an agent made was not linked",
        });
      }
    }),
    /** Has the thread woken by what happens to it, and answers how it is now. */
    watch: Effect.fnUntraced(function* (
      kind: ItemRef["kind"],
      {
        name,
        account,
        note,
        on,
        passive,
      }: {
        readonly name: string | undefined;
        readonly account: string | undefined;
        readonly note: string;
        readonly passive: boolean | undefined;
        readonly on: WatchEvents | undefined;
      },
    ) {
      const { threadId, isSubagent } = yield* Caller;
      if (isSubagent) {
        return yield* refused("A subagent cannot be woken. Leave it to the agent that gave you the task.");
      }
      const link = yield* using(meant.item(name, kind, account), (ref) =>
        // Its own thread is there.
        Effect.catchTag(links.add(threadId, ref, "watch"), "NotFound", Effect.die),
      );
      if (link.glance !== null && isOver(link.glance.state)) {
        return { now: { ...link.glance, isWatched: false }, said: "It is over, so you are not woken by it" };
      }
      yield* links.watch(link.id, true, note, on, passive);
      return {
        now: { ...link.glance, isWatched: true },
        ...(passive === true
          ? {}
          : { said: "Once nothing else is left to do, end your turn: you are woken when something happens." }),
      };
    }),
    stopWatching: Effect.fnUntraced(function* (kind: ItemRef["kind"], name: string | undefined) {
      // One that is linked is meant with the account of the link.
      const link = yield* linkOf(yield* meant.item(name, kind, undefined));
      if (link === undefined || !link.isWatched) {
        return "It was not watched";
      }
      yield* links.watch(link.id, false);
      return "It is not watched any more";
    }),
  };
});
