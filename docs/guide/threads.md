# Threads

A thread is one conversation with an agent. It keeps running while the app is closed, and after the server restarts.

## Write a message

Enter sends, and `Shift+Enter` begins a new line. With the keyboard on the screen of a phone or tablet, Enter begins a new line, and the button sends.

These signs work wherever you write one:

| Type | To                                                                                  |
| ---- | ----------------------------------------------------------------------------------- |
| `@`  | mention a thread, project, terminal, environment or other [equipment](equipment.md) |
| `#`  | mention a [pull request or an issue](code.md#mention-by-number)                     |
| `$`  | call a [skill](equipment.md#skills)                                                 |
| `/`  | run a command or call a skill, at the beginning of the message                      |

You can also drag tabs, files, [threads of a project](workspace.md#the-threads-of-a-project), rows of the sidebar, rows of [Glance](workspace.md#glance), and pull requests and issues from their list into the message. After you drop or paste something, you can keep typing right after it. The agent can read whatever you mention.

**Files, pictures and captures** that you paste, drop or add also stand in the text, where the cursor was or where you dropped them. So you can write "this one looks right, that one doesn't", and the agent knows which is which. Press a picture in the text or above it to see it in full before sending. Copy a name in the text to use it again, or drag it elsewhere. A file leaves the message with the last place that names it, and undo brings back both. Removing it above the text removes it there, too. In your answers to an agent's questions it works the same.

**Pictures and videos** open over the page when you press them, and the arrow keys go through all of them in the thread. Zoom with the wheel, two fingers, a double click or `+` and `-`. On a phone, swipe sideways for the next one and down to close. From there you can copy, download or open one in a tab, or go to its message. `Mod`+click or the middle button opens a picture in a tab right away.

**Diagrams** written in [Mermaid](https://mermaid.js.org) are drawn wherever Loft shows Markdown: in threads, files, pull requests and issues. Press one to see it large, `</>` above it for its source. While an answer is written, an outline stands in the place of a diagram until all of it is there. If Loft can't draw one, it says so and shows the source.

**Videos** play right in the thread, too. While the player has the focus, `Space` plays, the arrows go 5 seconds or change the volume, `,` and `.` go by a frame, `L` loops, `M` mutes and `F` goes full screen. If your browser can't play one, download it with the arrow below.

**Commands** such as `/model`, `/level`, `/compact`, `/fork` and `/add` are carried out by Loft, and the agent never sees them. Files in `.claude/commands` and `.opencode/commands` of your project's folders are listed too: their text is sent as your message.

**While the agent works**, a message you send reaches it between two steps. It answers in a sentence or two and works on. Until the agent has it, the message says **Waits**, on all your devices. If the agent stops before that, the message goes along with your next one, and **Take back** returns it to the field.

### Speak instead of typing

Press the microphone in the message field, or `Mod+Shift+L`, and speak. Press **✓** or the same keys when you're done. Or hold the button or the keys while you speak, and let go. The text appears at the cursor, and you send it yourself. **✕** or `Escape` deletes the recording.

**↑** sends what you said as an audio message, along with anything you typed. It is in the thread at once, where you can play it. The agent begins when the words are written down, and gets the recording as a file too. If they can't be written down, the message says so: try again, also with another model, or take it back.

A recording can be 10 minutes long, and ends by itself when you leave the thread. It stays on your device for up to a week, until its text is there or it's sent. So if the connection, the page or the service fails, you can try again, also with another model.

Browsers only allow the microphone over [HTTPS](../server/https.md) or on `localhost`. Which model listens is up to you, and you can give it backups: [What writes down speech](models.md#what-writes-down-speech).

### Quote something

Press **Reply** under your message or an agent's answer to quote the whole message. To quote only part of an answer, select text and choose **Cite**. For a whole paragraph or list item, point at it or the margin to its left and press the reply button beside it. The words appear below your message, with room for a comment on each. To quote them in another thread, choose **Forward…** and then the thread, or a project for a new one. They wait there below your message, and keep a link to where they came from.

**Agents quote too:** in an answer, with a question, and in what they give to other threads and get back from them. A quotation says who said it, in which thread and when, and has the files that came with it. The words are always those that were said there, and not the agent's. Press it to go there. If somebody said something of it on its way, you read that first, and what it is about stands within it.

### Put a message aside

- **A draft** is kept as you type, on all your devices. A new thread shows up as "Draft" until you send it.
- **The stash** is for later: `Mod+S` puts away what you wrote, with its files, and brings it back in any thread.

A password or token doesn't belong in the text, where it stays readable. Add it with **+ → Credential…** instead, and the thread only keeps its name.

`Mod` is ⌘ on a Mac, and Ctrl everywhere else.

## Answer the agent

An agent can ask for permission, ask you to choose or fill in a form, or ask for a credential. Its question is the last thing in the thread. If you're reading further up, a line above the message field leads to it.

Press `1`, `2` and so on to choose, and Enter to confirm. The agent hears your first answer, from whichever device it comes.

## Stop and continue

While the message field is empty, the send button stops the agent, and then lets it continue from where it was. The same button is there after a failure. If you're writing something, press `Mod+Shift+P` and choose **Stop the agent**.

If a provider's **limit** is reached, the thread [waits for it or switches to a backup](models.md#if-a-provider-cant-answer). If its turn has ended at a limit all the same, you can continue right away with another model, or choose **Resume at reset**. The agent then continues by itself about a minute after the limit ends.

## Try again another way

- **Edit from here**, at a message you sent, and the thread continues from there. The earlier version stays: arrows on the message switch between them.
- **Fork from this answer** starts a second thread with everything up to that point. Both then go their own way.

Only the conversation goes back. Files, environments and anything sent elsewhere stay as they are. A fork shares its project, and so its files and sandboxes.

## Choose what you see

The view says what of an agent's work is in sight. Once the agent is done, its work is folded. Under the answer you see how long it took, such as **26s · 14 steps**, and a press on that unfolds it. What you have turned off isn't there either: beside it stands how much that is, such as **3 hidden**, and a press on it shows that too.

Press the button with the sliders above a thread, and change the view while you look at the thread. The turn before you shows how it is without what you have chosen, and then with it: several steps, and then the one line that they become. It stays as it is then. What is there only during a turn is shown as if the agent still worked, and right after that as it is once the turn is over. What you point at lights up. If this thread has none of it yet, the card says so. On a phone, the card is behind the title of the thread, under **More**.

- **Calm**, **Normal** and **Full** are where to begin. Calm shows only messages, answers and the files that were edited. Full shows every step.
- **Each kind of work has a switch**: thinking, commands, what the agent reads, file changes, messages and others. The arrow beside a name shows what is in it, such as Git, or tests and checks. Each of these can always be in sight, or always be folded, whatever you choose for the rest.
- **Expand content** unfolds what is in the steps for you: never, while active, during the turn, or always. With **While active**, only the latest step opens. It folds when the agent starts the next step or the turn ends. With always, the step stays in sight once the turn is folded, too. Pictures that the agent looks at are open during the turn at first.
- **Turn** has the rest: whether steps in a row are one line, whether the work folds once it's done, a list of the edited files, the price, and whether the time worked has a line of its own, above or below the turn. Without a separate time line or an answer, **Steps in a row as one line** groups steps even if the agent paused and woke up between them. A single step and a subagent's report each have their own row.

You also find it in the menu of a step: **Always show Git commands**, for example.

Commands can print in color. To see plain text instead, turn off **Settings → Appearance → Colored command output**. The agent always reads plain text.

In **Settings → Thread view**, choose a view for **Everywhere** or a zone. In **Project settings → Thread view**, choose one for just that project and the projects inside it. Changes beside a thread apply everywhere unless the view comes from a zone or a project. Then they stay in the project.

In **Everywhere** you also choose how answers and questions look. The picture shows it:

- **Answers** come **by word**, **by paragraph** or **whole**. By paragraph, points of a list and rows of a table come one at a time, and long code in parts.
- **Questions** of an agent are there **one at a time** or **all at once**, unless the agent says how.
- **Answered questions** look like your message or like a row.

Your messages, answers, errors and whatever waits for you are always in sight. At first, so are pull requests, comments and messages to chats that the agent wrote.

Open a search in a repository to see matches by file and line. File lists, commits and changes each have their own view. Open a step that runs code in a browser to see the script the agent ran, what it returned and any pictures it took. Pull requests, issues, diffs, memories, thread searches and other tool calls also show formatted details when opened.

An answer from another thread or a subagent takes one line. Press it to open that thread and see the full answer, including its files and quotations.

**The list of edited files** under an answer shows what changed during that turn. Press **Diff** to see it all, or a file to go to its changes. Press a folder to fold its files, or the total to fold the whole list. **Show all** reveals the files beyond the first six.

In a Git checkout this includes what commands changed, even if the agent committed it. It can include someone else's work in the same folder, too. You can still read the changes when the sandbox is gone. Where Loft couldn't compare the checkout before and after, it shows what the agent wrote with **edit** and **write**.

## Long threads

A model can only read so much at once. When a thread gets long, Loft **compacts** it: a summary takes the place of the older part for the model. You still see and can search everything.

- By default, this happens at 80 % of what the model can read, or before its price goes up. A large thread that rests is also compacted when that makes your next message cheaper.
- `/compact` does it now, and you can add what the summary should keep.
- **Continue from the full thread**, at the summary, undoes it until you've written something new.

**Context**, behind the context bar of [Glance](workspace.md#glance), shows what the model gets to read and how much room each part takes.

## Change the model or harness

Choose another model at any time. If it runs on another [harness](models.md#harnesses), such as Claude Agent in place of Pi, the thread is handed off: the new agent gets a record of what was said and done. The model picker says beforehand how, and what it costs. One line in the thread shows which model you switched from and to, with the providers and harnesses if they changed. If the earlier model is unknown, only the new one appears.

## Settle a thread

**Closing its tab only hides a thread.** Its agent continues and hears of all that it waits for. The [list of threads](workspace.md#the-threads-of-a-project) in its project brings the tab back.

When you're done with a thread, choose **Settle** in its menu, or beside its name in the list of threads. It then moves out of that list and is left in peace, like a [settled project](projects.md#snooze-and-settle): its agent can finish the current turn, but **Settle** stops background commands in this thread and its subagents. A planned **Resume at reset** is canceled, and events, watched pull requests and automations wait until it's back. **Undo** takes it back without restarting those commands.

**A thread also settles by itself,** by the same rules and settings as its project:

- once all pull requests it worked on are merged or closed, and nothing else happens there for an hour. Until then it's dimmed and below the others, and **Keep open** ends that for this time
- after 7 days without anything new

It never does while its agent works, waits or asks something, while there's an answer you haven't read, while an automation writes to it, or if it answers in a chat. Work that is only in a sandbox keeps the project, not the thread.

**The last open thread stays,** and goes with its project. If a project has only one thread, **Settle** settles the project. Once you've settled each of several, the project's work counts as done.

Settled threads are behind a line such as "3 settled" in the list of threads, in **Project settings → Work**, and behind **+**. You can read one and it stays settled: nobody is woken. It comes back with **Reopen**, above the message field or in its menu, with a message, an answer, or the end of a command that its agent started. If its project was settled, that's back too.
