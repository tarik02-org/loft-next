# Words of Loft

One name for each thing, in the app, its messages, the command line and the docs. Use these names, and none of those under _Avoid_. A thing that is new gets its name here first.

## Who does the work

- **Agent**: who you talk to, and who does the work. You can set some up by a name, such as "Reviewer", with instructions, a **model** and limits of their own. A **thread** that has none of those says "No agent". _Avoid_: engine, bot, assistant, role, persona
- **Subagent**: an **agent** that another one has started for a part of its work. _Avoid_: child, worker
- **Harness**: the software that runs a **model** as an **agent**: Claude Agent, Pi, OpenCode, Antigravity. _Avoid_: engine, agent, runner
- **Model**: what a **harness** asks, such as Claude Opus. _Avoid_: agent
- **Provider**: where **models** come from, added with an API key or with your own account. _Avoid_: program, service
- **Vendor**: who made a **model**, such as Anthropic. _Avoid_: maker, provider
- **Profile**: a **model** and how it works, saved under a name. An **agent** can use one. _Avoid_: preset
- **App**: software outside of Loft that you let in. Loft's own is "the Loft app", and what Loft is registered as at a service is an "OAuth app". _Avoid_: program, access, client

## Where work is kept

- **Thread**: one conversation with an **agent**. _Avoid_: conversation, chat, session
- **Project**: several **threads** with their files and settings, which belong together; it can be inside another one. A **thread** that is alone in its own is only called a thread, until it gets a second one beside it. _Avoid_: workspace, place
- **Row**: one place to work in, in the sidebar: a **project**, or a **thread** that is alone in its own. The **threads** of a **project** are inside it, and have no rows. _Avoid_: item, entry
- **Zone**: a boundary around **projects**: a **thread** reaches only what is in its own. _Avoid_: workspace, space
- **Preset**: settings saved under a name to use in several **zones** or **projects**, as defaults or enforced
- **All zones**, **Only**: where something may be used. All has new **zones** too, and can have exceptions ("All but Work"). _Avoid_: everywhere, global
- **Chat**: a channel, group or direct message in a service such as Slack, and never a **thread**. _Avoid_: conversation, place
- **View**: what of an **agent**'s work **threads** show. You set it everywhere, for a **zone** or for a **project**. _Avoid_: look, layout, detail level
- **Stash**: messages put aside to send later. _Avoid_: drafts
- **Dictation**: speaking into the message field in place of typing. What is recorded for it is a **recording**, and what becomes of that is just text. _Avoid_: voice input, transcript
- **Problem**: something in Loft or its settings that gets in the way of **agents**. Each **thread** that tells of it adds a **report**. _Avoid_: issue, bug, feedback
- **Tour**: a few **stops** that each point at a part of the app. _Avoid_: onboarding, guide, wizard
- **Craft**: a page that an **agent** has made to show you something. _Avoid_: artifact
- **Memory**: a fact that **agents** keep for later **threads**. _Avoid_: note
- **Automation**: what sends a message to an **agent** without you, at a time or when something happens. _Avoid_: job, trigger
- **Contact**: somebody Loft remembers, with their **accounts**. _Avoid_: user, member

## Where commands run

- **Environment**: anywhere **agents** run commands: a **server**, a **computer** or a **sandbox**. _Avoid_: machine, host
- **Server**: an **environment** that Loft reaches over SSH. The one that Loft runs on is "Loft's server", and an MCP server is always called that in full. _Avoid_: host, machine
- **Computer**: an **environment** that is connected with Loft Link. _Avoid_: machine, device
- **Sandbox**: an **environment** that Loft makes from a **template**. _Avoid_: machine, VM
- **Shell**: what reads commands in an **environment**, such as Bash or PowerShell. What a person opens with one is a "terminal". _Avoid_: console, command line
- **Cluster**: a Kubernetes cluster that **agents** look into, and never an **environment**: no commands of theirs run there but in its containers
- **Template**: what **sandboxes** are made from. _Avoid_: image
- **Portal**: an address on the internet that leads to a port of an **environment** or to a **craft**. _Avoid_: tunnel
- **Isolated**: how a command runs when it has no network and its changes are thrown away. _Avoid_: in a sandbox

## What agents can use

- **Equipment**: the MCP servers, **skills**, **environments** and **accounts** that **agents** can use. _Avoid_: toolkit, resources
- **On**, **On demand**, **Off**: whether **agents** have a piece of **equipment** from the start, add it when they need it, or don't know about it. _Avoid_: available, sent away
- **Add**, **Remove**: what you or an **agent** do with a piece of **equipment**, for a **thread** or a **project**. _Avoid_: bring in, take, send away
- **Skill**: instructions for one kind of task, read when it comes up. _Avoid_: command
- **Plugin**: a part of Loft that can be turned off. _Avoid_: extension

