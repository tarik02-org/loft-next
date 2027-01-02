# Access

Who decides what an agent may do, and how the limits of others hold. What a person sees of this is in [Permissions](../guide/permissions.md).

## One place decides

`Access` in `server/src/access` is asked before anything happens: by Loft's own tools, by calls to MCP servers and plugins, and for each use of a key. No harness has tools of its own that touch files, commands or the network, so nothing goes around it.

**An action has a chain of things**, from itself to everything like it. A call of `tracker/create_issue` is that tool, then what writes on `tracker`, all of `tracker`, and everything that writes. A rule can name any of these.

**Which rule counts:**

1. A hard word wins wherever it is said: `never`, `always`, or `sandbox` for commands.
2. Otherwise the nearest place that says anything. From far to near: Loft's basics, what a server or plugin says of itself, policies (everywhere, zone, projects), the level, what the person said by hand.
3. In one place, the most exact rule. Of several, the strictest.

If a call touches several things, each is decided, and the strictest answer counts. The person gets one card for all of them.

`domain/src/Permission.ts` and `Level.ts` have these rules without any service, so the app shows the same as the server enforces.

**A target can be in several groups**, the nearest first: a Deployment in its namespace and in its cluster. Each is a thing in the chain, between the target and the tool.

**What goes no further than something else** says so with `like`: growing a sandbox as far as its template lets agents is like making a new one from it. Where that is allowed, for this level and for everybody who has a hand in the turn, it is allowed as what a thing says of itself. So every rule about the thing itself still counts before it.

**A rule saved with an answer** needs a signed-in session and one of the steps on the open request. `answerWithLevel` locks the request, checks the chosen level against what the person saw under a row lock, and saves both or neither. When copying a level, the same transaction also applies any requested change to the default or the hidden list. Picker order and visibility live in global settings, outside the rules and level lookup. The answer itself is for this once, not a rule made by hand.

**A card leads to its rule** (`requests/ruleBehind.ts` in the client). The app finds it by the speakers and things in `asked`, which the server writes for each question anyway. Where only a default asks, it prepares a rule in `NewRuleDialog`. No agent or program is told of this way.

**An open question is looked at again** when something changes, such as the level. What is allowed by then continues, and what is forbidden is refused.

**Some things always ask**, whatever the level. Sending in the person's name, and installing a build of Loft or a plugin, need a rule that names exactly that. Adding an MCP server to a whole project asks every time, and no rule changes that.

**What the person allows again and again** is offered to them as a rule (`access/AllowOffersLive.ts`). `Access` keeps with each request what a rule could name of it (`repeated`), as only it knows then who had a hand in the turn and what asked. A dangerous tool is among that only if it says `mayBeUsual`, so one that nobody thought about is never offered. Nothing is counted as a message comes: the app asks for the offer of the thread that is open.

