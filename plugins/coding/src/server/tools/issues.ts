import { Tools } from "@loft/plugin/server/Tools";
import { Caller } from "@loft/plugin/server/Caller";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { ItemRef } from "../../contract/Forge.ts";
import { Commented, IssueCreated, IssueListed, IssueRead, IssueUpdated, Watched } from "./answers.ts";
import { IssueEvent } from "../news.ts";
import { refused } from "../usable.ts";
import { BY, Changes, Given, makeChanging } from "./changing.ts";
import { As, makeKit, State, Text, tool, Words } from "./kit.ts";
import { Files, SHOWING } from "./picturing.ts";
import { makeLinkTools } from "./links.ts";
import { makeTelling } from "./telling.ts";

const Issue = {
  // What it is, the instructions say.
  issue: Schema.optionalKey(Schema.String),
  ...As,
};

const has = (names: ReadonlyArray<string>, name: string) =>
  names.some((one) => one.toLowerCase() === name.toLowerCase());

/** What agents do with issues, wherever they are. */
export const issueTools = Tools.addMade(
  Effect.gen(function* () {
    const kit = yield* makeKit();
    const {
      accounts,
      links,
      using,
      reading,
      meant,
      named,
      listed,
      given,
      meet,
      outgoing,
      picturing,
      showsIn,
      isTracked,
      areUseful,
      comment,
      linkMade,
      watch,
      stopWatching,
    } = kit;
    const { changeOf, labels: labelsThere, people } = makeChanging(kit);
    const telling = yield* makeTelling();
    return {
      set: "issues",
      areUseful: areUseful("issues"),
      instructions: `For issues use the \`issues__\` tools: Loft is signed in for them. An \`issue\` is \`acme/app#12\`, an address, or \`ABC-12\` in Jira, or else the one that this conversation is about. In Jira the \`repository\` is the key of a project. ${SHOWING}`,
      tools: [
        tool({
          name: "list",
          category: "read",
          description: "Lists the issues of a repository or a project, those changed last first.",
          input: Schema.Struct({
            repository: Schema.optionalKey(Schema.String),
            state: State,
            ...As,
          }),
          output: Schema.Array(IssueListed),
          run: Effect.fnUntraced(function* ({ repository, account, state = "open" }) {
            const { threadId } = yield* Caller;
            const issues = yield* using(meant.repository("issues", repository, account), (at) =>
              reading.issues(at, { state }, threadId),
            );
            return yield* listed(issues);
          }),
        }),
        tool({
          name: "search",
          category: "read",
          description:
            "Finds issues by words, those changed last first: in a `repository`, or without it in all of a tracker such as Jira if there is one.",
          input: Schema.Struct({
            repository: Schema.optionalKey(Schema.String),
            text: Words,
            isMine: Schema.optionalKey(
              Schema.Boolean.annotate({ description: "Only those that are assigned to the account" }),
            ),
            state: State,
            query: Schema.optionalKey(
              Schema.String.annotate({
                description:
                  "In the query language of a tracker, which is named beside its account. The other conditions do not count then.",
              }),
            ),
            ...As,
          }),
          output: Schema.Array(IssueListed),
          run: Effect.fnUntraced(function* ({ repository, account, query, state = "open", ...words }) {
            const { threadId } = yield* Caller;
            const wanted = { ...words, state };
            if (query !== undefined || (repository === undefined && (yield* meant.hasTracker(account)))) {
              const { id: accountId } = yield* meant.host("tracker", account);
              return yield* listed(
                yield* reading.search(accountId, query === undefined ? wanted : { query }, threadId),
              );
            }
            return yield* listed(
              yield* using(meant.repository("issues", repository, account), (at) =>
                reading.issues(at, wanted, threadId),
              ),
            );
          }),
        }),
        tool({
          name: "create",
          category: "write",
          description: `Creates an issue. This conversation is about it from then on. ${BY} In a tracker, one person by name or email address too.`,
          input: Schema.Struct({
            repository: Schema.optionalKey(Schema.String),
            title: Schema.NonEmptyString,
            body: Schema.String.annotate({ description: "Markdown." }),
            ...Given,
            type: Schema.optionalKey(
              Schema.String.annotate({
                description: "Of a tracker, as are `parent` and `priority`: such as `Bug`, what is usual without it.",
              }),
            ),
            parent: Schema.optionalKey(Schema.String.annotate({ description: "What it is a part of, as `ABC-12`." })),
            priority: Schema.optionalKey(Schema.String),
            ...Files,
            ...As,
          }),
          output: IssueCreated,
          shows: ({ repository, account, body, files }, { callId }) =>
            picturing.shows(
              { files, texts: [body] },
              {
                goal: meant.repository("issues", repository, account),
                called: (at) => Effect.succeed(`a new issue in ${at.repository}`),
              },
              callId,
            ),
          run: Effect.fnUntraced(function* (
            { repository: at, account, title, body, labels = [], files, ...more },
            { callId },
          ) {
            const { threadId } = yield* Caller;
            const { assignees = [], type, parent, priority } = more;
            const made = yield* using(
              meant.repository("issues", at, account),
              Effect.fnUntraced(function* ({ accountId, repository }) {
                const isOfTracker = yield* isTracked({ accountId });
                if (!isOfTracker && [type, parent, priority].some((one) => one !== undefined)) {
                  return yield* refused("There an issue has no `type`, `parent` or `priority`.");
                }
                const wanted = {
                  labels: (yield* labelsThere({ accountId, repository }, { add: labels })).add,
                  // A tracker finds them itself.
                  assignees: isOfTracker ? assignees : (yield* people(accountId, { add: assignees })).add,
                };
                const pictures = { files, texts: [body] };
                const written = yield* outgoing(accountId, body);
                const comesFirst = yield* picturing.needItem({ accountId }, files);
                const first = comesFirst
                  ? yield* Effect.as(
                      picturing.check({ accountId, repository }, pictures, callId),
                      picturing.without(written, files),
                    )
                  : (yield* picturing.put({ accountId, repository }, pictures, callId))(written);
                const issue = { title, body: first, type, parent, priority, ...wanted };
                const created = yield* accounts.askIssues(
                  accountId,
                  (issues, host) => issues.create({ ...host, repository }, issue),
                  threadId,
                );
                const ref: ItemRef = { accountId, repository, kind: "issue", number: created.number };
                // It is there by now, whatever comes of its pictures, and must not be made again.
                const lost = !comesFirst
                  ? []
                  : yield* picturing.put(ref, pictures, callId).pipe(
                      Effect.flatMap((shown) =>
                        accounts.askIssues(
                          accountId,
                          (issues, host) => issues.update({ ...host, ...ref }, { body: shown(written) }),
                          threadId,
                        ),
                      ),
                      Effect.as([]),
                      Effect.catchTag("ForgeProblem", ({ detail }) =>
                        Effect.succeed([`files: ${detail} The issue is there without the pictures.`]),
                      ),
                    );
                yield* meet(accountId, created.assignees, "given");
                const [logins, labelled] = [
                  created.assignees.map(({ login }) => login),
                  created.labels.map(({ name }) => name),
                ];
                return {
                  ref,
                  url: created.url,
                  missing: [
                    ...lost,
                    ...wanted.labels
                      .filter((one) => !has(labelled, one))
                      .map((one) => `The label "${one}" was not given`),
                    // A tracker may call them otherwise than they were named.
                    ...(isOfTracker ? [] : wanted.assignees.filter((one) => !has(logins, one))).map(
                      (one) => `${one} was not assigned`,
                    ),
                  ],
                };
              }),
            );
            yield* linkMade(made.ref);
            return {
              issue: yield* named(made.ref),
              url: made.url,
              ...(made.missing.length === 0 ? {} : { refused: made.missing }),
            };
          }),
        }),
        tool({
          name: "read",
          category: "read",
          description: "Reads an issue and all that was said about it.",
          input: Schema.Struct({
            ...Issue,
          }),
          output: IssueRead,
          run: Effect.fnUntraced(function* ({ issue, account }) {
            const { threadId } = yield* Caller;
            return yield* using(meant.item(issue, "issue", account), (ref) => telling.issue(ref, threadId));
          }),
        }),
        tool({
          name: "comment",
          category: "write",
          description: "Comments on an issue.",
          input: Schema.Struct({ ...Issue, text: Text, ...Files }),
          output: Commented,
          shows: ({ issue, account, text, files }, asking) =>
            showsIn("issue", { name: issue, account, files, texts: [text] }, asking),
          run: ({ issue, account, text, files }, call) =>
            comment("issue", { name: issue, account, files, said: { body: text, discussion: undefined } }, call),
        }),
        tool({
          name: "update",
          category: "write",
          description: `Changes of an issue only what you give. ${BY}`,
          input: Schema.Struct({ ...Issue, ...Changes, ...Files }),
          output: IssueUpdated,
          shows: ({ issue, account, body, files }, asking) =>
            showsIn("issue", { name: issue, account, files, texts: [body] }, asking),
          run: Effect.fnUntraced(function* ({ issue, account, files, ...wanted }, { callId }) {
            const { threadId } = yield* Caller;
            return yield* using(
              meant.item(issue, "issue", account),
              Effect.fnUntraced(function* (ref) {
                if ((wanted.state !== undefined || wanted.assignees !== undefined) && (yield* isTracked(ref))) {
                  return yield* refused(
                    "There an issue is closed and opened with `issues__move`, and given to somebody with `issues__assign`.",
                  );
                }
                const shown = yield* picturing.put(ref, { files, texts: [wanted.body] }, callId);
                const change = yield* changeOf(ref, wanted, shown);
                const now = yield* links.updateIssue(ref, change, threadId);
                yield* given(ref, now.assignees, change.assignees?.add);
                return {
                  issue: yield* named(ref),
                  url: now.url,
                  title: now.title,
                  state: now.state,
                  ...(now.status === undefined ? {} : { status: now.status.name }),
                  assigned: now.assignees.map(({ login }) => login),
                  labels: now.labels.map(({ name }) => name),
                };
              }),
            );
          }),
        }),
        ...(yield* makeLinkTools("issue")),
        tool({
          name: "watch",
          category: "read",
          description:
            "Wakes you when somebody comments on an issue, changes its status or assigns it. Answers how it is now. End your turn then: it goes on until the issue is closed. Use `on` to wake only on selected events. Other updates come as news on your next turn. Watch again to replace the note and filter; omit `on` for all events.",
          input: Schema.Struct({
            ...Issue,
            on: Schema.optionalKey(Schema.NonEmptyArray(IssueEvent)),
            note: Schema.String.annotate({ description: "What you want to do then" }),
            passive: Schema.optionalKey(
              Schema.Boolean.annotate({
                description:
                  "Set true only for notifications after your work is done. Otherwise this watch counts as work that is still to come. Watch again to change it without stopping wakeups.",
              }),
            ),
          }),
          output: Watched,
          run: ({ issue, account, note, on, passive }) => watch("issue", { name: issue, account, note, on, passive }),
        }),
        tool({
          name: "stop_watching",
          category: "read",
          description: "Stops the watch but keeps the issue linked to this thread.",
          input: Schema.Struct({ issue: Issue.issue }),
          output: Schema.String,
          run: ({ issue }) => stopWatching("issue", issue),
        }),
      ],
    };
  }),
);
