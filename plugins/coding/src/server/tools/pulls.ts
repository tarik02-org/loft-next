import type { ThreadId } from "@loft/domain/Thread";
import { Caller } from "@loft/plugin/server/Caller";
import { Tools } from "@loft/plugin/server/Tools";
import * as Iso from "@loft/utils/Iso";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Checked, PullState, MergeMethod, Verdict, isOver, mergesToo, unstacksToo } from "../../contract/Forge.ts";
import type { ItemRef, PullItem } from "../../contract/Forge.ts";
import { PullEvent } from "../news.ts";
import { refused } from "../usable.ts";
import { LogPart, diffOf, logOf, wantedOf } from "./answer.ts";
import { Commented, PullListed, PullOpened, PullRead, PullUpdated, Watched } from "./answers.ts";
import { BY, Changes, Given, GivenReviewers, Reviewers, makeChanging } from "./changing.ts";
import { As, State, Text, Words, makeKit, tool } from "./kit.ts";
import { CodeSaid, placeOf } from "./reviewing.ts";
import { Files, SHOWING } from "./picturing.ts";
import { makeLinkTools } from "./links.ts";
import { makeTelling } from "./telling.ts";

const Pull = {
  pull: Schema.optionalKey(Schema.String),
  ...As,
};
const Repository = {
  repository: Schema.optionalKey(Schema.String),
  ...As,
};

const listedAs = (pull: PullItem, nameOf: (ref: ItemRef) => string): typeof PullListed.Type => ({
  pull: nameOf(pull.ref),
  title: pull.title,
  state: pull.state,
  by: pull.author?.login ?? null,
  head: pull.head,
  base: pull.base,
  ...(pull.stack === undefined ? {} : { stack: pull.stack }),
  updated: Iso.of(pull.updatedAt),
});

const HOW_TO_WAIT =
  "To wait for its checks or an answer, `pulls__watch` it and end your turn: you are woken, so never poll. In a script, `tools.wait_for_pull({ pull })` waits for the checks.";