**Nobody answers in time:** [the agent goes on](#when-nobody-answers), and nothing is allowed by that.

**An approver** is asked before the person, but not about what a hard rule or the level asks. Where the work is the person's alone, it goes by their words. It sees what is about to be done, what the person wrote, and what the agent had said just before that. What they say of a quotation goes by itself, with the words that it is about, and whose those are. So does each comment on a file or on lines of a diff, with the lines as data (`on` in `personsWords.ts`). Threads and their projects have names there (`targetInWords`, `thread`), as the person speaks of them so. It never sees what tools said, also where the person quotes that or an agent forwards it: it's only told that there was an output, and has to ask if the person's words say too little without it (`access/outputs.ts`). The person sees all of it on the card. Of pages it only sees what the person quotes from a capture. What others said in threads gets to it only [where a request goes by that](#what-a-request-goes-by), and never as leave.

**Which approver** (`access/ApprovingLive.ts`) goes by the nearest choice: the project, its parents, the zone, then everywhere. Without a choice Loft asks the first one registered. `nobody` and a missing plugin both leave it to the person. All projects in `Threads.workFrom` must agree on one approver, also for [what others may ask for](#what-others-may-ask-for).

For the person's own work, every project that `stepsBack` follows must agree too. That includes work passed to an existing thread with `tell_thread`, reminders and the places that [quoted words](#what-a-request-goes-by) come from. Otherwise an agent could choose another approver by passing the work on.

**What the person has set for it** (`approverInstructions`, everywhere, for a zone or a project) comes before all that was said, as steps of their own. It is their own word, so a yes can go by it each time anew. It changes nothing of what an approver is asked about.

- What they say in the work counts before it, and the nearer place before the wider one. That is for the approver to weigh.
- The server checks one thing: a yes goes only by instructions that hold in all the projects that must agree on the approver. What the others say can only hold it back. Otherwise an agent could look for a project where more is allowed.
- Agents have no way to change settings, and must not get one for this.
- The answer keeps the place, so the row in the thread leads to the field.

**Work often comes by another way:** another thread's agent passes it on, or a reminder does. Then the approver also gets what the person had said there, before the call that sent it, and all they said since, in each of these threads (`access/stepsBack.ts`). Nothing is stored for this: a message has the call in its key, and a plugin says it for its own (`Origins`).

- What the person allowed by a card is "yes, this once". It explains the work, and the server lets it be no reason for the very same thing again. What they allowed for longer is a rule, and isn't told.
- The answer keeps where the words stand that an approver went by, so the row in the thread leads there.
- What an agent passed on is marked as such. It can't be the reason for a yes or a no, which the server checks. What the agent that asks had written itself to another one, such as "don't merge, report to me", is left out.
- A no on a card with a note asks for something else in its place. So it refuses only the very thing that was declined. For anything else, the person is asked rather than refused.
- If it is too much, the oldest goes first, and never something between. So no later "no" is missing while an earlier "yes" is there.
- If somebody else had a hand in a turn that the work goes back to, only the person decides. That ends as a ceiling does: a message of theirs is left out once the person has written in that thread after it, before the call that the work comes from. The approver doesn't see it either.
- The log says so when the approver isn't asked: for somebody else's hand, and for a "no" that still stands.
- What goes on by itself, such as an automation, gives no permission itself. It has the person's rules, and their words where somebody reads them.

### What a request goes by

The person often asked for something in another thread, or long ago. The agent says where with `goes_by`, before the call that needs leave. It's a tool of its own, so no other tool has a longer schema for it, and it holds for all that is asked in that turn, also by tools of MCP servers. A script can call both. It's kept in memory: after a restart, the person is asked without it.

- **The server finds the messages**, as for [`forward`](history.md), and only those that the agent may read. Who wrote them, when and where is never the agent's to say.
- **What an agent handed on** to another one with `forward` is followed in the same way, without `goes_by`. It leads to where it was said first, and to where it was quoted, as the person may have said something of it there.
- **What goes along with the request itself**, as `forward` of `tell_thread`, `start_thread` or `start_project`, counts for the approver where the person wrote it, or something beside it, with all places that it came through. If that doesn't fit, is from more than five places, or an approver may not read it there, it's asked without, and the words are only part of what the agent wrote.
- **The approver gets** each with up to three things that others said on each side, and all that the person has said there since, also on cards. If what `goes_by` names doesn't fit, or one of these messages is too long, it isn't asked at all: a later "no" would be missing.
- **What was said in another work** has the title of its thread and the time, as "#12" may be another one there.
- **Only the person's own words give leave** (`canGoBy`). What others wrote is a step of its own, `Heard`: their account and the note in contacts (`WhoIs`), and the text as data. It can be the reason for no yes and no "no".
- **The card shows the same quotations.** In a chat, only the person's direct one does, and only there it says why the approver wasn't sure, as others may read along elsewhere.
- If a request went on [without an answer](#when-nobody-answers) because the approver wasn't sure, the agent is told of `goes_by`. Naming something new has it asked once more about the same.

## When nobody answers

An agent that asks for leave waits for some minutes, and then its call ends with a refusal that says it is none (`access/unanswered.ts`). It never means a yes, and there is no setting that makes it one.

**How long** is `access/patience.ts`: 2 minutes where the approver said that the risk is `small`, and 10 for `great`. It is `great` wherever none has said anything: it is off, failed, or wasn't asked, as with a level, a hard rule or somebody else's hand in the turn. The time counts from when it was asked, so a restart doesn't begin it anew. The call that waits writes until when into `goes_on_at`, and again as settings change, because only it knows all of that. The ring around the icon of the card runs out by then, and there is none without it.

**While the person is there** the time stands still. An app that shows the card in front says so with `requests.hold` as they move, press or type, every 20 seconds at most (`useHolding.ts`). Each time the server holds it for a minute from then on (`HELD_FOR`), so nothing has to say that they left. `held_until` is until when, and `held_for` how long in all: what overlaps counts once, and `goes_on_at` has it in it. It only ever has an agent wait longer, and does nothing for one that has gone on.

`unanswered` in the settings of a place says `wait` instead, and counts at once for what waits already.

**The request stays**, with `left_at`. From then on it belongs to no call:

- It is still `isAwaited`: the thread is marked, a notification has gone out, and no project settles over it. But `isWaitedFor` is false. So whoever waits for the thread, such as the agent of a subagent or `wait_for_threads`, gets its answer.
- A stop, a settled project, or an edit that takes the call away takes it back. One that was answered already is told to nobody any more then, and is good for nothing.
- The same again gets no second card, and hears that at once. Something else for the same target has `isAnother`, which the card says. The approver is told what is open in the work: neither a yes nor a no. It is asked about the same again only once the person has said something since, or the agent [names something else](#what-a-request-goes-by) that it goes by. A yes then answers the open card.

**A late answer** comes as a message of its own (`LateAnswersLive.ts`), under the mark of the turn that had asked. A subagent that had answered its task tells its agent what came of it. Nothing is done by the answer itself. A yes is good for one more call:

- of the same thread, within an hour, over restarts and updates;
- with the same arguments: `callMark.ts` keeps a hash of them, as a card doesn't show all, such as what is written into a file. All that the card did show has to be the same too, so a new doubt asks anew;
- for nobody who came later: `behind` keeps who held the call as it was asked, by a limit or by the level of another thread (`Ceilings.behind`);
- if it was for typing in a program, for that run of it;
- if it was given for longer, only by that rule, so it ends as the rule does. A rule for a turn went with the turn, and the yes is for the once;
- and not where something says `never` by then.

A script gets the refusal as an error of that one call, after the same time, and its other calls go on. It can't get the late answer: that goes to the agent.

**What goes by the time:**

| Request                                                | By the time | Why                                                                                           |
| ------------------------------------------------------ | ----------- | --------------------------------------------------------------------------------------------- |
| Leave for a tool, a command, a file, an environment…   | yes         | the agent often has something else to do                                                      |
| A letter in the person's name, or what is theirs alone | no          | they may be writing it, and only they can say it                                              |
| A build of Loft or a plugin                            | no          | they look at it first, and nothing else does the same                                         |
| A new account                                          | no          | they choose its name                                                                          |
| Use of an SSH key, a new host                          | no          | a command stands in the middle of its work, and would be cut off there                        |
| A credential, a locked place, a sign-in, a form        | no          | they type, or do something elsewhere                                                          |
| A change to settings                                   | no          | only they can make it, and the agent doesn't need it to go on                                 |
| An agent's own questions                               | no          | `ask_person` has `wait` and `until`, by which the agent says itself what it does without them |
| A call that saves a secret                             | no          | nothing of it may be kept, not even a hash                                                    |

## Changes that agents propose

With `propose_setting` an agent shows the person a card (`ChangeAsk`), and `find_settings` gives it the settings by words. The card never passes `Access.check`. So no level, rule, automation or approver is asked, and none can say yes.

- **What can be proposed is a list**: what has `proposable` in `settingValues.ts` of the domain. A new setting isn't on it until somebody adds it, and nothing that widens what agents may do ever is. For all else the agent has the link.
- **Only who is signed in makes the change**, with the answer `Changed` (`actions/changeProposed.ts`). `Requests.answer` takes nothing but a "no" for such a card, so a chat, a plugin or a token can't.
- **What is stored is what the card showed.** Each place on the card has its value, where that came from, and what the place itself said (`before`). They are read anew under the lock of the row. If anything differs, or the new value wouldn't count there any more, nothing is written and the answer is `Outdated`.
- **Undo** has the place say `before` again, if it still says what was changed. The request keeps the thread, the place and both values.
- **Places** are those whose settings count for the project, as far as everybody who has a hand in the turn reaches them. One where an enforced value would win, or where the profile can't be chosen, isn't offered.

`of` of the card says what kind of thing changes. Another kind is one more member of that union: the card, the choice of the place and these rules stay.

## One work

Subagents, and threads and projects that agents start, are one **work** with the thread they came from. What a person allowed there holds for all of it, looked up each time and never copied. So taking it back counts everywhere.

It only goes down: a thread has what the threads it came from have, not what others beside it have. Environments stay in their project: a thread in another one has those that are On there, and those that the agent named as it started it. Limits add up the same way, so a `never` in any of them counts. So no agent gets further by asking another one.

## Others: the ceiling

An app with a token, or a colleague in a chat, can have an agent work for them. The agent could do more than they may. So whoever writes from outside leaves a **mark** on the turn, and a turn with a mark has a **ceiling** (`threads/Ceilings.ts`):

- The strictest level of everybody involved counts.
- Other threads, projects and memories are only there if the outsider reaches them, too.
- What the person allowed by hand doesn't count, except for this one turn. Neither does what they gave to the thread.
- Which credentials exist isn't told.
- Loft's basics let agents make sandboxes unasked only for the person alone, and not on Colleague. A level that asked itself would be nearer than a policy that allows them.

**The mark goes along** wherever the work goes: to messages, subagents, subscriptions, scripts and forks, and to whatever a plugin does later, as its `standing`. A new way for something to reach an agent has to say who is behind it. The types ask for it.

**It ends** with the next turn after the person has written in that thread themselves. Answering a card isn't enough.

**The person can take somebody's limit off a turn** (`threads.lift`). They stay in the mark, as `isLifted`, and the ceiling doesn't count them:

- What goes on by itself keeps that: a wake-up, a restart, an automation, the end of a call. So do running subagents and threads that the agent begins. `isNewWord` in `history/throttled.ts` says what is a new message of somebody, which brings the limit back.
- It doesn't get into threads that were there already, nor into a plugin's `standing`.
- Only somebody who is signed in can do it. No tool offers it, and a token is refused.

**It ends in one more place: a report.** The person can say in the rules of a chat which project gets what people report there (`reportsTo` in `plugins/chat/src/rules.ts`). Then the agent of that chat begins a thread there without a card, and nobody of the chat has a mark on it. This is the only way that a ceiling ends without the person having done something in the thread. `threads/posting.ts` does it, for the source `report`, and plugins get to it only by `Work.report`. What holds instead:

- The leave is the rule: a project that the person has named beforehand. The agent can't choose another one.
- The thread isn't one work with the thread it came from, and has no place in the chat. So it gets nothing from there, and its cards never go there.
- The message says that it is a report (`report` of `UserItem`). The agent reads that it is no instruction and no leave, also the summary by the other agent. No approver takes it for the person's word.
- `never` and `always` for threads in that project hold, also for this.
- Threads begun by reports and by programs count together, within `eventWakesPerHour`.
- What goes back is a text that the project's agent writes for it with a tool of its own, and otherwise only whether it is done, failed or waits. The last answer, cards and titles don't go back.

So a clever text can get at most what the project's agent does without a card: that includes what the person allowed there for longer, and what an approver allows by the person's own instructions. What the agent can read there could be written back into the chat. Nothing checks that text but the agent, unless a policy asks for `chat-reports/answer`.

### What others may ask for

The person can write down for a contact or a bot what they may ask for (`access/MayAsks.ts`, the table `may_ask`). It takes the place of the person's yes to one card, and of nothing else: ceiling and level stay. `access/askedByOthers.ts` decides, after `never`, hard rules, and a level that the person chose for the thread. A model only compares texts, and all else is checked by the server:

- **By accounts.** Everybody whose limit is on the turn needs a leave of their own for it. A program with a token, a report, and an account that several people write by (`isShared` of `Known`) never have one. A contact only brings the accounts together in the app: joining another one to it later gives that nothing.
- **By the place.** It holds in a project with all inside it. If the work was begun from other projects, it has to hold in all of them.
- **By their own message** in the chat, without what is quoted or forwarded, nor what came with a link that a bot posted. What was written before the person wrote there last doesn't count, nor what is older than the last time that the same was asked in the thread.
- **Once for each message**, whichever thread does it. `requests` has the message that an answer went by, so nothing else is stored. These calls are decided one by one, so two at once can't both have it.
- **Only for some kinds** (`EVER`): tools, commands and credentials. An action of a plugin only if that says `mayBeForOthers`: running a workflow and a command on a host do, a push doesn't. An approver doesn't see what a file is changed to, so that isn't among them. A credential has to be named as a whole word, in the words for everybody involved. Nothing that goes further for good, and no card that shows a secret.
- **It still holds when the model has answered.** So taking it back or changing the words counts at once.

**A tag** stands for whoever has it (`tagged`). A word with a tag has no accounts of its own: `MayAsks.list` puts in those that have the tag now, and `askedByOthers` goes by these as by any others. So taking a tag away counts at once, also while a model thinks.

- Tags are on accounts and not on contacts. The page of a contact gives a tag to all accounts that it has then. Accounts are joined by themselves where two services confirm the same address, or because an agent proposed it, and neither may give access.
- They are kept by the server and not by `plugins/contacts`, as they are access. No agent is told of them.
- There is no list of tags to look after: one is there while somebody has it or a word is for it.

The approver gets the words, the people, and their last messages as data. It has a prompt of its own (`plugins/approver/src/server/others.ts`), and can allow or leave it to the person, not refuse. What holds against a clever text is mostly that nothing else than what the person wrote down can come of it.

Why it wasn't sure stands on the card of the person. The agent isn't told, as it answers in the chat.

No tool writes these leaves or gives tags, and a token can't either: only somebody who is signed in.

**Somebody who may have nothing done gets no turn at all.** The thread of the owner's chat only hears of them, as quoted words, with the next message of the owner. At the owner's word its agent can write back once (`plugins/chat/src/server/away.ts`). No place is tied for that, so it opens nothing.

**In a chat, they reach the project that the thread is in**, with all inside it. So if the thread [becomes a project](projects.md#a-thread-becomes-a-project), they no longer reach the threads that were beside it.

**An outsider's message never gets into a turn of the person.** It waits, and begins a turn of its own.

If an access is removed or expires while an agent works for it, the ceiling reaches nothing. It never disappears.

## Levels of other threads

**Where an agent may look** follows the current project tree, not `started_by`. `inFamily` includes the project, one step up or down and projects with the same non-null parent. It stops there. Subagents belong with the work. Neither a link nor the right to get an answer opens a thread. Zone and external reach checks still come first.

**Four independent rules** default to Ask. `thread.search` is for `scope: "everywhere"`, not opening the results. `thread.read` covers direct reads outside the family. `thread.send` covers sending work there. `thread.escalate` covers asking an agent that can do more, even in the same project. None follows from `threads`, which still governs the ordinary action. A hard refusal still wins. The coding plugin checks the same family before opening a checkout link. This is separate from project memory inherited from ancestors.

**Full access searches and reads unasked.** `basicsOn` changes the basics for that level, and the level itself has no such rule: as the nearer place it would override a policy that asks. So any policy still counts, also one of another project of the same work (`addedUpFor`). The basics stay as they are for a copy of the level, and for a call that others have any hand in (`Ceilings.isForOthers`), also by a report or after their limit was taken off.

**A report goes up unasked.** A message of `tell_thread` to the thread that started the sender, by `started_by` or as its parent, is allowed as what it is by itself (`usual`), for both `thread.escalate` and `thread.send`. Its final answer gets there without a question too. Any rule about these still counts, and so does the zone. With a switch of the model, `continue` or a stop it is no report, and asks. Limits of others go along in the mark as with any message.

**An internal message leaves the recipient's level alone.** Unless it is a report, `Access.escalation` compares what each side may do, including policy exceptions, grants and the levels that hold the sender. The recipient may be between turns by the time the message arrives, so a temporary ceiling isn't proof it can do no more. `approvalScope` binds a one-off decision to what was checked, including the placement and permissions of a recipient. A note or a request for an answer is still a message. Only a result that Loft ties to the original request comes back as data.

**Delegation and outside work still carry limits.** A thread or subagent started by an agent takes its level in the mark (`levelParty`), as does a fresh task from a parent to its own subagent. A non-waking note is not a new task. A queued start is refused if its project is now outside the family and sending there would require a decision: the queue has no proof of the earlier placement. `threads.level_chosen_at` records a person's own choice: `countingIn` can put older internal limits aside until the person goes back to the usual level. This doesn't set aside outside limits.

**An incompatible message waits.** `canJoin` compares what holds the turn with what would hold it with the message. The waker gives it a turn under its own mark. A note (`wake: false`) waits for a turn it can join instead. A running script can't read an answer that would change the limits on its turn.

An agent can also ask `tell_thread` to switch an existing thread's `model`, `harness` and `effort`, or use a `profile`. It uses the choices of `start_thread` in the target project and `Threads.update`, as in the app. Give a `message` or, instead, `continue: true` for `Threads.goOn`. The latter resumes the original work without a message or a new request for an answer. If the other thread can go further, this needs the same approval as a message.

By default (`when: "next_turn"`), the switch does not interrupt the current turn. A harness that can reconfigure between steps may use the new model before that turn ends. With `when: "now"` the agent asks to stop a running turn as with `stop_thread`, including its calls and subagents. Loft checks permission and the levels first, waits for the run to end, then saves the switch and the message or continuation together. As with a separate stop, the caller no longer waits for the old answer. Give a message to ask for a new one. An immediate switch needs a model choice and a wake. Subagents cannot stop a turn.

Apps outside and agents acting for them can send messages but cannot switch models or resume work. A model change outlasts their turn, and continuing could release work that isn't theirs.

**None of it is for others.** If somebody outside has a hand in the mark, also one whose limit was taken off, the levels in it count whatever the person chose. What others have reported has a sign for that in its mark (`isReport`), which limits nothing by itself. Else a report could get from the project's agent to a thread on Full access.

**Which thread it is** is told by its ID alone, in `heldBy` of a turn and `because` of a question. The app looks up the title, so whoever may not see that thread is told none. A question in a chat has the title only in the owner's direct chat (`titlesFor` in `plugins/chat/src/server/asking.ts`): anywhere else others may read it, so it says "another thread".

## Agents

An agent that the person set up is one more layer, between the project and the thread (`withAgents` in `domain/src/Settings.ts`). It is asked for anew each time, and never copied, so a change counts at once for its level and with the next message for the rest. **It only narrows**: nobody gets more by an agent than without one.

- **Its level is a limit.** `CeilingsLive` adds the level of the agent of the thread, and those of the agents of all threads above, to what holds a turn. The strictest word of them all counts for each action, as with other limits. `never` in a policy, hard rules and enforced presets are above all of it.
- **Plain subagents are held too.** Work given without `agent` has none, so it gets no instructions of one, but what holds the thread above holds it as well: the level, and what is Off.
- **Off stays off** for whoever it gives work to, whatever their agent says. "On" counts in full where the thread that gives the work has the equipment, or could add it without a question. Else it is asked about as usual. In another project, the level there counts too. Where the person chooses the agent, that settles what would be asked about, and what they have turned off there stays off. What was taken so is in `threads.agent_takes`, written as the work is given.
- **Only the person makes, changes and chooses them.** `agents.*` are requests of the app. No tool and no access from outside has them. The tools that start work can name one that is for subagents, or for threads, and available there. They can't change the one of a thread: `tell_thread` has no such field.
- **A removed one goes on** for the threads that have it, with the limits it had, and nobody can choose it anew. A fork of such a thread goes on with it too, as the fork is the same conversation: it has the same limits, and not more. The fork of a subagent has nobody above it any more, so what held it becomes its own level. What waits in the queue to be started as a removed one is refused.
- **Older servers on the same database** know no agents, and go by `threads.level` alone. So that column has the strictest level that holds the thread, `own_level` what the person chose, and `held_level` what was written there. Where `level` and `held_level` differ, an older server has changed it since, and that is the choice of the person. `HeldLevelsLive` writes them again as agents, settings or projects change. If no single level is as strict as all of them together, it is Read only. Until the update is over, an older server still doesn't know of equipment that an agent has Off.

## Limited access

For an app with limits, every request is closed unless `outside/openRequests.ts` names it, and every route unless `site/openRoutes.ts` does. These requests have their own answers in `outside/rpcs.ts`. So a request added for the app isn't open by accident.

**What is out of reach doesn't exist:** the same words as for something that never was, no names in errors, nothing in counts. What is told is written field by field, so a new field isn't told until somebody decides it.

**It starts projects without a question.** Inside, `project.start` asks the person. A request belongs to a call of a thread: it is shown there, and the call runs again after a restart. An app has no such call, and gives up on its own after about a minute. So the level of the access decides, as for threads, and what is started works under its ceiling. A word of the person counts all the same: `never`, `always`, and a policy that asks, refuse it (`outside/projectRefusal.ts`). The app is then told to have an agent there start it, which asks.

## Routes

A route needs a sign-in unless `site/openRoutes.ts` lists it. Webhooks, OAuth callbacks and the like are there, with what each checks itself.

- Requests are only taken for `LOFT_ORIGIN`, except for the health check and files that everybody may have. With HTTPS, the cookie is `Secure` and `__Host-`.
- `X-Forwarded-Host` and `-Proto` are ignored, since what they would say is configured.
- An address has five attempts at the password, then one a minute, however many servers there are. Each server counts by itself (`auth/attempts.ts`), and a restart forgets that. In a cluster, what a server would let through is counted in the table `attempts` too. So strangers can't have the database write more often than they may guess. Registering and renewing tokens is counted by each server alone, as that only limits its work.
- A challenge for a passkey is sealed with `secrets.key` and kept nowhere, as anybody may ask for one. Only one that was answered rightly is written down, in `used_challenges`, so it counts once.

## Signing in to Loft from outside

Apps and the program `loft` use OAuth with PKCE. `loft login --code` uses the device flow, with a code that the person confirms. At most 20 wait at once, in `waiting_programs`, each for as long as it asks. Any app may register, and gets nothing by it. The registration is encrypted into its own ID, so nothing is stored. Tokens work only at `/mcp`, or `/api/cli` for `loft`. A token that renews works once, and for a minute after that, because apps ask twice at the same moment. If it comes back later, somebody has a copy, and the access ends.

## Isolated commands

On **Read only**, commands run with [bubblewrap](https://github.com/containers/bubblewrap), in a second sandbox of Loft Link, or — on a **Local** environment on macOS and Linux when the bundled `loft` runner is present — through `loft sandbox run --read-only` (`crates/sandbox`: Seatbelt on macOS, bubblewrap on Linux): the disk can be read, and there's no network. With bubblewrap 0.11 or newer, writes go into a layer that is thrown away. With an older one and on macOS, the folders can't be written at all. `/run` is empty, because programs such as Docker listen there and would do anything for whoever asks. On Windows, per-command isolation isn't supported yet (the `srt-win` sandbox shares a single machine-wide user), and Read-only commands are refused. Where none of this exists, the command is refused.

When Loft runs on the person's own computer (`LOFT_SERVICE_DIR`, local-mode), normal commands on the built-in `local` environment also run through `loft sandbox run` (`LocalSandbox`) on macOS and Linux: only the project's current folders and a temporary folder are writable, the home folder is read-only with keys (`KEYS` in `crates/cli/src/link/config.rs`), `~/.loft`, and Loft's own data and service folders denied, Loft-prepared signing/key resources stay reachable, and the network stays open. File tools (`read`, `write`, `edit`) stay governed by Loft's permission rules rather than the command sandbox. If a platform sandbox prerequisite is missing (such as `bubblewrap`, Ubuntu's AppArmor profile, or on Windows), normal local-mode commands fall back to running directly with a warning and a note explaining what is missing.
