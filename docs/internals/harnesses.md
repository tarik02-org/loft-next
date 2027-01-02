# Harnesses

A harness runs an agent: it calls the model and the tools, and tells Loft what happens. Pi, Claude Agent, OpenCode and Antigravity are plugins, and nothing in the server knows them by name.

## The contract

`packages/engine/src/Engine.ts` has the types, and `engineContract` the tests that every harness must pass. A harness opens a **session** for a thread. Loft submits messages to it, and the session tells everything back through a `Sink`.

What a harness must keep to:

1. **`submit` answers once the message can't get lost.** The same ID again changes nothing.
2. **`Taken` is told where the message went into the thread**, after the results of the tools that ran.
3. **Each item has a `nativeId`** that is never used twice. If something is told twice, Loft writes it once.
4. **`record` comes first.** A tool is called only after its call is stored, so nothing happens that Loft doesn't know of.
5. **`Ended` is told once for each turn**, after its last item, with the reason if it failed. `failureKind` says [what failed](models.md#when-a-provider-cant), `limit.resetsAt` when a limit resets, and `retryAfter` how long to wait, in milliseconds.
6. **A call that runs again has the same ID**, and only `resumable` ones run again.
7. **Closing the session is no stop.** Nothing is told about it, and the calls can continue later.
8. **`configure` holds**: model, effort, speed, when to compact, the most steps. It may answer `later` if it needs a new session.
9. **Tokens are told as differences**, and each request to a model as `measured`, with how long the provider keeps what it read.
10. **The calls of a step run one after another**, because one may need the file that another one writes. Only neighbors that are `readOnly` run beside each other.
11. **No turn begins without Loft's tools**, however slow the host is. Until then `live` says `isStarting`, and the agent can be stopped. An answer that brought other tools waits until the program knows them.

Optional parts have a flag or may be missing: steering while it works, forking natively, compacting on request, asking the model beside the thread (`aside`), and continuing by itself after a restart.

Loft adds the rest for all of them: permissions, limits on output, live output, traces, metrics and [scripts](scripts.md).

## Sessions

A message goes to the current session of the branch, if the harness still has it and nobody else has said anything since. Otherwise Loft opens a new one, by a fork or a [handoff](context.md#handing-over-a-thread).

A session closes after five quiet minutes, but not while the provider still keeps the thread in its cache. Reading everything again would cost more than the open session.

**One process runs a thread.** `thread_leases` has a number that grows with each holder, and every write of a harness checks it in the same transaction. So a server that has lost a thread can't write to it anymore.

## A message while calls run

A harness places a message after the calls of a step. It would then have to wait for the slowest of them. So a call that may take long is **left**: the agent is told right away that it continues as `call-1`, and reads the message with its next step. The result arrives later as an `Outcome`, which wakes the agent if it rests.

- **Only a person's message** does this at once, and what an agent tells its own subagent. Events, reports and other agents wait for up to two minutes.
- **The agent answers at once.** Behind what a person writes in the middle of a turn, `delivery.ts` asks for a sentence or two with the tool `say` before the work goes on. A message from a chat has no such line, because there only replies arrive. Text that a model writes beside a call isn't enough: of some Claude models [only a summary comes](#claude-agent). Like the answer of `status`, what is said moves out of the call and into the text of the item as it's recorded (`SPOKEN_ARGUMENTS`), so history, search and handoffs have it as the agent's words. Because that call doesn't end the turn, it's never taken for the answer that ends the turn, and it notifies nobody.
- **After ten minutes**, every long call is left, even without a message. Otherwise an agent would wait forever for a `tail -f`.
- **A silent command** is left after ten minutes without output. It may be waiting for a password, so the agent is told what it printed last. Loft never ends it for silence alone, because a build can be silent, too. An agent says of a server or a watcher that it is meant to be silent: with `silent: true` as it starts it, or with `left_call` afterwards. Then it is only told if the command waits for what a person types.
- **A message to its parent** can wait for the very answer a subagent is giving. `status` ignores that wait, not those for other threads.
- **A server or watcher** started with `bash` and `background: true` can stay up while the agent answers whoever asked. The agent names it in `status` with `keep_running: ["call-1"]`. Only that answer skips the wait: the command stays in the thread and its end still wakes the agent. `silent: true` alone never skips the wait. `keep_running` changes nothing about [when a sandbox sleeps](environments.md#sandboxes). Settling the thread or project by hand stops background commands, even ones kept this way, without waking their agents.
- **A command that asks something** is left after 15 seconds. It counts as asking when its last line has no end and either its terminal takes a line without showing it, or the line is a known question of `git`, `ssh` or `sudo` (`terminalQuestions.ts`). Its environment is asked at most once in each silence. Anything unclear, such as a build that stops in the middle of a line, waits for the ten minutes. The agent reads the question, and the person sees that the command waits for them. If Git wants a login, plugins can say which of their tools to use instead (`insteadOfLogin` of `Tools`). Mostly Git ends with that [before it asks](credentials.md#git-with-an-account). What somebody types as a user name for Git is replaced in all that agents read.
- **What a call waits for doesn't count:** the person's answer, or a sandbox that wakes.
- Tools of plugins are left if they say `leavable`. Quick ones, such as `read`, time out after eleven minutes of work. As above, time waiting for a person or a sandbox doesn't count.
- Stopping the agent stops these calls as well, including calls of its subagents on other servers. Before delivering a message or compacting, the session honors any stop left in the database. Only the stops it saw are cleared, after the turn is no longer open. When stopping a call that was left, Loft waits up to five seconds for it to finish. Cleanup can continue after that.

## Starts that wait for their turn

An agent that starts threads and projects beyond `startedAtOnce` isn't refused: the thread is made with its first message and gets `threads.queued_at` in the same transaction. `threads/queueing.ts` has the rules, and `agent/startQueue.ts` looks for free places.

- **The database is the queue.** While `queued_at` is set, the thread is no unfinished work, so neither a restart nor another server begins it. A message of another agent waits with it. Only the person's own word begins it past the limit.
- **It begins once.** Whoever makes one, or lets one begin, holds the row of the thread that asked. Clearing `queued_at` and setting `running` are one statement. Stop and a refusal take the same locks. Only if the thread is still queued do they hold its messages and record the answers to whoever asked, in the same transaction. The agents wake after it commits.
- **What counts:** one whose agent is in a turn, or has a subagent anywhere below it that is. One that rests until a check, a time or another thread wakes it holds no place: it costs nothing. When it wakes it goes on at once, so there can be more at work than the number for a while. To let it wait again would leave work half done.
- **Subagents** wait in another line, with the [turns at a provider](models.md#turns-at-once): five of an agent are in a turn at once, and up to 20 more wait. They have begun, so their agent can write to them and wait for them.
- **It is asked again.** `Access.evaluate` says whether the start is forbidden by now, without asking the person. The zone, the ceiling and the model are looked at too. Then the thread fails, and whoever asked is told.
- **The end:** 20 may wait for one agent. A chain can't grow, as what an agent has started has no tools to start with (`role.ts`).

It looks when a run ends, when settings or policies change, and once a minute for what another server left.

## After a crash

The server can be killed at any point. What the next one does:

| It stopped                              | Then                                                                 |
| --------------------------------------- | -------------------------------------------------------------------- |
| before a message was submitted          | it is in the inbox, and is submitted                                 |
| while a model answered                  | a `Restart` message asks the agent to go on, [once](#once)           |
| while a `resumable` call ran            | the call runs again under its ID. A command is found in its terminal |
| while another call ran                  | the agent is told that nobody knows how far it got                   |
| between the harness's record and Loft's | the harness tells it again, with the same `nativeId`                 |
| after the last item                     | the thread becomes idle                                              |

### Once

A request can be what ends the server, and each one costs money. So Loft asks for an answer that was cut off once more and no oftener, and then the thread waits for **Continue**. If a command or an answer came in between, the next crash counts anew. Nobody counts in memory: what the thread has since the last `Restart` says it, so a crash or another server changes nothing.

- **Pi** ends such a run with `isCutOff`. `goesOnFrom` in `history/recording.ts` writes `goesOn` on that failure, and leaves the cut-off text out. `threads/fallingBack.ts` posts the `Restart`.
- **Other harnesses** go through `agent/recovery.ts`. They may say late that they took a message in. So `agent/delivery.ts` notes each `Restart` before it submits it, and a second server that finds the note gives up.
- **Stop** counts, also if the server died before it could obey: `agent/leftStops.ts`.
- What may have run isn't run again. The table above holds for the turn that goes on, too.

### A planned stop

A server that is _told_ to stop does better: it asks each session to `pause`, waits for answers that are being written, and gives the threads to the next one. It also waits for calls that no other server can go on with, such as an edit or a non-repeatable call to a plugin or MCP server. They say `CallNeedsEnd` after permission and before the change. A harness without `pause` has `callsEnd` for these alone. Reads, idempotent calls and those that find their work by call ID can start over without holding up the next server.

## Pi

`plugins/pi` runs in the server's process. Its store is Loft's database, so its record and Loft's items are written in one transaction. It can do everything in the contract.

An answer that ended with an error or was stopped goes to no model again, so its record leaves out the signatures of its thoughts.

## Claude Agent

`plugins/claude` uses the Claude Agent SDK, which starts a program for each agent: about 130 MB each, 24 at most. It comes as a [separate file](../plugins/publishing.md#come-along-with-loft), and Loft downloads the program when it's needed, with a fixed checksum.

- **Loft only wants its loop.** All of the program's own tools, settings, memory and telemetry are off. `isolation.ts` and `onServer.ts` build its environment from nothing, and `isolation.test.ts` compares the whole request, so a new version that adds something fails there.
- **It says who it is.** The SDK names itself in every request, and Loft adds its own name. Nothing pretends to be another program.
- **Its record** is stored line by line in `plugin_claude.entries`. A program can end at any time while it rests, and the next one gets the lines back, exactly as it wrote them.
- **Loft writes some lines itself**, for results that came late. That form isn't public, so the SDK's version is pinned. To take another one, change it in `pnpm-workspace.yaml`, `plugins/claude/program` and `builds.ts`, and run the plugin's tests with the real program.
- **Notes between calls are words of the agent.** The API sends a summary of them as thinking, and nothing in the block says so ([progress updates](https://platform.claude.com/docs/en/build-with-claude/thinking/progress-updates/reference)). But they come behind the thoughts, right before a call. So `answerBuffer.ts` takes the last of two blocks of thinking there for a note, except before `say` and `finish`. A block alone may be either, and stays a thought.
- **Tools keep a prefix**, `mcp__loft__bash`. Without it, Anthropic takes the requests for those of another app.

A person can also run it as a Claude Code they've signed in to, on a server of theirs. Then the record stays in its folder there, and Loft keeps only the names of the lines. The program tells the model a few facts about its own machine, which can't be turned off. So Loft adds that its tools work elsewhere.

**How much of the plan is left** comes from the program, in two ways. An event with an answer has all windows, as parts of one. `limitsSaid.ts` reads it, and a request that the SDK marks as experimental, which answers in percent. What neither says stays unknown. If no program runs for the sign-in, one is started for that request, and only when a person opens **Usage** or presses **Check**. Antigravity's program is always started for it, as `antigravity usage --json`: over ACP it says nothing of its limits. Google doesn't describe that answer, so `limitsSaid.ts` leaves out what it doesn't know.

## Pictures in a record

Pi and the Claude Agent SDK write pictures as base64 into their records, and the SDK writes each twice. A fork copies them all. So `entryParts.ts` in `packages/database` keeps long base64 apart from the lines, for both:

- `contents` has the bytes of each picture once, and `entry_parts` says where in a line it belongs. Reading puts it back.
- Both are written in the transaction that writes the line. So no picture is ever missing.
- Whoever forgets a session goes through `forget`, which also deletes the bytes that no other session has.

## OpenCode and Antigravity

Both run on a server where the person signed in, in a folder of their own.

|               | OpenCode                                                     | Antigravity                                |
| ------------- | ------------------------------------------------------------ | ------------------------------------------ |
| Loft talks to | its server (`opencode serve`), on `127.0.0.1` of that host   | the program itself, over ACP               |
| Runs          | once per account, until five minutes after the last use      | once per session, about 200 MB             |
| If Loft stops | it continues for half an hour, and Loft reads what it missed | it ends, and the agent is told to continue |
| Compacts      | at the size Loft says                                        | at its own size, unseen by Loft            |

OpenCode Console varies `Retry-After` for `provider.free-limit`. It sets the model's cooldown, not a known reset time for the account.

Loft's tools reach both as an MCP server over two named pipes on the host (`HarnessTools`). With OpenCode, a call can wait there while Loft is away.

A program that begins a turn before it has the list of tools has none in all of that turn, and says nothing of it. So Loft waits for up to two minutes (`toolsInTime.ts`), and writes to the log how long it took. If they don't come, Antigravity is started once more. OpenCode's server isn't, as other sessions share it. After that the turn fails, and its message goes with the next one. Claude Agent waits by itself, for ten minutes. It names its tools as it begins a turn, and Loft ends it if its own aren't among them.

Neither can fork at a point, so a fork starts with the thread as text. Their versions are fixed, as neither interface is promised to stay. Antigravity cuts tool results at 10,240 bytes, so Loft cuts before that and offers `read_rest`. It drops larger images without a word, but takes them with a message. So `largeImages.ts` sends them as one, right before the answer they belong to.