/** What agents do with pull requests. */
export const pullTools = Tools.addMade(
  Effect.gen(function* () {
    const {
      accounts,
      links,
      linkOf,
      using,
      reading,
      meant,
      naming,
      named,
      outgoing,
      picturing,
      showsIn,
      whereIs,
      areUseful,
      comment,
      given,
      linkMade,
      watch,
      stopWatching,
    } = yield* makeKit();
    const { changeOf, give } = makeChanging({ accounts, outgoing });
    const telling = yield* makeTelling();

    const knowHowToWait = new Set<ThreadId>();
    /** Once in a thread. What a script is told, its agent may never see. */
    const tellHowToWait = Effect.fnUntraced(function* (inScript: boolean) {
      const { threadId, isSubagent } = yield* Caller;
      if (isSubagent || knowHowToWait.has(threadId)) {
        return {};
      }

      if (!inScript) {
        knowHowToWait.add(threadId);
      }
      return { said: HOW_TO_WAIT };
    });

    return {
      set: "pulls",
      areUseful: areUseful("code"),
      instructions: `For pull requests (merge requests) and their checks, use the \`pulls__\` tools: Loft is signed in for them. A \`pull\` is \`acme/app#12\` or an address, or else the one that this conversation is about; a \`repository\` is \`acme/app\`, or else the one checked out here. Name an \`account\` only if it matters which. ${SHOWING}`,
      tools: [
        tool({
          name: "list",
          category: "read",
          description: "Lists the pull requests of a repository, those changed last first.",
          input: Schema.Struct({
            ...Repository,
            state: State,
            text: Words,
            isMine: Schema.optionalKey(Schema.Boolean),
            awaitsMe: Schema.optionalKey(Schema.Boolean.annotate({ description: "Those that wait for your review" })),
          }),
          output: Schema.Array(PullListed),
          run: Effect.fnUntraced(function* ({ repository, account, state = "open", ...wanted }) {
            const { threadId } = yield* Caller;
            const pulls = yield* using(meant.repository("code", repository, account), (at) =>
              reading.pulls(at, { ...wanted, state }, threadId),
            );
            const nameOf = yield* naming;
            return pulls.map((pull) => listedAs(pull, nameOf));
          }),
        }),
        tool({
          name: "read",
          category: "read",
          description: "Reads a pull request: how it is, its checks, and all that was said about it.",
          input: Schema.Struct(Pull),
          output: PullRead,
          run: Effect.fnUntraced(function* ({ pull, account }, { inScript }) {
            const { threadId } = yield* Caller;
            return yield* using(
              meant.item(pull, "pull", account),
              Effect.fnUntraced(function* (ref) {
                const { pull: name, url, ...read } = yield* telling.pull(ref, threadId);
                const isRunning = !isOver(read.state) && read.checks.some(({ state }) => state === "pending");
                const mayPoll = isRunning && (yield* linkOf(ref))?.isWatched !== true;
                return { pull: name, url, ...(mayPoll ? yield* tellHowToWait(inScript) : {}), ...read };
              }),
            );
          }),
        }),
        tool({
          name: "read_diff",
          category: "read",
          description:
            "Reads what a pull request changes, as a diff. Generated and vendored files are only named, unless `files` has them.",
          input: Schema.Struct({
            ...Pull,
            files: Schema.optionalKey(
              Schema.Array(Schema.String).annotate({ description: "Only these, by their paths; all without it." }),
            ),
          }),
          output: Schema.String,
          run: Effect.fnUntraced(function* ({ pull, account, files }, { inScript }) {
            const { threadId } = yield* Caller;
            const all = yield* using(meant.item(pull, "pull", account), (ref) => reading.files(ref, threadId));
            return diffOf(
              all.filter(({ path }) => files === undefined || files.includes(path)),
              { inScript, areAsked: files !== undefined },
            );
          }),
        }),
        tool({
          name: "read_check_log",
          category: "read",
          description:
            "Reads what a check printed: where it failed, or else the end. `text` or `from` get another part.",
          input: Schema.Struct({
            ...Pull,
            check: Schema.String.annotate({ description: "Its `check` in `pulls__read`." }),
            ...LogPart,
          }),
          output: Schema.String,
          run: Effect.fnUntraced(function* ({ pull, account, check, ...part }, { inScript }) {
            const { threadId } = yield* Caller;
            const log = yield* using(meant.item(pull, "pull", account), (ref) =>
              reading.checkLog(ref, check, wantedOf(part, inScript), threadId),
            );
            return logOf(log);
          }),
        }),
        tool({
          name: "open",
          category: "write",
          description: "Opens a pull request for a branch that is pushed. This conversation is about it from then on.",
          input: Schema.Struct({
            ...Repository,
            title: Schema.NonEmptyString,
            body: Schema.String.annotate({ description: "Markdown." }),
            head: Schema.optionalKey(
              Schema.String.annotate({ description: "The branch with the changes; the one checked out without it." }),
            ),
            base: Schema.optionalKey(
              Schema.String.annotate({ description: "The branch they go into; the main one without it." }),
            ),
            isDraft: Schema.optionalKey(Schema.Boolean),
            stack: Schema.optionalKey(
              Schema.Boolean.annotate({
                description: "With `false` it is not stacked on the open one whose branch `base` is.",
              }),
            ),
            ...Given,
            ...GivenReviewers,
            ...Files,
          }),
          output: PullOpened,
          shows: ({ repository, account, body, files }, { callId }) =>
            picturing.shows(
              { files, texts: [body] },
              {
                goal: meant.repository("code", repository, account),
                called: (at) => Effect.succeed(`a new pull request in ${at.repository}`),
              },
              callId,
            ),
          run: Effect.fnUntraced(function* (
            { repository, account, title, body, head, base, isDraft = false, stack: isStacked = true, files, ...more },
            { callId, inScript },
          ) {
            const { threadId } = yield* Caller;
            const {
              ref,
              url,
              stack,
              refused: left = [],
            } = yield* using(
              meant.repository("code", repository, account),
              Effect.fnUntraced(function* ({ accountId, repository: name, branch }) {
                const from = head ?? branch;
                if (from === null) {
                  return yield* refused("No branch is checked out there. Say which one has the changes, in `head`.");
                }
                const shown = yield* picturing.put({ accountId, repository: name }, { files, texts: [body] }, callId);
                const written = shown(yield* outgoing(accountId, body));
                const { number, ...opened } = yield* accounts.askCode(
                  accountId,
                  (code, host) =>
                    code.openPull(
                      { ...host, repository: name },
                      { title, body: written, head: from, base, isDraft, isStacked },
                    ),
                  threadId,
                );
                return {
                  ...opened,
                  ref: { accountId, repository: name, kind: "pull", number } satisfies ItemRef,
                };
              }),
            );
            const lacking = yield* give(
              more,
              Effect.fnUntraced(function* (wanted) {
                const now = yield* links.updatePull(ref, yield* changeOf(ref, wanted), threadId);
                yield* given(ref, now.reviewers, wanted.reviewers?.add);
                yield* given(ref, now.assignees, wanted.assignees?.add);
              }),
            );
            const missing = [...left, ...lacking];
            yield* linkMade(ref);
            return {
              pull: yield* named(ref),
              url,
              ...(yield* tellHowToWait(inScript)),
              ...(stack === undefined ? {} : { stack }),
              ...(missing.length === 0 ? {} : { refused: missing }),
            };
          }),
        }),
        tool({
          name: "update",
          category: "write",
          description: `Changes of a pull request only what you give. ${BY}`,
          input: Schema.Struct({
            ...Pull,
            ...Changes,
            ...Reviewers,
            base: Schema.optionalKey(Schema.NonEmptyString),
            isDraft: Schema.optionalKey(Schema.Boolean),
            stack: Schema.optionalKey(
              Schema.Boolean.annotate({
                description:
                  "`true` stacks it on the open one whose branch it goes into; `false` takes its whole stack apart",
              }),
            ),
            ...Files,
          }),
          output: PullUpdated,
          shows: Effect.fnUntraced(function* ({ pull, account, stack, body, files }, asking) {
            const pictures = yield* showsIn("pull", { name: pull, account, files, texts: [body] }, asking);
            if (stack !== false) {
              return pictures;
            }
            const { threadId } = yield* Caller;
            const read = yield* using(meant.item(pull, "pull", account), (ref) => reading.pull(ref, threadId));
            const doubts = [unstacksToo(read, yield* naming), pictures.doubt].filter((one) => one !== undefined);
            return { ...pictures, ...(doubts.length === 0 ? {} : { doubt: doubts.join("\n") }) };
          }),
          run: Effect.fnUntraced(function* ({ pull, account, stack: isStacked, files, ...wanted }, { callId }) {
            const { threadId } = yield* Caller;
            return yield* using(
              meant.item(pull, "pull", account),
              Effect.fnUntraced(function* (ref) {
                const shown = yield* picturing.put(ref, { files, texts: [wanted.body] }, callId);
                const change = yield* changeOf(
                  ref,
                  { ...wanted, ...(isStacked === undefined ? {} : { isStacked }) },
                  shown,
                );
                const now = yield* links.updatePull(ref, change, threadId);
                yield* given(ref, now.reviewers, change.reviewers?.add);
                yield* given(ref, now.assignees, change.assignees?.add);
                return {
                  pull: yield* named(ref),
                  url: now.url,
                  title: now.title,
                  state: now.state,
                  base: now.base,
                  ...(now.stack === undefined ? {} : { stack: now.stack }),
                  reviewers: now.reviewers.map(({ login }) => login),
                  assigned: now.assignees.map(({ login }) => login),
                  labels: now.labels.map(({ name }) => name),
                };
              }),
            );
          }),
        }),
        tool({
          name: "merge",
          category: "dangerous",
          description:
            "Merges a pull request, and with one of a stack all open ones below it. Without `method`, in the first way that its repository allows. You are not woken for it.",
          input: Schema.Struct({
            ...Pull,
            method: Schema.optionalKey(MergeMethod),
            commit: Schema.optionalKey(Schema.NonEmptyString.annotate({ description: "Merge only this commit" })),
          }),
          output: Schema.String,
          shows: Effect.fnUntraced(function* ({ pull, account }) {
            const { threadId } = yield* Caller;
            const read = yield* using(meant.item(pull, "pull", account), (ref) => reading.pull(ref, threadId));
            return {
              about: `${read.title} (${read.head} → ${read.base})`,
              doubt: mergesToo(read, yield* naming),
              ...(yield* whereIs(Effect.succeed(read.ref))),
            };
          }),
          run: Effect.fnUntraced(function* ({ pull, account, method, commit }) {
            const { threadId } = yield* Caller;
            const outcome = yield* using(meant.item(pull, "pull", account), (ref) =>
              links.merge(
                ref,
                { ...(method === undefined ? {} : { method }), ...(commit === undefined ? {} : { commit }) },
                threadId,
              ),
            );
            return outcome === "merged"
              ? "Merged"
              : "It is in the merge queue of its repository, and not merged yet. `pulls__watch` wakes you when it is.";
          }),
        }),
        tool({
          name: "comment",
          category: "write",
          description: "Comments on a pull request, or answers and settles a discussion about its code.",
          input: Schema.Struct({
            ...Pull,
            text: Schema.optionalKey(Text),
            discussion: Schema.optionalKey(
              Schema.String.annotate({ description: "The `discussion` in `pulls__read` that it answers." }),
            ),
            isResolved: Schema.optionalKey(
              Schema.Boolean.annotate({ description: "Settles the discussion, or opens it again" }),
            ),
            ...Files,
          }),
          output: Commented,
          shows: ({ pull, account, text, files }, asking) =>
            showsIn("pull", { name: pull, account, files, texts: [text] }, asking),
          run: Effect.fnUntraced(function* ({ pull, account, text, discussion, isResolved, files }, call) {
            const { threadId } = yield* Caller;
            if (text === undefined && isResolved === undefined) {
              return yield* refused("Say `text`, or whether the discussion `isResolved`.");
            }
            if (isResolved !== undefined && discussion === undefined) {
              return yield* refused("Say which `discussion` it is.");
            }
            if (text === undefined && files !== undefined && files.length > 0) {
              return yield* refused("Say `text`, which shows the pictures.");
            }
            const written =
              text === undefined
                ? { url: null }
                : yield* comment("pull", { name: pull, account, files, said: { body: text, discussion } }, call);
            if (isResolved === undefined || discussion === undefined) {
              return written;
            }
            // Threads hear nothing of it, so nothing has to be noted.
            const resolved = using(meant.item(pull, "pull", account), (ref) =>
              accounts.askCode(
                ref.accountId,
                (code, host) => code.resolve({ ...host, ...ref }, { discussion, isResolved }),
                threadId,
              ),
            ).pipe(Effect.as(written));
            if (text === undefined) {
              return yield* resolved;
            }
            // The answer stands there by now, and must not be written again.
            return yield* Effect.catchTag(resolved, "ForgeProblem", (error) =>
              Effect.succeed({ ...written, refused: [`isResolved: ${error.detail}`] }),
            );
          }),
        }),
        tool({
          name: "review",
          category: "write",
          description: "Reviews a pull request as a whole, with comments on lines and on files.",
          input: Schema.Struct({
            ...Pull,
            commit: Schema.NonEmptyString.annotate({ description: "Its `commit` when you read it" }),
            verdict: Verdict,
            text: Schema.optionalKey(Text),
            comments: Schema.optionalKey(Schema.Array(CodeSaid)),
            ...Files,
          }),
          output: Commented,
          shows: ({ pull, account, text, comments = [], files }, asking) =>
            showsIn("pull", { name: pull, account, files, texts: [text, ...comments.map((one) => one.text)] }, asking),
          run: Effect.fnUntraced(function* (
            { pull, account, commit, verdict, text = "", comments = [], files },
            { callId },
          ) {
            const { threadId } = yield* Caller;
            if (text === "" && (verdict === "requestChanges" || (verdict === "comment" && comments.length === 0))) {
              return yield* refused("Say what you think of it in `text`.");
            }
            return yield* using(
              meant.item(pull, "pull", account),
              Effect.fnUntraced(function* (ref) {
                const changed = comments.length === 0 ? [] : yield* reading.files(ref, threadId);
                const said = yield* Effect.forEach(comments, (one) =>
                  Effect.all({ code: placeOf(one, changed, commit), body: outgoing(ref.accountId, one.text) }),
                );
                const texts = [text, ...comments.map((one) => one.text)];
                const shown = yield* picturing.put(ref, { files, texts }, callId);
                const placed = said.map(({ code, body: words }) => ({ code, body: shown(words) }));
                const body = shown(yield* outgoing(ref.accountId, text));
                const { url, refused: missing } = yield* links.review(
                  ref,
                  { verdict, body, commit, comments: placed },
                  threadId,
                );
                return { url, ...(missing === undefined ? {} : { refused: missing }) };
              }),
            );
          }),
        }),
        tool({
          name: "rerun_checks",
          category: "write",
          description: "Runs the failed checks of a pull request again, or one. `pulls__watch` wakes you as they end.",
          input: Schema.Struct({
            ...Pull,
            check: Schema.optionalKey(Schema.String.annotate({ description: "Its `check` in `pulls__read`" })),
          }),
          output: Schema.String,
          shows: ({ pull, account }) => whereIs(meant.item(pull, "pull", account)),
          run: Effect.fnUntraced(function* ({ pull, account, check }) {
            const { threadId } = yield* Caller;
            const names = yield* using(meant.item(pull, "pull", account), (ref) =>
              links.rerun(ref, check, { threadId }),
            ).pipe(
              Effect.catchReason("ForgeProblem", "Early", (_, error) =>
                refused(`${error.detail} End your turn with \`pulls__watch\`: it wakes you then.`),
              ),
            );
            return `Runs again: ${names.join(", ")}`;
          }),
        }),
        tool({
          name: "wait_for_pull",
          knownAs: "wait_for_pull",
          rareFor: "waiting for checks in a script",
          category: "read",
          description:
            "Only in a script: waits until the checks pass or fail, or the pull request closes or merges. Answers at once if so already. Does not replace or stop a separate watch. Give its commit to `pulls__merge` to merge only that revision.",
          input: Schema.Struct(Pull),
          output: Schema.Struct({ state: PullState, checked: Schema.NullOr(Checked), commit: Schema.String }),
          run: Effect.fnUntraced(function* ({ pull, account }, { inScript }) {
            if (!inScript) {
              return yield* refused("Use `wait_for_pull` in a script, or `pulls__watch` and end your turn.");
            }
            const { threadId } = yield* Caller;
            return yield* using(meant.item(pull, "pull", account), (ref) =>
              Effect.catchTag(links.waitForPull(threadId, ref), "NotFound", Effect.die),
            );
          }),
        }),
        ...(yield* makeLinkTools("pull")),
        tool({
          name: "watch",
          category: "read",
          description:
            'Wakes you when the checks of a pull request end, somebody comments or reviews, it conflicts, or it is merged or closed. Answers how it is now. End your turn then: it goes on until it is merged or closed. Use `on: ["merged", "closed"]` to wake only then. Other updates come as news on your next turn. Watch again to replace the note and filter; omit `on` for all events.',
          input: Schema.Struct({
            ...Pull,
            on: Schema.optionalKey(Schema.NonEmptyArray(PullEvent)),
            note: Schema.String.annotate({ description: "What you want to do then" }),
            passive: Schema.optionalKey(
              Schema.Boolean.annotate({
                description:
                  "Set true only for notifications after your work is done. Otherwise this watch holds up finish. Watch again to change it without stopping wakeups.",
              }),
            ),
          }),
          output: Watched,
          run: ({ pull, account, note, on, passive }) => watch("pull", { name: pull, account, note, on, passive }),
        }),
        tool({
          name: "stop_watching",
          category: "read",
          description: "Stops the watch but keeps the pull request linked to this thread.",
          input: Schema.Struct({ pull: Pull.pull }),
          output: Schema.String,
          run: ({ pull }) => stopWatching("pull", pull),
        }),
      ],
    };
  }),
);
