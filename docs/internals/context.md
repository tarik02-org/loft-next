# Context

What an agent reads besides the thread, in which order, and how a thread is handed to another harness.

## The parts

| Place        | Holds                                                                                  | Changes                                                                   |
| ------------ | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Instructions | how Loft works, environments, skills, MCP servers, parts of plugins, what people wrote | when settings change; parts of plugins and custom instructions stay fixed |
| Tools        | Loft's, then those of servers and plugins                                              | when one is added or removed                                              |
| Beginning    | a thread that was handed over                                                          | never                                                                     |
| Message      | folders, updated instructions, parts of plugins, events                                | with each message, only if something is new                               |

**The order follows the provider's cache.** A provider reads a thread cheaply only up to the first thing that changed. So nothing that changes often may stand in front, and a list isn't rewritten just because something was added. What comes in while a session is open is told in the thread instead.

What people wrote stands last in the instructions, because the later one counts.

**Tools that few threads need** have no schema in the request. Agents see their names, and call them from a script. Pi can also find them with `tool_search`. `ROOM` in `mcp/offer.ts` is the limit for all MCP servers together.

`Told` has what [plugins add](../plugins/agents.md#tell-agents-something).

The tab **Context** shows what was _given_, not what would be given now. `session_parts` keeps each part with the hash of its text.

## What has changed

`<context>` says how things are, and takes the place of what was said before. `<news>` says only what is new, so that nothing is told twice and the prompt stays short. It wakes nobody.

- **What the agent knows** is kept with the part, in `details` of `session_parts`. A part without a text only knows something, and isn't shown in the tab. A new session of a thread begins with what the one before it knew.
- **If the agent never got it**, because the person stopped it before it took the message or edits that, it knows again what it knew before (`was`), and the news goes with the next message. That is one step back. Where Loft can't tell what the agent had read, it hears something twice rather than not at all.
- **What it has started** (`startedSince.ts`): settled or deleted by the person, or stopped. Who stopped something isn't stored, so that isn't said. Whoever waits for an answer is told of a stop anyway, and gets no news of it.
- **Custom instructions** (`instructionsSince.ts`): the effective chain (global → zone → ancestor projects → project) stays frozen in the initial prompt for prompt-cache stability. When instructions are edited, added, or cleared, or a project moves to another parent or zone, the updated effective chain is delivered once in a `<context>` of its own before the next message, which it holds for already (and re-delivered if a stop, edit, fork, or compaction drops it). While an update is waiting for the next turn, the thread and the **Context** tab show it as pending; the exact update stays on the inbox message across restarts, and is pending until the agent has that message. Then the update is an `Instructions` note right before the message, as the agent has it, in the place of the pending row. Another version of the message leaves the note out, and brings its own. If the engine gives it back, the snapshot is discarded.
- **Pull requests and issues** (`since.ts` of `plugins/coding`): of the thread, of what it has started, and of what was spoken of in it, as far as Loft has looked at them for any thread. No host is asked for this. What comes into the thread as an item, or wakes it, is left out, and so is what its agent did itself. With `on` in `pulls__watch` or `issues__watch`, only selected changes wake the agent. The link keeps the last time it saw each other kind in `seen` so the next message can report them once, even if the watch has ended by then.
- **While somebody outside has a hand in the turn**, only what the thread itself is about is told. The rest waits for a turn without them.

## Tags

In what agents read, a **link** points to a thing, `[@Fix login](loft:thread/<id>)`, and a **tag** stands around text, `<events>`. There is no third way. All tags are in `domain/src/messageTags.ts`, and a test finds a tag that is written by hand.

**What strangers wrote** needs more than a tag, because they could close it:

- In a message, the tag has a boundary they can't know: `<captures-1a2b3c4d>`. One fixed sentence says that this is data.
- Where a text may be cut anywhere, each line gets `> ` in front (`setOff`).
- Values in attributes are escaped, and invisible characters are shown.

**What came with a message** has a number where the text speaks of it: `[attachment 2: shot.png]`, `[capture 1]`. The lists below the text have the same `number`, and `shownAs` tells which of the images that the model sees it is. An image whose bytes fail decoding is left out of the prompt images and keeps a `note` in the list so it stays a plain file. All harnesses send images behind the text without a name, and two pasted pictures are both called `image.png`. A capture has only its number in the text, because a stranger may have written its title, and the text is the person's word. `render/spokenOf.ts` writes the numbers, also into quotations that were forwarded with their files and into answers to questions. A message that speaks of none is told without numbers.

Agents write tags, too, for [chats](services.md#chats) and for agents of other threads. `writtenTags.ts` reads them, even with attributes in the wrong order or while they are being written.

**An agent that asked with `tell_thread`** gets what stands in `<reply to="agent:3f2a9c1e">`, a name made of the ID of its thread. No place in a chat can have a `:`, so the two never clash. `<from-agent>` says the name, and `threads/lastWord.ts` takes all such replies since the question. Without one, the asker gets the last message, less what is addressed to other agents, so that no answer is lost. The thread shows such a reply with the question. A turn that only answered agents ends quietly, as with `<nothing />`.

`<mention>` stands within a reply. `mentionTags.ts` makes a link of it, `loft:chat/person/<id>`, so that it goes [one way](services.md#chats) with links to people that the person has given the agent.

### All of them

| Tag             | Around                                                                       | Facts              |
| --------------- | ---------------------------------------------------------------------------- | ------------------ |
| `<attachments>` | the files of a message                                                       | JSON, a list       |
| `<automation>`  | why an automation sent the message above, and the request that made it       | JSON               |
| `<context>`     | how things are now, in [parts](#the-parts)                                   |                    |
| `<credentials>` | the names of secrets that came with a message                                |                    |
| `<equipment>`   | what came and went since the last message                                    |                    |
| `<events>`      | what happened meanwhile, or woke the agent                                   | JSON, a line each  |
| `<folders>`     | folders that a message is about, of which nothing was sent                   | JSON, a line each  |
| `<harness>`     | remarks of a tool on its own answer, such as that it is cut                  |                    |
| `<news>`        | what has changed [since the agent was told last](#what-has-changed)          |                    |
| `<note>`        | what Loft or a plugin tells the agent of its work, which nobody wrote        | `place`            |
| `<record>`      | a thread that [another agent](#handing-over-a-thread) had                    |                    |
| `<restart>`     | what a turn was at that was cut off                                          | JSON, a line each  |
| `<skills>`      | the instructions of skills that a message calls                              |                    |
| `<tickets>`     | what of its files and folders is only [to be read](loft-link.md#tickets)     | JSON, a line each  |
| `<written>`     | where the person wrote the message above, or whose it is that they forwarded | `place`, `message` |

These have a boundary, because others wrote what is in them:

| Tag              | Around                                                            | Facts                                                 |
| ---------------- | ----------------------------------------------------------------- | ----------------------------------------------------- |
| `<before>`       | what others had written above it in a service                     | JSON                                                  |
| `<captures>`     | what the person captured                                          |                                                       |
| `<capture>`      | one of them                                                       | JSON                                                  |
| `<comments>`     | what the person says of lines in changes, and of changed files    |                                                       |
| `<lines>`        | the lines of one comment                                          | JSON                                                  |
| `<file>`         | the file that a comment is on as a whole, with nothing of it      | JSON                                                  |
| `<from-agent>`   | that another agent wrote the message above                        | `thread`, `title`                                     |
| `<from-outside>` | that a program, or somebody in a service, wrote it                | `access`, or JSON of who it is, `place` and `message` |
| `<outcome>`      | what a call came to that the agent went on without                | `call`, `tool`, `state`                               |
| `<project>`      | what came of a project that was begun                             | `thread`, `state`, `title`                            |
| `<quotations>`   | what the person quotes, or an agent hands on, also with an answer |                                                       |
| `<quotation>`    | one of them                                                       | JSON                                                  |
| `<subagent>`     | the answer of a subagent                                          | `thread`, `state`, `title`                            |
| `<thread>`       | the answer of another thread                                      | `thread`, `state`, `title`                            |

Agents write these:

| Tag         | Around                                                                         | Facts                                                                                                                    |
| ----------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| `<reply>`   | what goes to a [place in a chat](services.md#chats), or to an agent that asked | `to`, the short name of the place or agent, or `nobody`; `in`; `on`, the message that it answers; `quote`, words of that |
| `<forward>` | nothing: messages that go to such a place as they are                          | `on`, their numbers with spaces between; `to`; `in`                                                                      |
| `<react>`   | nothing: a reaction on a message of such a place                               | `on`, the message; `to`; `with`, what is put on it, or `without`, what is taken back                                     |
| `<mention>` | nothing: somebody whom a reply calls, within its text                          | `id`, that of the `writer` of a message from there, or `owner` for the person                                            |

Tags in code, in a quotation or behind a backslash are words (`writtenTags.ts` in `@loft/domain`). The end of a tag counts right behind the fence that closes a block of code in it, and also in a block that is never closed: otherwise all behind it would go to that place too.

## Handing over a thread

A session that doesn't know the thread has to be told. Loft has two ways, and neither asks a model:

- **Return:** the harness's old session continues, and only gets what it missed. This works if it still exists and there's room.
- **Record:** the thread as text.

**Automatic** takes Return if it can, and Record otherwise. Plugins add other ways, such as a summary. If one fails or takes more than three minutes, the session gets the record.

The model picker says beforehand what will happen and what it costs. If a way needs a model, the thread shows that it's working, and the person can stop it. The message then waits.

### The record

Everything that was said is in it, if it fits. Only what calls got and answered is always cut. How much fits depends on the model: 15 % of its first 200,000 tokens and 5 % beyond, but never more than half. If the thread is longer, this is kept, in this order:

1. the first request
2. the last summary of the older part
3. what was asked for in between, and other things in one line each, the latest first if there's too little room
4. the last messages
5. what is still open: changed files, failed calls, unanswered questions

It ends with how to read the rest, with `read_thread` and `search_threads`. So the first request is always there, however long the thread is.

If the handover text exceeds 24 KB of UTF-8 bytes, Loft writes the full handover record to `/workspace/handoff/<threadId>-<position>.md` (or `<threadId>-<sessionId>-<position>-missed.md` on Return) and keeps a compact inline record within 24 KB with the recent tail and a pointer to that file, so harnesses never truncate the tail or the waking message from the end.

## Compacting

By default a thread is compacted at 80 % of the context that is used. That is the model's window, or the size above which tokens cost more. So nobody pays the higher price without having chosen it. Steps at 100,000 tokens and below don't count, or threads would hardly get going.

Pi and Claude Agent write the summary in the background. The agent only waits if the thread grows by an eighth meanwhile, or by 32,768 tokens. A Claude Code on a person's server makes the agent wait. As long as the provider still has the thread in its cache, both ask the model within it, which costs a fraction. If that fails with Pi, the summary is asked for anew, and the log says why.

`plugins/compaction` compacts a large thread just before the cache ends, if that is clearly cheaper than reading it all again later. If it missed that, it does so when the person comes back. A restart in between doesn't matter: each server looks every minute for threads that rest, and of two servers only one compacts. It opens the session only when it's time, and asks within the thread as before, so the provider still reads from its cache. The log says when a thread was compacted that way, and why one wasn't that was due.
