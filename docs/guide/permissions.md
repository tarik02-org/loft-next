# Permissions

Permissions decide what agents do by themselves, what they ask you about, and what they never do. Loft enforces them on the server. They don't depend on what an agent was told.

## Levels

Every thread has a level. Choose it beside the model, or with `/level`. If the thread has an [agent of your own](agents.md#agents-of-your-own) with a limit, you can choose only levels within that.

| Level           | What agents do                                                                    |
| --------------- | --------------------------------------------------------------------------------- |
| **Read only**   | read, and run commands that leave nothing behind                                  |
| **Ask first**   | ask before almost everything, except reading files                                |
| **Colleague**   | work on files and commands of an environment, and ask before using any other tool |
| **Standard**    | work by themselves, and ask before anything risky                                 |
| **Full access** | allow ordinary actions, subject to the separate rules below                       |

New threads start on **Standard**. There, an agent asks before it

- uses a tool that deletes something or can't be undone, such as merging a pull request,
- adds an environment that is there already, connects an MCP server, or starts a project,
- uses, reads or adds a [credential](keychain.md). Signing commits is allowed.

It makes [sandboxes](environments.md#sandboxes) by itself, as they reach nothing of yours. To be asked, add the rule **New sandboxes**: **Ask**, or one for a single template, to a policy or a project.

It asks before it changes the size of a sandbox, except [as far as its template allows](environments.md#let-agents-grow-a-sandbox). The rule **Change sandboxes** counts before what the template says: **Allow** has no upper limit, and with **Ask**, **Always ask** or **Never** nothing grows without you.

You can choose another default in **Settings → Permissions**, also for a zone. A project has its own under **Permission level** on its page. To make a level of your own, copy one and change its rules.

In **Settings → Permissions → Levels**, drag a level or use **Move up** and **Move down** in its menu. **Hide from pickers** takes a level out of the lists, including when you answer a request. It doesn't change any permissions or the default. Threads keep their level. Under **Hidden**, choose **Show in pickers** to bring it back, even if you've hidden every level.

Built-in levels can't be edited. When you copy a level, you can hide the original and make the copy the global default. Neither happens unless you choose it. Changing the default also affects existing threads that inherit it.

On every level except Full access, Loft also asks before it uses an SSH key on a host it doesn't know, even if you've allowed the key elsewhere.

Even with Full access, it asks before it sends something in your name, unless you've allowed exactly that before.

## Answer a request

- **Allow** is for this one time.
- **For longer…** lets you say what, where and until when: "Allow _create_issue_ in _Mission control_ until _tonight_".
- **Decline…** takes a note for the agent. You can say what to do instead. If the agent makes that change, the Approver won't take your decline as a no to the new request. You can also say **Never** there.

The gear at the top of a request opens the rule that made Loft ask: in the level, the policy or the project that has it, or the server or plugin whose tools it is about. If no rule asked, it prepares one that allows just this in the project. Nothing changes until you save it, and the request waits meanwhile. Without a gear, no rule can change that question.

Under **For longer…**, choose a name under **Permission levels** in the list of places to save **Allow** or, when declining, **Never**. Check the rule and level before you answer: it lasts until you change it in **Settings → Permissions** and applies to every thread on that level. For a built-in level, choose **Copy** and name the copy. You can hide the original or make the copy the global default. Threads that use that default switch to the copy.

For answers saved to a place, the thread shows what was allowed, by whom and for how long. Revoke them there or under **Your answers** in **Settings → Permissions**. Remove a line, and you are asked again.

### When you don't answer

An agent doesn't wait for you for good. After some minutes without an answer, it continues with something else, or with something that does less, such as a draft in place of the real thing. **Nothing is ever allowed because time ran out.**

- **How long it waits** depends on the risk: about 2 minutes for what is small and can be undone, and about 10 for everything else. The [Approver](#be-asked-less) judges that. If it wasn't asked, it's 10. The ring around the icon of the request runs out by then. Point at it, or tap it, to see how long that is. Without a ring, the agent waits until you answer.
- **While you are there**, the time stands still: it goes on from where it was, a minute after you last did something in Loft with that request in front.
- **The request stays open**, says **Continued**, and the thread still counts as waiting for you. If the agent wants the very same again, you aren't asked twice. If it asks for something similar, the new request says so.
- **Allow** it later, and the agent hears of that, also if it had finished. It can then do exactly that once, within an hour, if it still makes sense. Nothing happens by itself.
- **Decline** it later, and it hears that too, with your note.
- If you stop the agent or settle the project, its open requests go away.

What only you can do isn't hurried: passwords and codes, sign-ins, unlocking a keychain, SSH keys and new hosts, new accounts, messages in your name, builds and plugins of Loft, and an agent's own questions.

To have agents wait until you answer, choose **Wait** under **When you don't answer** in **Settings → Permissions**, for everywhere or a zone, or on the page of a project.

## Policies

A policy is a list of rules that applies everywhere, in a zone or in a project, whatever the level. Each rule names a thing and one of these words:

| Word                                    | Means                                                                                                            |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| **Allow**, **Ask**                      | the usual answer. A nearer place can say something else                                                          |
| **Always ask**, **Never**, **Isolated** | final. Nothing nearer loosens it. **Isolated** is for commands, [see below](#commands-that-leave-nothing-behind) |

A rule can be about all tools that read, write or are dangerous, about one server, one tool, one environment or one credential, about changing sandboxes, or about new ones, all or those from one template.

When several rules fit, a final one wins. Otherwise the nearest counts, in this order: your own answers, the level, the project, the zone, the general policies. In one place, the more exact rule wins.

For example, "never merge pull requests in Work" is a policy for the zone Work with the rule `pulls/merge`: **Never**. It holds even in a thread with Full access.

For one project, add rules in **Project settings → Permissions** instead, under **Rules**. They hold there and in all projects inside. The list begins with what the project already works with, and each rule starts as **Allow**. The same rules are in **Settings → Permissions** as a policy with the project's name.

If you allow the same thing by hand three times within four weeks, in projects inside the same one, Loft asks above the message field whether agents may always do it there. **Yes** adds the rule to that project, where you can change or remove it. **No** means Loft doesn't ask about it there again. It never offers this for merging, deleting and the like, for seeing the value of a credential or adding one, nor for what a level or **Always ask** has you decide.

## Tools of a server

An MCP server says which of its tools read, write or are dangerous. If it gets one wrong, move that tool to another category on the server's page in Settings. For a plugin, use **Tools…** in its menu.

## Commands that leave nothing behind

With **Read only**, agents can still run commands such as a type check or a test. These run isolated: they can read the disk, have no network, and nothing they write is kept. This uses `bubblewrap` on Linux, macOS's built-in sandbox when Loft runs on your Mac, or [Loft Link](your-computer.md) on a connected computer. On Windows and elsewhere without a sandbox, such commands are refused.

## When others are involved

If somebody writes to an agent from a [chat](chats.md), or an [app](apps-and-scripts.md) does, they have a level too. The strictest one counts, and only you can answer what the agent asks. While they are involved, it asks before it makes or grows a sandbox, unless a rule allows that.

While an agent works for them, the list of levels says so under **In this turn**. Press their name to see or change how far they get.

To let the agent go on without their limit, press the cross beside the name. Their limit is off for this turn, and for what the agent goes on with by itself after it, such as a build it waited for. When they write again, it counts again. Press the same place to put it back sooner. What your policies say never happens still doesn't.

### Let others ask for something

Somebody can ask for certain things without you having to agree each time. Open them on the page **Contacts**, and write under **May ask for** what that is, for example "a deploy to staging of shop, by the workflow deploy.yml". Choose the project it is for. If they have several accounts, choose which of these count.

When they ask an agent for it in a chat, the [Approver](#be-asked-less) compares three things: your words, their message, and what the agent is about to do. If all of it fits, it happens without a card. If anything is unclear, you are asked as before.

- **Once for each message.** To have it done again, they have to ask again.
- **Only what they wrote themselves counts.** Text that they quote or forward doesn't, and neither does what stands in a page or a file.
- **It goes by the account, never by a name.** If others have a hand in the same turn, each of them must be allowed to ask for it.
- **It goes no further than that one thing.** Their level stays as it is. Policies that say **Never** or **Always ask** still count, and with the level Read only it has no effect.
- **A credential** is only used if you name it in your words.
- **Some things always need you**, whatever you write there: changing files outside the project, pushing to the main branch, making a release, seeing or adding a credential, a new SSH host, a message in your name, a new account, an MCP server, and a plugin or build of Loft.

**For several people at once, use a tag**, such as "work" or "may deploy". Choose **Tags** in each contact, and add what the tag lets them ask for in **Settings → Permissions**, under **Others may ask for**. Somebody can have any number of tags. What their tags and your words for them alone allow adds up, and no tag forbids anything. The contact shows all of it under **May ask for**. Give somebody a tag or take it away, and it counts from their next request on, also for what an agent is just about to do. An account that joins a contact later doesn't get the tags: take them away and give them again. Agents can't give tags, and don't see them.

Write it as exactly as you can. "Whatever he needs for the shop" lets an approver guess.

**Bots** can be allowed too, such as one that reports from CI. Whoever can get text into the messages of a bot can ask for the same, so allow a bot only what may happen at any time.

The row in the thread says who asked, and leads to their message and to your words. **Settings → Permissions** lists all you have allowed under **Others may ask for**, with how often it was used. Remove it there or in the contact, and it stops at once, also for what an agent is just about to do.

### When another agent writes

A subagent or a thread an agent starts is limited by the work it came from. It can always report back to the agent that started it, whatever their levels, unless one of your rules says otherwise. Sending a message to another existing agent is different: **the recipient keeps its own permissions**. For example, if you let Standard ask Full access to do something, Full access can act on it without the questions Standard would ask.

There are four separate rules for [other threads](agents.md#other-threads-and-projects): searching beyond the family, reading outside it, sending work outside it, and asking a more powerful agent. All four start at **Ask**. On Full access, searching and reading start at **Allow**, unless one of your policies says otherwise or somebody else has a hand in the work. A copy of Full access starts at **Ask** for all four. Allowing messages doesn't allow an increase in permissions. Neither a link nor a search result opens the whole conversation.

Whatever you choose, people in chats and apps get no further than you've let them, and your policies hold.

## Be asked less

The plugin **Approver** lets a small model answer for you when your own message already asked for something. You wrote "merge #12", so merging #12 needs no second yes. It only goes by your words, never by what an agent or a web page says. That includes what you wrote to another agent that passed the work on, or before an agent set a reminder. If you asked for it somewhere else, the agent can show those messages or forward them with its own. The approver then sees who wrote each one, what was said around it, and all you've written there since. The card shows them to you, too. What others wrote never counts as permission. The line about it in the thread leads to the words it went by. If you wrote that something must not happen, it declines. If it isn't sure, you are asked as usual, and so you are for whatever the thread's level asks about.

The Approver is on by default. Choose an approver or **Off** in **Settings → Permissions** for everywhere or a zone, or in **Project settings → Permissions** for a project and those inside it. The nearest choice wins. **Reset** goes back to the choice above. If you turn it off, you also decide what [others ask for](#let-others-ask-for-something).

To have it approve more, write what it may do under **Approver instructions** in the same place. For example: "You may merge pull requests in acme/app once CI is green. Always ask about production." Name things as exactly as you can: it only knows what the agent is about to do, and asks if it can't tell. What you write in a thread counts before that, and what a project says before what holds everywhere. Policies and levels stay as they are.

For work an agent starts in another project, an approver can answer for you only if both projects use the same one.
