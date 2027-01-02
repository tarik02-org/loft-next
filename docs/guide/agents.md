# Agents at work

What an agent can do besides answering you: hand out tasks, wait for things, run scripts, and make pages. You don't set any of this up. Ask for it in plain words.

## Subagents

An agent can give parts of its work to **subagents**. Five of them work at a time, and up to 20 more wait for their turn. Each is a thread below its own, which you can open, read and write to. They work in the same project, with the same files and environments.

When one is done, its answer goes to the agent that asked, which then continues. Stopping an agent stops its subagents too.

**Settings → General** says which model subagents use. You can also name one in your message: "let a cheap model check each file".

## Other threads and projects

Agents can find, read and message threads in their **project family**: their own project, its parent, its direct children and other projects with that same parent. Top-level projects aren't siblings. Moving a project changes who can see it, even for agents that started work there.

By default, searching more widely, opening a thread outside the family and sending work there each need separate permission. So does messaging a more powerful agent, even next door, unless it started the one that writes. On Full access, agents search and read there without asking. See [Permissions](permissions.md).

Agents can start new threads, and a project of its own for a larger piece of work, for which you are asked first. A new project has environments of its own: those that are On there, and those that the agent hands over. Its agent can create a sandbox or ask you for more. An agent never reaches into another [zone](projects.md#zones).

If a provider runs out of credit, you can ask an agent to switch the affected threads to another [model or profile](models.md) and continue where they failed. If a thread is still running, switching models leaves the current turn running by default. Ask to switch immediately to stop the current turn, including its calls and subagents, and resume on the new model.

Up to five threads and projects that one agent started work at the same time. What it starts beyond that is there at once, and waits for its turn: a gray hourglass in the sidebar, and a line above the message field. The oldest begins when one of the others is done.

- **Start now** begins it anyway, and so does a message from you.
- **Don't start** takes it out of the line. The agent that asked for it is told. You can still continue it later.
- What you start yourself never waits.
- One that only waits, such as for checks or a time, makes room for the next.
- If you no longer allow it by the time its turn comes, it doesn't begin, and says why.

**Started work at once** in **Settings → General** changes the number, also for a zone or a project. When 20 are waiting, the agent can't start more. What an agent has started can't start threads or projects itself.

With your next message, an agent hears what you did meanwhile with what it started: a pull request you merged or closed, a project you settled or deleted. That doesn't wake it. The same goes for pull requests and issues that were mentioned in its thread.

An agent can leave a message without waking another thread or waiting for an answer. The other agent reads it as it works, or the next time it goes to work.

A message from another agent says so, with a link to its thread. It doesn't count as your word: it can't give permission for anything.

What the agent answers it is folded into one line with the question, which says **Not answered yet** or **Answered**. Click it to read both. What stands outside of that line is for you. If a turn has nothing for you, you get no notification and the thread isn't marked as unread.

## Time

After more than an hour of quiet, an agent hears with the next message how long it was, and what day and time it is. That also goes for a message of an automation or of another agent. The time is by the clock of Loft's server, with its zone. To leave it out, turn off the plugin **Clock** in **Settings → Plugins**.

## Waiting

A stronger title means there’s something you haven’t read. An hourglass means the agent still has work to do, even if it just sent you an update. A check means it finished. It may still listen for news.

An agent doesn't have to keep working in order to wait. It can end its turn and be woken by

- a subagent or another thread that has finished,
- a command that has ended,
- a time it chose,
- a pull request whose checks have failed or passed,
- a [sandbox](environments.md#sandboxes) that it can have again,
- an event of an MCP server.

A line above the message field says what the thread waits for, and its menu ends that. Without such a line, the thread is done or waits for you.

An agent can send its answer back and leave a preview server running for you. You can still stop the command in its thread.

**Events…**, in the thread's menu, lets you add an event yourself. If a thread is woken too often, messages are held back and come together. You can change how often in **Settings → General**.

## Questions

An agent can ask you several questions at once, with choices for each. You can always write your own answer, add files, or choose **You decide**.

Some questions don't stop the agent: the card says what it does if you don't answer.

What you answered stays in the thread as your message, with each question quoted above its answer. If you'd rather have one row that opens on the questions and their choices, choose **As a row** under **Settings → Thread view → Answered questions**. This also changes earlier answers.

## Scripts

For many small steps, an agent writes a script that calls its tools, and reads only the result. In the thread this is one row, named after what the script does. Open it to see each call. What the script may do is the same as if the agent had made each call itself, and you're asked in the same way.

## Images

Ask for an image in plain words, or for a change to one: "draw a logo from this sketch". The agent has [a model that makes images](models.md#what-makes-images) draw it, whichever model it runs on itself. You see the image in the thread as soon as it's there. It's kept with the files of the thread.

To have another model draw it, name that one: "draw it with GPT Image 2". The agent finds the ones you allow in that place, and otherwise takes the usual one.

The agent can wish for a shape and a quality. Not every provider goes by that, so the agent is told what really came, and which model made it.

An image takes up to a few minutes. If you write meanwhile, the agent reads that first, and the image still arrives. Each one costs money or counts against your plan, so Loft never asks for one a second time by itself.

## Audio files

Ask what is said in an audio file: one that you attached, or one in an environment. The agent has [the model that writes down your speech](models.md#what-writes-down-speech) listen to it, and reads the text. If an audio message of yours was misheard, the agent can have it listened to again, with a hint of what it's about.

To have another model listen, name it, or a profile. WebM, Ogg, M4A, MP4, MP3 and WAV files up to 25 MB work. The agent has to convert or cut anything else first.

## Pages

When text is the wrong form, ask for a page: a comparison, a chart, a report, a few sketches side by side. Loft calls it a **craft**. It opens in a tab beside the thread and changes as the agent works on it.

- **Earlier versions** are behind the arrows in the tab. There is one for each time the agent showed it.
- **To take it along**, choose **Export as HTML** or **Export as PDF…** in the tab's menu.
- **To show it to others**, choose **Share…**. This needs [a domain for portals](browsers.md#show-a-page-to-others).

A craft can't load anything from the internet or reach the rest of Loft. An HTML file of your own opens in the same way, with **Show as a page** in its menu.
