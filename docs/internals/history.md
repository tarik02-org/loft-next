# History

How threads are stored: what was said, versions and forks, and what is worked out from them. History is Loft's own, whichever harness an agent runs on.

## Tables

| Table                    | A row is                                                                                    |
| ------------------------ | ------------------------------------------------------------------------------------------- |
| `threads`                | a thread, with its model, harness and state                                                 |
| `branches`               | one line of a thread: its parent, and up to where it shows that (`forked_at`)               |
| `items`                  | something said or done, at a `position`                                                     |
| `item_parts`, `contents` | a long part of an item, stored once by its hash                                             |
| `turns`                  | from a message, or whatever woke the thread, to the end of the answer, with tokens and cost |
| `engine_sessions`        | a harness's own memory of a branch, and how much of the thread it knows                     |
| `thread_inbox`           | a message that is waiting, or was delivered                                                 |
| `spoken_messages`        | an audio message whose words aren't written down yet                                        |
| `left_calls`             | a call the agent continued without                                                          |

## Branches and positions

A thread shows one branch. A branch shows its own items, those of its parent up to `forked_at`, and so on.

```mermaid
gitGraph
  commit id: "1 message"
  commit id: "2 answer"
  branch edited
  commit id: "5 new message"
  commit id: "6 answer "
  checkout main
  commit id: "3 message"
  commit id: "4 answer"
```

- **Editing** a message makes a branch that ends before it, and shows that one.
- **Forking** makes a thread whose branch has its parent in the first thread. Nothing is copied.
- **Deleting** a thread leaves its branches without one. They stay only as far as a fork still shows them.

**Positions are given under a lock on the thread**, not the branch. So a position names one item in a thread, whichever version is shown. What the app keeps by position stays right after an edit, and `after` works as a cursor.

## Items

`domain/src/Thread.ts` has the kinds:

- **Messages:** `User`, `Report` (of a subagent), `Outcome` (of a call that was left), `Wake`, `Restart`
- **From the harness:** `Assistant`, `ToolResult`, `Compaction`
- **Loft's notes:** `Choice`, `Environment`, `Handover`, `Failure`
- **Of plugins:** `Plugin`, with a kind and version of their own

Items aren't written again, except when an old thread is cleaned up. So a new field must be optional, and a plugin raises its version instead. The text for a model is made from an item in `history/render`, and never read back.

**Long parts.** A text over 4,000 characters is stored apart, by its hash. The item keeps its beginning. This goes by the form of the data, so a new kind needs nothing for it.

**A turn has no items of its own.** It has a first position, and everything up to the next turn belongs to it. A second way to say the same could only disagree.

**What a call or a subagent came to** goes on with the turn that asked for it. That a command is silent begins a turn of its own, and so does what comes after that. So the turn before keeps its time.

### Changes during a turn

At a message and at the end of a run the server takes Git snapshots outside the transaction, including for Pi, whose own writes share that transaction. Only the cursor that starts a turn writes its starting trees, by folder ID. A message that steers it changes none of them. A turn that goes on after an answer from a subagent keeps its original trees.

At the end, the server compares the checkouts still attached to the thread against those trees. It saves the patches with the matching branch and ordinal. A fork that left before `files_at` doesn't see them. They travel with the turn, so their text is limited across files. The temporary index and the trees aren't needed to read the changes.

## Search

`search_texts` has each item once, folded by the server and indexed by three letters in a row. It needs no extension of PostgreSQL. Answers of calls and thoughts are left out, and the find bar in a thread has those.

A hit is shown in one thread: the agent's own, or the one where it was said. What no version shows anymore isn't found.

## References

A reference points to words in a thread: a citation, the reason of a memory, a mark at a message. It keeps the thread, the position and the words, so it still leads there after edits, and shows the words if the thread is gone.

Agents quote their reasons, and the server looks for the place: first in what the person said, the latest first. If it's nowhere, the reference leads to the message that was being answered, and says so. Text from a tool that only repeats others is never a source.

### Handing on

