# Projects and zones

How projects pass things down, what zones separate, and what happens when one is moved or deleted. For people: [Projects](../guide/projects.md).

`domain/src/projectTree.ts` and `Settings.ts` have the rules without any service, so the server and the app agree. `projects/Projects.ts` has everything that is done to a project. Changes to the tree run one after another, under one lock.

## Rows of the list

Every thread is in a project, and most projects have only that one. To a person, such a project is just the thread. So the list has **one row for each project that is stored**, and `isProject` of a `Branch` says what the row is called. `groupsAmong` in `projectTree.ts` decides it, for the pickers and the page Projects too: a project has several threads, or a person has put something into it, or has made it without a thread and named it. What an agent has started inside does not make it one.

A row is a project that is stored, and not a group drawn around threads, because tabs, files, terminals and environments go by that project. A click on a row therefore never leads to another set of tabs than the row before it promised.

`client/src/projects/listed.ts` has what a row says and where it leads, for the sidebar, the phone and the keys. `standing.ts` chooses the most urgent sign and collects unread titles separately. `threads.result` is cleared when work begins. A successful turn with work outstanding is not completion. An agent given a task must use `finish`; an ordinary answer needs no such call. The threads inside are drawn by `ProjectThreads.tsx`: behind the button before the first tab, and under the title on a phone.

## What is passed down

