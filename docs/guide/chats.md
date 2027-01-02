# Slack and Telegram

You can talk to agents from Slack and Telegram, and so can others, as far as you allow it. Everything also appears in Loft, as a normal thread.

## Connect a bot

Both work behind a router, as Loft calls the service.

**Slack**

1. In **Connections → Chats**, add **Slack**, and choose **Create app**. Slack's page opens with everything filled in.
2. Install the app in your workspace. An administrator may have to approve it.
3. Copy the bot token into Loft. Also create an app-level token, under **Basic Information** in Slack, with the scope `connections:write`.

If your Loft has a public address, Slack can also send to it directly. Then you need the signing secret instead of the app-level token.

**Telegram**

1. Write `/newbot` to [@BotFather](https://t.me/BotFather), and copy the token it gives you into **Connections → Chats**.
2. For use in groups, turn off **Group Privacy** with `/setprivacy`. Otherwise the bot doesn't hear when it is mentioned.

## Link your account

Choose **Link your account**, and write the code to the bot in a direct chat. From then on, what you write there counts as if you had written it in Loft. So if you ever lose access to that account, unlink it.

## Talk to it

| You write                | It goes to                                      |
| ------------------------ | ----------------------------------------------- |
| a mention in a channel   | a new thread. Answer below it without a mention |
| in the bot's direct chat | one thread for all of it                        |
| anything else            | nobody                                          |

Files come along. When an agent reads a channel in batches, it gets the last ten pictures and is told of all other files, which it can fetch. If you mention the bot in a thread, so does what was said above. A mention without words is about the message that it answers, or else about what stands above it. The agent's requests come to your direct chat, wherever you asked. You can allow something once there. Credentials are only entered in Loft.

A voice message in Telegram is written down by [the model that you've chosen for speech](models.md#what-writes-down-speech). The agent gets the words as if you had typed them, with the recording as a file. If nothing can write it down, the agent is told why, and has only the recording. The same goes for voice messages of others whom the bot listens to, and like all that agents do for them, it's paid with your account. A voice message that merely stands above a mention stays a file, and so does a song.

Agents can send files, too: "send me the report as a PDF". Pictures are shown in the chat, everything else is there to download. One message can have ten files with up to 50 MB together. The thread shows which files went out.

Files are part of an answer. So nobody is asked, on any [level](permissions.md), also when somebody else in the chat wants one. The agent sends only what it may read for whoever is asking. If you want to be asked, or want no files to go out, add the rule `chat/send_files` to a [policy](permissions.md) or a level of your own: **Ask** or **Never**.

Agents can also react to messages, quote them, and forward them between places of the same thread. If somebody else in the chat should hear of an answer, the agent mentions them, and they're notified. It can only mention people who have written there, or in Slack also those you've named with `@` in the thread.

## Let others use it

At first, members of your Slack workspace have the level **Colleague**. For them, agents change files and run commands in the project's environments without asking you, and ask you before using other tools. If that is too much, choose **Ask first** or **Read only**. Guests, people from other companies, and everyone but you in Telegram get nothing, and you're told who tried.

If you want one of them to get an answer, say so in your chat with the bot: "tell her I'm back on Monday". The agent there knows who wrote and what, and writes back once. That gives them nothing else: the next time they write, you are told again.

In **Connections**, choose your bot under **Chat bots**. On a phone, use **Back** to return to the list.

- **Chats & channels**: answer requests from new groups and change what the bot hears in a chat.
- **People & access**: set limits for a kind of person or for one person.
- **Defaults & setup**: change what applies everywhere and manage the linked account.

Open a default rule or an exception to edit it. Use **Add rule** to search the dropdown for someone or a chat without an exception. Choose a name to open the editor. **All known people** and **All known chats** include both. Choose **Default** to remove an override.

The list shows levels for a direct chat with each person, or for a member in each chat. In **Effective result**, change the person or chat to see which rules apply to that pair. The preview includes your edits. Choose **Save** to apply them or **Cancel** to discard them.

| Rule                 | Says                                                                        |
| -------------------- | --------------------------------------------------------------------------- |
| **Reads**            | only mentions, everything, everything in batches, or nothing                |
| **Sends to**         | a new thread for each mention, one thread for the chat, or one you choose   |
| **Project**          | where new threads are created; an existing thread keeps its own project     |
| **Permission level** | how far agents go for them                                                  |
| **Approvals**        | whether you're asked in your direct chat, in the same chat, or only in Loft |
| **Can write first**  | which project or thread may write there without being asked                 |
| **Hands reports to** | which project works on what people report there                             |

A chat with one thread keeps it, whoever writes. A rule for a person that sends them elsewhere only counts where each mention gets a new thread. If a person and a channel have different levels, the lower one counts. You can also ask an agent to change what it reads, where that goes, where it may write first, and where reports go: "in this channel, only answer when you're mentioned". You confirm it.

To let somebody ask for one certain thing that you would otherwise be asked about, such as a deploy to staging, see [Let others ask for something](permissions.md#let-others-ask-for-something).

**Bots** get nothing until a rule for that bot gives it a level. After five messages from bots in a row within an hour, Loft stops answering them in that channel, so that two bots don't answer each other without end. You're told, and it goes on once a person writes there or some time has passed.

In a Telegram group, the bot stays silent until you've said whether it listens to only you or everyone there. A group is one conversation with one agent, or one for each topic if it has topics. Choose **New thread per mention** in the rules if you'd rather have an agent of its own for each.

If you settle the thread of such a group, the next message there opens it again, and the agent still knows everything. The same goes for your direct chat and for a channel read in batches. If you want to start over, choose another thread under **Sends to**, or delete the old one.

Telegram gives a group a new ID when it becomes a supergroup, for example when you make somebody an administrator. The group keeps its thread, its rules and its name. Loft also finds groups where that happened earlier. If such a group already has a second thread, it continues in the first one.

## Get something sent to you

Tell any agent "send it to me on Telegram", and it writes to your own chat with the bot. You don't need a rule for that.

Reply to that message to write to the same agent. A reply to a notification reaches its thread, too. If you just write in the chat, the bot knows what was sent to you there, and hands your message on to the thread it's about.

For a separate task, ask the agent to start a new thread in the project you want. It gets just that message, without the rest of your direct chat. Reply below the message to continue there.

## Follow a busy channel

With **Everything, in batches**, an agent reads a channel every few minutes instead of at every message. A message to the bot takes along what was said since then, unless it goes to another thread. The agent treats what it reads as information, not as requests, and can't change anything because of it.

If a message needs work, the agent can hand it on: a thread of its own begins below that message. You're asked each time. Mentions still reach the agent right away.

## Have reports worked on

Your team or your testers report problems in a group, and you want an agent to look into them in the project of that product. Choose the project under **Hands reports to** in the rules of that group.

From then on, the agent in the group passes a report on by itself, and a new thread in the project starts with it. You aren't asked for each one. What people add below their message later goes to the same thread. When there is a result, the agent tells them below their message.

- The thread works with the **permissions of the project**, not with those of the group. So people in the group can start work there that they couldn't do themselves. If the project is allowed a lot, choose a stricter level for it, or a project of its own for reports.
- The thread shows where the report came from, with a link to the message.
- What people wrote never counts as your permission. If the agent has to ask, it asks you in Loft, never in the group.
- People in the group read only what the agent writes for them, and whether it is done or waits for you.
- If a policy says **Never** or **Always ask** for threads in that project, that still counts.
- If too many come within an hour, the next one waits, and the agent says so.

## Post on a schedule

For "every morning, a summary to #team", allow the project under **Can write first** for that channel. Then create an [automation](automations.md) in the project. Answers below the summary reach the thread that wrote it.

## Get your notifications there

A bot can tell you when an agent needs you, fails or finishes: see [Notifications](notifications.md#in-a-chat-or-through-ntfy).

## Let agents read Slack as you

Apart from the bot, **Slack as you** lets agents search and read what you can see in Slack. Direct chats are left out unless you turn them on.

They can also write in your name. You see each message first, and can change it. Loft asks even with Full access, unless you've allowed exactly that before.

## What Loft stores

Telegram doesn't let bots read earlier messages. So Loft keeps what its bots hear, for 90 days at first. Change that under **Stored messages…** in the bot's menu. From a group, it keeps nothing until you've said whom the bot listens to.