Whatever an agent writes to others can take along what was said elsewhere: `forward` of `start_project`, `start_thread`, `tell_thread`, `delegate`, `status` and each question of `ask_person`. `goes_by` takes the same to show what [a request goes by](access.md#what-a-request-goes-by). `agent/handingOn.ts` is the one place for that:

- **The agent names, the server finds.** It gives a link, a position or words, and what it may not read itself doesn't exist. So nobody can make up a quotation, and a secret in the words is left out. That holds for each step: what an outsider doesn't reach can't come back with an answer either.
- **A quotation keeps the first words.** What a message quotes goes on by itself, and `way` gets one step longer. So after three threads it's still what the person said, and no retelling. What somebody said of it on the way is the `comment` of their step. The app turns that around (`thread/quotations.ts` in `packages/client`): whoever said something last comes first, and all that they had quoted stands one step further in, however long the way is.
- **It's nobody's leave.** Agents are told so with each. An approver goes by [where the person said it](access.md#what-a-request-goes-by), and never by the quotation.
- **Files are copied** for each thread that gets them, also those that an agent names in `files`. Reading them is asked about as with `read`. If an answer goes to several threads, each has its own.

A person hands on by what they quote of other threads below their own message. `Forwards.quoted` finds it as the message is sent, with the files, so the draft has only the places. What a program sends with a token takes nothing along, as its words may be those of others.

In its own answer an agent quotes by a link, `[@…](loft:message/<thread>/<position>)`. As the answer is stored, `recording.ts` looks the place up, puts how the words begin in place of what the agent called it, and keeps the quotation in `citations`. A link that leads nowhere, or where the agent may not read, becomes plain words. While the answer is being written, nobody has looked yet, so the app shows only the words of the link.

`ToolFacts.along` keeps what a call handed on, for the person, and what an agent finished with, for the answer to who asked.

## Reading

`threads.events` sends a page of items, then everything new, and what is being written right now (`Live`). While an answer streams, only what's new in it is sent. The app starts with what the device still has, and asks for what follows its last position.

**Who was away for long gets only the end.** If more follows that position than a page takes (`LAST` in `paging.ts`: by turns, by items and by size), the server answers with the last page, marked `isAnew`. It finds that out from positions and sizes, without reading the rest. The app then lets go of all it had, also on the device, as nothing says what is between, and reads older pages as somebody scrolls up. Who was reading further up keeps their rows until the page around them is there too, and both change in one step. If the thread doesn't show that place any more, it goes to the end. Only who asks with `mayBeginAnew` is told so: apps and scripts that follow a thread get everything.

A message is no item before an engine has taken it. Until then it stands in `waiting` of `State`, which is read before the items: a message that is taken at that moment is told of twice, and never not at all. The app shows it once, by `sentAs`. What a page has sent itself it shows from the press on, until the server tells of it.

Messages arrive through the inbox between steps, not by polling from the model. A long message points back to its own `read_thread({ inbox })` entry, not to the sender's history. A delivered message in this branch gives no right to read any other branch.

With `tell_thread({ wake: false })`, an agent or an app over MCP leaves a message without asking for an answer. It stays in `thread_inbox` but never goes to the waker. It can steer a running turn or go with the next message under the same [access limits](access.md), in one submission (`with_id`). A note to a subagent has a `by` like any other note: without it the message would be a new task. `wait: true` and `continue: true` both need a wake.

## Audio messages

An audio message stands in `spoken_messages` until its words are written down, and only then comes into the inbox (`threads/speaking.ts`). So no engine ever sees one without words, and every other way a message takes stays as it was. `State` lists it in `waiting` with `unwritten`, so the app shows it at once.

- **They keep their order among themselves.** One that is written down sooner waits for those said before it, but not for one that failed. Something typed meanwhile goes ahead.
- **If the person stops the agent**, what is still being written down is marked with `isHeld`. Its words then go into the inbox as held, and wake nobody.
- **After a restart** `VoiceMessagesLive.ts` goes on with those that were begun. During an update two servers may write down the same one, which costs twice. The first words count, and a failure counts only for the try it belongs to.
- **What fails** stays in the row with its reason, and only the person asks again.
- **The agent** gets the words as text and the recording as a file, with a note that the words may be misheard. Models don't get the sound itself.

## Projections

Plugins can derive tables from items, such as the pull requests a thread has mentioned. `projections/ProjectionsLive.ts` feeds them in the background.

It keeps a cursor for each branch, not one number for everything. Transactions don't end in the order they got their numbers, so whoever follows one sequence misses the late ones. Within a branch nothing comes late, because of the lock.

## Clean up

- **Old threads:** if the person turned it on, what commands printed, other long results and the harness's sessions go after 30 or 90 days, in settled projects. Every message stays. The thread continues as after a [handoff](context.md#handing-over-a-thread).
- **Contents** nobody refers to are deleted an hour after they were last written. A new write renews that hour.
- **Deleted projects** stay for 30 days, hidden from everything. `removeForGood` in `actions/deleteProject.ts` is the only way that data of a project really goes.

The sweeps run every hour. During an update, two servers may do so at once, so each thread is locked for it.

## Costs

`turns.usage` has tokens and cost by model. A turn has them once, however many forks show it. If a price isn't known, the cost is `null`, not zero. `plugins/usage` adds them up by quarter of an hour, in the same transaction. That fits the days of every time zone.
