# Connections to other services

The plugins that reach Slack, Telegram, code hosts, browsers and the like: what each keeps apart, and why. How a plugin does this is in [Talk to the outside](../plugins/outside.md).

## Kubernetes

`plugins/kubernetes` speaks to the API of a cluster itself: no `kubectl`, and no proxy for one.

- **Values of Secrets** are taken out in one place, `takeObject`, before anything else has the answer. They are `Redacted` from there on, and a difference only says which of them changed. What a cluster says of a request about a Secret isn't told to anybody, as it may repeat what it was sent.
- **What is done is what was shown.** A tool plans before the person is asked, and again after the answer: if that is another plan, Loft refuses the call. `run` takes the plan from `plans.ts` and looks nothing up anew. An apply names the UID and the `resourceVersion` that it was planned for, or a version that no object has where there was none. A delete names the UID. If only its controllers wrote into it meanwhile, a new dry run has to come to the very same difference before it is tried again.
- **A change is never sent twice.** If its answer is lost, the agent hears that nobody knows, and looks.
- **Through an SSH host** is TCP alone. TLS goes from Loft to the cluster, with the cluster's own CA.
- **Waiting** is rows in the database. A cluster singleton has one watch for all that wait for the same, and none while nobody waits. A notice is stored in the same transaction in which its watch is ended, so two servers can't tell it twice. Before it is told, Loft asks once more how things are: the connection may be gone without a word.

## Chats

`plugins/chat` knows rules, threads and replies, and no service. `plugins/slack` and `plugins/telegram` know their service, and nothing of threads.