Places are asked from wide to narrow: everywhere, the zone, each parent, the project, [the agent](access.md#agents) if the thread has one, the thread.

| What                              | How places combine                                         |
| --------------------------------- | ---------------------------------------------------------- |
| Instructions, repositories        | they add up                                                |
| Equipment                         | see [Equipment](equipment.md)                              |
| Limits and restrictions of models | those of all places count                                  |
| Everything else                   | the narrowest one that says something wins, value by value |
| The view, panels and Glance       | each is inherited as a whole                               |
| Memories                          | those of all parents are seen                              |
| Credentials                       | those of all parents and of the zone can be asked for      |

**Not passed down:** threads, files, tabs, terminals, sandboxes, folders, and what was added by hand. A thread that an agent starts elsewhere is different: it has what the agent's thread has ([one work](access.md#one-work)), but for environments. Two projects in one working tree would get in each other's way, and two in one sandbox would share its memory.

Every value comes with the place it is from, so the app can say it and lead there.

`settings_preset_places` uses the same attachments as policies: one zone, one project, or neither for Everywhere. An empty list applies nowhere. `layersOf` puts defaults just before the place's own settings. An attachment inside another counts only at the nearest place. Enforced presets come last across the whole path, even for values a thread can set. At each step, the higher priority wins, then the greater ID. The server reads presets and global settings in one query (`Catalog.defaults`).

Enforcement is on read. Named choices such as plugin switches are locked individually. Where instructions for agents or for the approver are enforced, only the enforced texts count, in priority order. Repositories, restrictions and limits still add up: a preset cannot lift another restriction. The app leaves hidden local overrides out of both sides of a settings change, so detaching a preset reveals them again.

A picker is one choice: a model with its effort and speed, a handoff method with its options, or when to settle completed work. `SettingsChange` replaces or resets the whole choice, even when only one field changed. Older places may have only part of a choice; `resolve` fills gaps from below, but never carries a paid speed to another model.

On the web, `place=preset:<id>` selects the preset on the same settings pages as a zone. It has no layers above it. `presets.configure` applies a sparse `SettingsChange` under a row lock. `presets.update` changes only the details and attachments, so an open form cannot overwrite a setting changed in the meantime.

`GlobalSettings` stores the defaults and two settings of the server itself, `files` and `updates`. `layersOf` leaves those two out. `PlaceSettings` and `SettingsChange` refuse them in writes to zones, projects and presets. Old rows are read with `Settings`, which drops them.

**A new setting** is a field of `Settings` and its rule in `resolve`. The compiler then asks for the rest, except for the field in `SettingsFields.tsx` and the place that uses it.

## Agents and presets

Both are settings under a name, and both are layers of the same cascade. A **preset** belongs to places: one place can have several, they have an order, and a thread is told nothing of them. An **agent** belongs to a thread: it has one at most, which the person chooses by name or another agent gives work to. It can't say more than what makes up an agent (`AgentSettings`), and its level is a limit and no default.

`agents` has no column for each setting: `settings` is JSON, as for places. So a server drops keys that it doesn't know when it writes an agent back. `AgentStore.configure` keeps those that were there.

Its page edits it as settings of a place are edited, one field at a time (`AgentPlace` in `settings/place.tsx`). But it has no one place above it, so there are no layers, and what it leaves alone has no value to show: that would be wrong in the next project. Only an agent of one project has the layers of that. Its own level goes past them, as that is a limit and takes nobody's place.

The model of an agent is chosen as it is: as the person picks the agent, or work is given to it, and is kept in the thread like any other choice. What the call names goes before it, and the model for subagents comes after it. Instructions, equipment, plugins and level are read each time. Its instructions come after those of all places, where they don't change the beginning of a request while the thread goes on.

A thread that is moved keeps its agent, also where it couldn't be chosen: it narrows there as it did before. A copied or exported thread has it as a fork does.

## Zones

A tree of projects is in one zone, because everything in it talks to each other: instructions go down, results come up. With parent and child in two zones, that would be a way around the border.

- **Something can be in several zones**: in all except some, or only in those named. `isIn` of `domain/src/Zones.ts` decides, and `hasZone` of `@loft/database/zones` in SQL.
- **In no zone** means that only Loft uses it, and no agent sees it.
- **What an agent makes** is in the zone of its thread. "All zones" is always a person's choice.
- **The zone shown in the sidebar** is only a filter for the eye. It protects nothing.
- **Something in another zone** gives the same error as something that doesn't exist.

## Moving

`projects.previewMove` lists everything that would come and go: instructions, policies, models, memories, credentials. The app adds the change in default thread visibility by comparing `inFamily` in the current and proposed project trees. Dragging to another parent also opens this preview. It is advisory: another move can intervene. Agent tools check the actual placement.

Moving to another zone is refused while the project has a sandbox or something attached that isn't in the new zone. Memories stay behind in the old zone, because that is where they were learned. [Credentials of the project](credentials.md#for-one-project) go along.

Projects can be up to 20 levels deep. Each may add instructions, and agents read them all with every message.

## A thread becomes a project

**Make a project** puts a thread into a new project inside the one it's in (`actions/makeProject.ts`). Its ID stays, and so does all that goes by it: history, link, place in a chat, subscriptions, messages that wait, what the person allowed for it. Because the new project is inside, all that is passed down holds as before, and so do policies and what the person allowed for the old project. What isn't passed down needs a decision for each kind:

| What                                                                                                                | Becomes of it                                            |
| ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| The thread and its subagents, their terminals, drafts and waits for a sandbox, automations that write to them       | goes along                                               |
| Files, folders, checkouts, what was added or removed by hand, answers about `.mcp.json`                             | copied, and each project changes its own                 |
| Crafts with their versions                                                                                          | copied, as their files are                               |
| Attachments                                                                                                         | shared: messages name them by ID (`attachments_also_in`) |
| Environments, browsers, ports opened to browsers                                                                    | both have them                                           |
| Memories, credentials, policies, usage, reports from chats, problems, portals, threads beside it and those it began | stays                                                    |

`WHAT_BECOMES` in `projects/splitRows.ts` has a line for each table with a `project_id`, and a test fails for a table without one. Plugins do their part through `ProjectSplits`, in the same transaction. So all of it moves, or nothing. A plugin that is turned off isn't told, and what it keeps stays.

- **Environments** go only to threads of the same project. So before the thread leaves, it gets those that it had from the thread that began it, and those that it began get what they had from it, each as a word of its own.
- **A sandbox still belongs to the old project**, and goes when that is deleted for good. The dialog says so.
- **Others who write in the thread** reached all of the old project through it, and reach only the new one from then on. The person reaches as much as before.
- **Agents at work pause as for a [restart](harnesses.md)**, subagents too. The server holds their leases, closes sessions and benches with tools bound to the old project, then copies the files. New messages wait. Unfinished turns and calls go on in the new project, or in the old one if the change fails. A call that must end here, a thread still at work on another server or a new subagent that wasn't paused prevents the change.
- **There's no way back**, as two sets of files would have to become one.

`previewMove` has no part in it: nothing that it compares can differ.

## Folders

A project works in folders of its environments, and one can be the main one, where commands begin. A folder decides what is _shown_ and where things _start_. It is no limit on what an agent reaches, so an agent may add one without asking.

- **A path means the same to all tools** of a thread. If a person changes the main folder while an agent works, it counts from the next message on.
- **`look` runs Git without a shell** and with fixed arguments. Nothing an agent writes becomes a command, and nothing the repository's own settings name is started.
- **A folder that no archive of its sandbox keeps** is added all the same. Whoever adds it is told once, by where links lead (`keptInstead`). The app compares only the paths, as nothing is asked for that.
- **Agents get a reminder**, once per checkout, when they work outside the folders.

## Settling

A project settles by hand, a while after its work is done, or after some days without anything new. If it's settled by hand, everything in it that rests is settled, too. Whatever works or waits stays in sight, with its parents.

Nothing is written down when a project settles by itself. `settlingOf` of `domain/src/settling.ts` works it out from what is stored, for the server (`threads/settledProjects.ts`) and the app (`threadList.ts` of the client). So it holds after a restart and with two servers, and a project settles at once when whatever held it is gone.

The same function says what comes before that: `Leaving` with the time, or `Held` with what a plugin says is in the way. What Loft itself knows is in the way, the app puts into words.

**Where a row stands** is not the same as how the project is. `places.ts` of the client keeps which rows are low or away, and `keepPlaces.ts` of the app brings them there two seconds after the last change, if the pointer isn't over the list and the person isn't in the project. What a person does themselves counts at once. It's kept in memory alone: when the app opens, all are where they belong. The time in a row is drawn by a component of its own, so the list isn't made anew for it each minute.

**The wait** is `settleDoneAfterHours`, beside `settleWhenDone`, which was there first. The settings show both as one choice. The wait is in whole minutes, stored as hours so that `1` and `24` still mean an hour and a day. With no wait, the times of the merge and of the last word don't count, so a clock that is wrong is in nobody's way.

**What plugins say.** `Outcomes` lets a plugin say of a project, or of one of its threads, "done, because …" or "not yet, because …". Any "not yet" wins, also over other plugins. `plugins/coding` says it for pull requests and checkouts, `plugins/automation` for what is to begin again, with `isPlanned`. While a plugin fails to answer, nothing counts as done. What Loft knows itself isn't asked of plugins: unread answers, questions, work, waits, failures.

**Stricter than days.** A question that the agent continues without, and a failure that somebody has seen, keep a project from settling by its work, but not by days. Otherwise a project with an old failure would stay in the list forever.

**What is planned keeps it from both.** It's paused in a settled project, so a daily report would just stop one day, and nobody would have said so.

**One that nothing was ever in** doesn't settle by days: somebody made it to put something there. `isUnused` says so of one without threads, without projects inside, and with `touched_at` as it was made. Nothing is stored for that, so a project whose only one inside was moved out again, with nobody having written there, counts as unused too.

**Threads settle by the same function.** `settlingOfThreads` asks `settlingOf` for each, with the settings of the project and what plugins say of the thread. That is worked out too, with nothing stored but what a person says: `threads.closed_at` is when they settled it, `is_kept_open` and `reopened_at` are for threads what `settled: false` and `reopened_at` are for projects. What differs:

- **The last open one stays**, until a person settles it: the one that would go last by its times, so that no two change places. Otherwise a project would lead nowhere, and there would be two waits after each other: that of the thread, and that of the project. So a project with one thread is as if there was none of this.
- **Once a person has settled each of several,** the work of the project is done, as of the last time (`doneByThreads`). In the app, **Settle** at the only thread of a project settles the project.
- **A question holds a thread**, also if its agent continues without an answer.
- **A thread that is kept open keeps its project.** Otherwise both would be gone again an hour after somebody has reopened one.
- **A settled one holds up nothing** in its project: its failure doesn't, and the project goes by the others.
- **Pull requests are known by thread, checkouts aren't.** Work that isn't pushed holds the project alone.
- **`plugins/chat`** holds each thread that somebody in a chat may write to again. Automations hold theirs by what they say in `Waits`.

`places.ts` keeps where the rows of threads stand, too. A tab is no part of it: closing one tells the server nothing, and a thread that settles by itself keeps the one it has.

**Left in peace.** `PutAway` (`threads/PutAwayLive.ts`) says which threads a person has settled, themselves or with their project, and don't work. Whoever would wake one or ask outside for it asks there first:

| What                                        | While it's put away                                                                               | Once it's back                                                                       |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `Waker`                                     | leaves what is only news in `thread_wakes`                                                        | tells it, together with whatever else is there                                       |
| Subscriptions to MCP servers                | no connection and no webhook                                                                      | go on from their cursor, with 20 events at most; without one, the agent gets a `Gap` |
| Subscriptions to Loft                       | keep the last event of each thread, and 20 at most, with a `Gap` for others                       | are told                                                                             |
| `plugins/coding`, for what a thread watches | isn't due. For a settled thread it is still seen while the app is open, as its project goes by it | is looked at right away, and compared with what the agent knew                       |
| `plugins/automation`                        | counts what would have run (`missed`)                                                             | tells one agent all of it, and writes one line into the list of runs                 |

- **Nothing goes in circles.** Listening and planning keep a project open, so one that settles by itself has nothing that would rest, and neither has such a thread. For the same reason, `PutAway` needs to look only at projects that a person settled. That is one query. Only if something inside one of them may have settled by itself, `settledNow` works out all of them, every 10 seconds at most.
- **What still wakes** is what the agent has begun itself, and words: messages, answers, the end of a call, results of a script, a sandbox it was refused. A result or an answer reopens the project (`comeBack`), unless the agent is at work: then it stays as the person said.
- **Looking wakes nobody.** The app shows a settled thread, or one of a settled project, without changing either. What is said on purpose does: `settled: false` of the thread, which brings the project back as well, or of the project, or a message. What was kept then begins a turn, or joins the one that the message begins.
- **A pull request that ended meanwhile** counts as ended when it was last looked at. So it's older than `reopened_at`, and doesn't settle the project again as soon as it's back.
- **Another server** may hear of it a minute later, as settling a thread is only told within a process.

**A person has the last word.** `projects.reopened_at` is when they last reopened a project or wrote in it. What was done before then is spent, so the same pull request never settles a project twice. An agent's work after a merge only begins the wait again.

**Keep open** is `settled: false`, which ends as soon as the person writes there.

**Do not settle** is `projects.settles_only_by_hand`. It is no setting, because those are passed down, and it isn't `settled: false`, because that is only for this time. It wins over the settings. Those can still say "never" for a project with all inside it: the entry in the menu shows only what was said for the one project, so it has no check then.

**Pull requests of a project** are the links of its threads (`plugin_coding.links`). One that a thread only watches isn't `is_own`, because it may be the work of a project it has started. `ended_at` is when Loft saw it end. A pull request that was over when it was linked has none, and says nothing. Hosts aren't asked more often for this: if nobody has the app open and no thread watches, the end is seen later, and so the wait begins later.

**Checkouts in sandboxes.** A sandbox is archived and deleted in the end, and nobody wakes one to look into it. Loft asks Git before sleep or archive, and sooner if unchecked sandboxes alone hold up finished work (`uncheckedSandbox`). It keeps the answer with the machine (`machines.checkouts`): whether something isn't committed, and the last commits that no remote has. Activity clears the answer. If somebody works there during a check, the result is discarded. While there's none, nobody knows, and that is "not yet". After a squash with a deleted branch, those commits are on no remote anymore, so `plugins/coding` compares them with the last commit of merged pull requests. Loft only knows checkouts where agents have worked, or that are folders of the project.

Not all of them hold a project:

- **Where it has folders in a sandbox**, only checkouts in those count, and not where its agents have only been (`isFolder` of `CheckoutStore.at`). Without any, nobody has said where it works, and all count.
- **A repository without a remote, or in a temporary folder,** has nothing to lose. Loft knows that only once it has asked Git.
- **A sandbox with several projects** holds none of them while another one is open (`usedBy` and `countingOf`). Whether that one is settled is worked out without what they share, or each would wait for the other. Once all others are settled, it counts again, and may bring a project back into the list.

Only what a person does moves a project up in the list, such as a message or a fork. If agents did, rows would move under the pointer.

## Deleting

A deleted project is hidden at once, and stops: agents, commands, automations, portals. For 30 days it can be restored. `ProjectStore` leaves deleted ones out of everything, and queries that begin with threads ask `thatAreThere.ts`.

Whatever a plugin keeps for a project goes with it through a foreign key, even while the plugin is off.