## What agents may do

- **Permission level**: how far one **thread** goes; just "level" where permissions are already the subject. _Avoid_: mode, access
- **Read only**: the **level** that reads and answers, with commands **isolated**. _Avoid_: Read
- **Ask first**: the **level** that asks before each command and change. _Avoid_: Ask
- **Colleague**: the **level** that works freely in the **project** and asks outside of it. _Avoid_: Project
- **Standard**: the **level** that works freely in the **project** and follows your **policies** outside of it. _Avoid_: Work
- **Full access**: the **level** that asks only about what always asks. _Avoid_: Full
- **Policy**: **rules** that always apply, in a **project**, a **zone** or everywhere. _Avoid_: permission set
- **Rule**: one entry of a **policy** or a **level**. _Avoid_: line, word
- **Tag**: a name that you give to **contacts**, such as "work", to let everybody who has it ask for the same. _Avoid_: group, role, label
- **Restriction**: what can't be used with certain **models**, and only that. _Avoid_: limit, rule
- **Approver**: the small **model** that answers for you when your own words already allow something. _Avoid_: reviewer, judge
- **May ask for**: what a **contact** can have **agents** do without a question to you, in your words. _Avoid_: grant

## Accounts and credentials

- **Connection**: a service that Loft is connected to. Without a network, Loft is "offline". _Avoid_: integration
- **Account**: who you are at a service, such as octocat on GitHub. _Avoid_: connection, login
- **Credential**: anything that is kept in the **Keychain**: a token, a **login**, a key. "Secret" is only for what a service calls so, such as a client secret. _Avoid_: secret
- **Credential of a project**: one that only a project and those inside it have. Others are for **zones**, or for one thread. _Avoid_: project secret
- **Login**: a **credential** with a user name and a password for a site. _Avoid_: account
- **Keychain**: where Loft keeps **credentials**. _Avoid_: vault, secrets
- **Sign in**, **Sign out**: what you do at Loft or at a service. _Avoid_: log in, let in

## What you do

- **Settle**: say that you are done with a **project** or a **thread**. It is then **settled**: out of the list, and back when something happens there. Both also settle by themselves, once their work is done or after some days, unless you choose "Keep open", or "Do not settle" for a row. _Avoid_: archive, done, close
- **Snooze**: hide a **row** until a time that you choose. _Avoid_: hide, mute
- **Mute**: get no notifications of a **thread**. _Avoid_: quiet
- **Close**: take a tab off the screen, and nothing else: its **thread** stays open. _Avoid_: end, settle
- **Reopen**: bring back what is **settled**. _Avoid_: restore, unsettle
- **Compact**: shorten a long **thread** for the **model**; what takes its place is a **summary**. _Avoid_: sum up
- **Handoff**: a **thread** moves to another **harness**. _Avoid_: handover, handing over
- **Delete**: something is gone. A **project** can be **restored** for 30 days, all else can't. _Avoid_: remove, forget
- **Restore**: bring back a deleted **project** with all that it had. Those you can restore are **Recently deleted**. _Avoid_: recover, undelete, trash
- **Remove**: something is taken off a list, and stays what it is. _Avoid_: delete, forget, take away
- **Turn off**: something stays, and nothing uses it until it is turned on. _Avoid_: disable, remove
- **Revoke**: end a permission that you gave. _Avoid_: take back
- **Reset**: go back to the default. _Avoid_: take back

## How to write

- Short, plain and active, in sentence case. "You" is the person, and contractions are fine.
- A text is there because somebody has to decide or do something.
- An error says what happened and what to do: "Couldn't save the file. Try again."
- A button is a verb, and what it opens uses the same one.
- What "it" or "that" stands for is in the same text. "Nobody" and "somebody" give way to "you" or a name.

| Instead of                            | Write                      |
| ------------------------------------- | -------------------------- |
| as usual, the usual one, the main one | default                    |
| nothing is like this, nothing found   | No results                 |
| The thread was not settled            | Couldn't settle the thread |
| zero is never                         | 0 means never              |
| by itself                             | automatically              |
| goes on                               | continues                  |
| not any more, no more                 | no longer                  |

## In the code

Some code has older names, which change when a file is touched anyway: `engine` is a **harness**, `Harness` a **provider** with your own account, and `Machine` a **sandbox**. `closed_at` of a **thread** is when a person **settled** it.