**Who somebody is** is the ID the service gives, never a name. Only an account linked with a code counts as the person. Everybody else gets a [ceiling](access.md#others-the-ceiling).

**The agent says what goes where.** What it writes stays in Loft, except for what it puts into `<reply to="launches">`. The server decides at the first word whether that place is allowed:

- A place a message of this turn came from is always allowed.
- Another place of the thread only if the turn is the person's alone, or if a rule lets the agent write there first.
- The person's own chat with the bot always hears its thread, as nobody else reads there. Another thread that has a place below a message there answers it, and writes there by itself only by the same rules as in the chat.
- Any other thread may write to that chat in a turn that is for something the person asked for, once `chat-rules__write_to_person` has opened it. Otherwise it needs the rule **Can write first**.
- So nobody gets something out of a place they can't read.

The thread sets a reply apart in a box. Where there is room for a few words only, such as on a card, in the outline or in what the search finds, a person reads what `wordsSaid` makes of the answer: the words without the tags. It has to have the text before that is cut. Agents get it as it was written.

**The person's own chat has one thread**, which knows nothing of what others send there. So as the person writes, that thread gets an item, `OTHERS`, with what is new. It wakes nobody. If the message is about one of those, `chat__hand_on` gives it to that thread as the person's own word, without asking them. A reply to what a thread or a notification has sent goes there by itself (`openings`).

For a new task, `chat__hand_on` takes the number of one direct message as `message`, a `title` and optionally a `project`. Only that message and replies below it go to the new thread. The rest of the chat stays where it is. Starting a new thread even in the current project goes through the usual permission check, unlike answering a thread that wrote there.

**Whom a reply calls** is decided in `calling.ts`, each time that something is sent:

- `<mention id="502"/>` calls whoever has written in the place that the reply goes to, by the ID that the service gives. `marks` knows that, as it has the writer of each message that an agent was told of there. Whose turn it is makes no difference.
- A link to a contact calls them if the person has given it in the thread, and only in a turn that is the person's alone. It works where the service is a source of `People`, which Telegram is not: a bot can't look for people there.
- Anybody else becomes their name in plain words, and the reply is sent all the same. There is no way to call all at once.

A connection says how its service writes a mention. A reply with one doesn't grow in the chat: services tell nobody of a mention that comes with an edit. So it is sent once it is whole, and what was there of it by then is taken back.

**Messages don't reach the agent in the order in which they were written.** What the person writes in a chat waits for the end of a turn that somebody else has a hand in: there it would only be answered with what they may. More from those others goes into that turn, so it comes first. To keep the order, their "I mean the left one" would have to wait for a turn of the person. So a tie notes each message that the agent hasn't had (`unread`), and nothing compares the last ones.

**A place that is one conversation stays in one thread**, also after somebody has settled that: a message opens it again (`wholeTieAt`). Only a deleted thread is none. Where each mention has a thread of its own, a settled one is over, and the rules decide again. The rules of a person don't count for where a message goes if the place has one thread, as that would split a conversation by who writes in it.

**"Stopped." is only said if somebody has stopped the agent** (`debts.ts`). Loft knows that of each message (`Work.unread`). If one is lost in another way, the chat is told nothing, and the log has a line.

`telling.ts` works out what there is to send, `targets.ts` where it may go, and `outbox.ts` sends it, once, also after a restart. If something couldn't be sent, the agent is told and gets one more step.

**An approval in a chat** must fit into one message completely, or it can only be declined there. Nobody should allow what they can't see. Words from outside appear as code, so they can't pass for Loft's own.

**A voice message is written down before a thread has it** (`wordsIn` in `bringing.ts`), as the text decides on the title and on whether a mention is without words. It is asked for only after the rules have let the message through, and with the settings of the thread it goes to, or else of the project or zone where one begins. A connection says with `spokenIn` which files are spoken. What was written down is kept in memory, as a message may be looked at again before a thread has it. Meanwhile, later messages of the same bot wait, so that they stay in order.

**Files go out with a tool,** `chat__send_files` (`sending.ts`), and not in a reply. A reply is sent while it is written: its first words are there before a file behind them is known to be readable or small enough. A file may also have to wait, for a machine that wakes or a yes. A call can wait, fails before anything is there, and is never made twice after a restart. Words go along as its `text`: with one picture that is one message, while Telegram takes pictures and other files in a message each.

For the rest it is like a reply. Where it may go is decided the same way, and nobody is asked: an agent can say what is in any file that it may read, so a question at the file would keep nothing back. `isAnswer` of an intent says so. It leaves out what levels and policies say of all tools, and keeps what they say of `chat/send_files` or the set `chat`. What holds an agent back is reading: `ProjectFiles.take` asks for each file as the tool `read` does, under the levels of all who have a hand in the turn.

**A channel read in batches** is quoted text on the level Read only. The only thing beyond reading is asking whether to hand a message on.

**Each Telegram bot and each Slack socket has its own listener.** Every server registers it with Effect Cluster as a singleton named by plugin and row ID (`makeListener`). There is no RPC: the shard owner starts the listener and stops it when the shard moves. Turning a connection off, changing its settings or unloading the plugin closes the registration. Slack webhooks still work on every server.

The listener still takes the database lease, just as it does without a cluster. A new owner waits for release or expiry, and the lease tells other servers whether the connection is up. A stalled owner can resume late, so accepting an event twice must still be safe.

**Slack**

- **Socket Mode or webhook** are both supported, and everything after that is the same. An event is accepted only once it's stored, so Slack sends it again otherwise.
- **The app doesn't say that it's an agent** (`agent_view`), because Slack lets nobody take that back.
- **Finding people** reads the whole list of the workspace, as Slack has no search for bots. It is kept in memory for an hour and never stored.
- **"Slack as you"** is separate from the bot. Direct chats are held back at one place, `seenIn`. What Loft sends in the person's name is written down first, so the bot doesn't take it for the person's own order.

**Telegram**

- **Loft asks again and again** (long polling), so it needs no address. Telegram forgets something only once Loft asks for what comes next.
- **A bot can't read what was said before**, so the plugin keeps messages, for 90 days at first. That also gives chains of replies, which Telegram doesn't know. From a group it keeps nothing until the person has said whom the bot listens to.
- **A group gets another ID when it becomes a supergroup**, and counts its messages anew. `ChatChanges.moved` renames all that chats know of it, and messages from before get numbers below zero, so that none is taken for a new one. Telegram says it only once, and versions before this didn't listen. So at the start and once an hour, Loft asks for the number of members of each basic group: Telegram refuses that for one that has moved, and names the new ID. `getChat` doesn't say it. If the new ID already has a thread, the older one takes over the group, and the newer one stays below the last message that it had.
- **Anonymous administrators and channels** write in the name of a group or channel, and its ID stands for all of them. It is marked `isShared`, so no leave is ever tied to it.
- **Anybody can add a bot to a group.** So everybody but the person counts as a stranger, and the bot is silent at first.
- **Files go as people send them** (`filing.ts`): a photo, a document, or an album of one kind. The library would put them into a rich message, which older apps don't show. It still does so for what an album can't have, such as a long text.
- **The library escapes signs in bare addresses**, where a backslash is part of the address. So each goes as a link that says where it ends (`addresses.ts`), in ordinary messages and in rich ones.
- **A name in a text calls nobody**, as a sign that nobody sees stands in it. In an address that would lead elsewhere. There a link over the whole address keeps Telegram from looking for names, unless Telegram would refuse the link, as to `localhost`.

Both use `effect/chat`, which is unstable, so its version is fixed.

## Code hosts

`plugins/coding` has everything about code. `github`, `gitlab` and `atlassian` are adapters that know their host's API. An adapter has a method only for what its host really has.

- **Lines that have not changed** come from one file: the new one, whole. What it was before follows from its patch (`wholeFile.ts`), so nobody has to ask the host for the merge base. That also shows whether file and patch belong together. If not, no line is shown. GitHub is asked for the blob that its list of files names, and GitLab for the file at the commit. In a checkout, Git prints the same patch with all lines.
- **The log of a job** is read line by line, and only what is shown is kept: `contract/jobLog.ts` chooses that for all hosts. An adapter only says which lines are errors, `##[error]` on GitHub and `ERROR: Job failed` on GitLab, and which come from cleaning up. The end alone would often be the output of a service.
- **No webhook needed.** Loft checks what threads wait for every 45 seconds, less often when nothing happens. On GitHub.com it also opens one [event stream](https://docs.github.com/en/integrations/how-tos/using-github-event-streams) per watched pull request and account. A change or a new connection brings the next look forward. Polling continues: GitHub doesn't replay missed events or stream conversation comments and commit statuses. A refusal of the preview leaves the account on polling alone for an hour. GitHub is mostly only asked whether something is new, which doesn't count against its limit.
- **GitLab tells of changes by a socket** that its own pages use (`/-/cable`, `plugins/gitlab/src/server/cable.ts`). There is one for each account, on one server of a cluster, with two subscriptions for each pull request that is waited for: its conversation, where commits, comments and reviews appear, and its merge status, which also changes as a pipeline begins or ends. While a pipeline runs there is one more for each of its stages, as a job that fails changes nothing else. None of it is documented by GitLab, so Loft asks the server and not its version. An event says only "look now", and all within two seconds make one look. Nothing is trusted to be complete:
  - `links.heard_until` says until when a server hears of everything about a pull request. All servers then look only every five minutes, and else as without the socket. It is renewed each minute, so it ends by itself where a server dies.
  - A look is always due 50 seconds after the last one, as often as polling would. Sooner ones are paid for by looks that were not needed, up to 20 requests, and reading again what was just read costs more of them. So while the socket is well, news takes no longer than about 50 seconds and mostly a few, and no more requests than polling.
  - The jobs of a pipeline that is over are read once (`makeJobsOnce`).
  - A refusal comes as `disconnect` with `reconnect: false`, after the socket was opened. GitLab also refuses a socket without its own `Origin`.
  - A server, proxy or token that refuses is left alone for an hour. GitLab doesn't say when a token is over, so a new token opens a new socket.
- **Half of what GitLab lets an account ask is left** to agents and people (`reserve` of the adapter). Once its answers say that less is left, looks wait until there is more, for five minutes at most.
- **What a person has to do with, on all accounts,** is read by the server for all windows together (`MineLive.ts`), and kept in memory. A window that shows the list asks for a look each minute, which is one reading however many do. While the app is only open, there is one every 15 minutes, for the count in the sidebar, and none while nobody has it open. A reading is three requests on GitHub, two of them searches, and four on GitLab: for the count that is 12 an hour for each GitHub account and 16 for each on GitLab, and while somebody looks 180 and 240. A count older than half an hour, or after a reading that failed, isn't shown. Issues are read in the same way, with two requests on each host, and have no count: 120 an hour while somebody looks, and none otherwise.
- **GitLab counts that, too**, even where it answers that nothing is new. So one query asks for all merge requests of an account that threads wait for (`marks.ts`), and only those that changed are read. It needs GitLab 16.6. An older server is asked for each by itself, and for all at once again after an hour.
- **What is merged is the commit that was seen.** If there's a newer one, the host refuses.
- **What a person changes on the page** says how it was as they saw it (`AsSeen`): the last commit, or the text that theirs takes the place of. The adapter compares that with what it reads for the change anyway, and refuses with `Changed`. Hosts have no such condition themselves, so somebody who writes in the same moment can still be missed.
- **Updating a branch goes on after the host has answered.** The adapters look up to five times, a second apart, until it is done. So the page finds the new commit, and what kept GitLab from a rebase.
- **A branch is deleted only at the commit of its pull request**, and restored at that one. The hosts have no such condition, so the adapters look first.
- **How one may be merged** is asked for apart from the pull request, and kept for five minutes for each repository and branch (`ways.ts` of GitHub and GitLab). GitHub's REST API has it in no pull request, and in the repository only for who may write, so GraphQL says it, for one point of 5,000 an hour. Rulesets and a merge queue narrow it. What a host doesn't say is never taken for allowed without a word: then `areMethodsGuessed` is set, and what it does say still counts.
- **What few need is asked for only then.** Whether the host would merge it later: while something is in the way of a merge. GitHub refuses that where nothing that is required is missing, also while other checks run, and says so beforehand (`viewerCanEnableAutoMerge`). The branch: once a pull request is over. Files that were seen: on the code, for each commit, by GraphQL, which GitHub counts apart. Who has which reaction: as somebody points at one. Workflows that wait: only for a fork.
- **Checks that run again** are listed late: for some seconds, GitHub has neither the ones that failed nor the new ones, and all that are left have passed. So for half a minute after Loft had them run again, "passed" counts as "running".
- **Threads hear of what a person does** as of any other change, once. Who merged, closed or reopened something in Loft is kept in `seen` of its links. What the agent of a thread does itself is noted as seen for that thread.
- **What an account may do** is known from the repository (`access`), which Loft keeps anyway, and from who opened something. So a page asks nothing more for it. If it's wrong, the host refuses.
- **An account rests** when its host says that it was asked too much. The accounts are read before each request anyway, so the rest is a column there, and all servers keep to it. What GitHub counts apart, GraphQL and searches, is in `spent` beside it.
- **A host may have several accounts.** Loft finds out which can see a repository, prefers one that may write, and remembers it.
- **Pictures in texts** of private repositories need a sign-in at the host, which the browser doesn't have there. So Loft's server gets them with the account (`server/pictures.ts`). An adapter says in `pictures` which addresses are of its host, and nothing else is asked for. The token goes to the host alone, not to the storage that it leads to. Only pictures and videos come back, up to 100 MB.
- **Pictures of agents** come with the tool that writes the text (`tools/picturing.ts`): `files` names them, and their addresses take the place of their paths in it. A tool of its own would leave files behind that no text shows, and ask the person twice. Everything that can be wrong is found before the first one goes out: type by content, size, whether a text shows it.
  - **GitHub** has them only at the address that `gh --attach` uses. Its documentation describes that option, but not the address, so it may change without notice. The owner chose it over a ref in the repository, files of a release, or an address of Loft. It takes the account's token, and refuses who may not write.
  - **Jira** needs the issue before its attachments. So a new issue gets its text a second time, with the pictures. In Cloud they are `external` media with the address of the attachment, as the API doesn't tell the ID that a `file` needs.
  - **An approval in a chat** can't show them, so it can only be allowed in Loft.
- **A review** is for the commit the agent has read, and all its lines are checked before anything is sent.
- **Cloning** happens in the environment, into a folder with another name until it's complete. The account's token is in the variables of that one command, never in `.git/config`.
- **Git runs without a shell** and without external diff programs or `textconv`, so looking at changes starts nothing.
- **Names of people in Jira aren't stored**, only their IDs, as Atlassian's guide on privacy advises. We looked at this in December 2026, and it is no legal advice.
- **A Confluence page** is changed block by block. Only blocks whose text differs are written, so macros elsewhere survive.

## Browsers

Browsers are sessions of [Aperture](https://github.com/tarik02/aperture). `@aperture-browser/*` must have the server's version, or one close to it.

- **Ports of environments** reach a browser through a tunnel whose other end is Loft. So a dev server needs no public address.
- **Whoever has a site's name gets its cookies.** So an agent asks before a port takes the place of a real address, except for `localhost` and `.test`.
- **Going out another way**, through an environment or an SSH host, uses the same tunnel. If that way is down, nothing goes out directly.
- **A browser call points to its own tab.** Loft reserves a tab before running code without a tab number, even at the default size. That way the person can follow a long call without guessing which of several pages it opened. A preview uses `shoot` without waking the browser.
- **Session tools** that Loft does not wrap come from `/mcp` of awake browsers. They wait for a search or a script. Loft checks a call as a plugin tool, then resolves the browser again. Recordings come from `/files/recordings/`, not through a ticket of the page.
- **A tunnel keeps the session awake.** So it's only there while somebody watches, or for ten minutes after an agent used it.
- **Filling in a login** runs in a world of its own in the page, which the page's scripts can't reach. An agent's code can read what stands in a field, but no answer or history of Loft has it.

## Portals

A host below the portal domain goes to the plugin before Loft looks for a route. So no page behind a portal can be one of the app, or reach the API.

- **The dev server sees `Host: localhost:5173`**, as Vite refuses other names. `Origin` stays, because frameworks compare it, except for WebSockets.
- **A Loft behind a portal** goes by `X-Forwarded-Host`, if that is its `LOFT_ORIGIN` and `Host` is this computer (`isPassedOn` in `SiteLive.ts`). A page of another site can't send both: it can't add the header to a request for another site, and if its own name leads here, that name is the `Host`.
- **The secret of a link** becomes a cookie for that host alone, and leaves the address. The dev server never gets it.
- **A visitor wakes nothing.**

## Crafts

A page an agent made is one text: everything it names from its folder is written into it. Modules that import each other don't work, nor does what a script fetches. Versions are kept by the plugin, since files have none in Loft. It's shown in `PageApart`, which has no origin and loads nothing. The frame begins as an empty page of the server, because a page in `srcdoc` would inherit the app's policy, and its scripts wouldn't run.

## Automations

A run, its message and the next time are written in one transaction, under a key. So neither a restart nor a second server runs it twice. While one is paused ([left in peace](projects.md#settling)), its next time goes on and `missed` counts. In a search, something is gone only after two looks in a row haven't found it, because the index of a host sometimes leaves things out.

## Memory

- **The list in an agent's instructions stays the same** for as long as possible, or the model would read everything after it again at full price. It's made again when the thread comes to another repository or environment, or after an hour of quiet.
- **Whoever changes a memory names the version they read.** If it changed since, nothing is written.
- **Dream** gives each place to one agent, and tells it to change only that. If two do write the same one, the second is refused.

## Problems

Agents report what hinders them in Loft with one tool, `report_problem` (`plugins/problems`). Others, in `managing.ts`, list, read, update, comment on, answer and merge problems, for a person who asks for that.

- **The tool is always listed.** It costs about 350 tokens, which the provider mostly reads from its cache. If agents only saw its name, they would have to look it up first, and hardly any would do that in the middle of other work.
- **No model is asked what is the same.** The same quoted error of the same tool, or a part of it, without its numbers, IDs, paths, addresses and names of environments, is the same problem. If it is about an environment, the tool may be another one. What only has words in common is shown to the agent, which says so with a second, short call. Its report is kept in any case.
- **What agents wrote is a stranger's word** for the next agent, as it may quote one. It stands in quotation marks that it can't close, and goes into a new project as data. Only the person's answer counts as theirs, and it says that it gives no leave.
- **The row in a thread** finds its problem by the report that the answer to the call names (`reportIn`). So it is right also for threads from before, and after a merge.
- **A mention** is read like `problems__read`, for the zone of the thread alone. Another zone's problem and one that is gone get the same answer.
- **Comments and links** follow the last report in a merge. Comments retain their source even after edits. Neither a comment nor a severity override changes who is blocked: only reports do.
- **An answer wakes** the threads that are blocked and still open. For a subagent, that is the thread it works for.
- **An answer says whose it is** (`by_agent`). What an agent answers is never told to another one as the person's word.
- **The notification is known by the report** that is behind it, and not by the problem. So nobody is notified again if two problems are merged.

## Contacts

People come in by themselves: they wrote, were named, were given something, or were seen. A contact is known in a zone only by the handles met there. Two are joined by themselves only if both services have _confirmed_ the same address. The address isn't stored, only a keyed hash of it.

## Notifications

The database notes each change of a thread's state in `notices`, with triggers, in the same transaction. So a server that dies loses none. `telling.ts` decides what is true _now_, and looks again before each try.

- **A mute covers a thread and its subagents**, not other threads of the same project. `threads.is_quiet` holds until the person unmutes the thread. A temporary mute in `ThreadSettings` shares its end with any raised wake limits. Adding one doesn't extend the other, and resetting either leaves the other alone.
- **What a plugin wants the person for** (`Wants`) is told as a question of the agent is, until somebody writes in the thread. If the agent has a question as well, that is told.
- **A thread counts as seen** if its tab is in front in a visible window, and somebody did something in that window within two minutes. An open page alone isn't somebody.
- **Channels** are set up once in `notification_channels`, including which kinds they tell. `notificationChannels` selects from those as a whole at each place, including in presets. The default is `"all"`; `[]` selects none. The queue filters by that choice, and a channel checks it again before each try, including for the count of several threads. Devices don't use it. `Notifications.tell` uses Everywhere; a manual test goes straight to its channel.
- **Web Push** is encrypted for the browser. The push service learns the address of this Loft, which the standard wants for contact, and that two messages belong to the same thread, by a keyed hash.
- **What is of no thread** (`Notifications.tell`), such as a server whose disk is full, is sent once, and not tried again. Who can't be reached then finds it in the app.
- **There are no silent messages.** Safari stops notifying for a page that shows nothing. So a notification is taken away on other devices only when their page is open, or with the next one.
