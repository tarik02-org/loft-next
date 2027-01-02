# Code

Loft shows changes, pull requests and issues beside the thread that works on them. Agents can handle them from the first commit to the merge.

In an issue or pull request, choose **… → New thread** to start with it in the message. **Send to thread…** lets you find an open thread in a zone that has the account. Loft adds the mention after what you've written and waits for you to send it.

## Connect an account

Add GitHub, GitLab or Atlassian in **Connections → Coding**, on their page or with a token. Servers you host yourself work, too. You can add several accounts, and Loft picks one that can see the repository.

Open a GitHub.com account to see **PR updates**. Loft polls watched pull requests even when GitHub Event Streams are connected. If GitHub hasn't enabled the preview for your account, **Retry now** lets you try again as soon as you get access. A GitLab account says there whether your server sends live events. Loft then asks it less often, and threads hear of changes sooner.

The account belongs to [zones](projects.md#zones), so your work account isn't used for private projects. Agents work with it, but don't see its token.

## Get a repository

Wherever you choose a folder in an environment, **Clone…** gets a repository there. Search in those of your accounts, or paste an address.

Agents clone, pull and push with your account, too. They don't need a token for that, and you don't have to read a command: a request says "push 2 commits to main of acme/app", with the titles of the commits.

- **Hooks** such as `pre-push` don't run then. The agent is told, and can run them itself.
- **Files in Git LFS** can't be pushed this way, and after a pull they may only be pointers.
- **Submodules** aren't cloned, pulled or pushed along.
- **Another history** isn't pushed: a branch has to begin where the repository does. So an old checkout doesn't bring all of its commits to a new repository of the same name. The agent is told to bring only its changes.

## Changes

The tab **Changes** shows what is different in the project's repositories: uncommitted, or on the whole branch. With several repositories, the button under the message field lists them, those with changes first.

To comment on a line, use the **+** at its number. Drag over several numbers to take them together. To comment on a file as a whole, press the speech bubble beside its name: that works for renamed and deleted files, too. In a picture, press the place that you mean: a numbered pin stays there, and leads to what was said. Your comments go to the agent with your next message.

**To see more of a file** than has changed, press the bar between two changes: `⌄` for the next 20 lines from above, `⌃` for the last 20 from below, **All** for the rest. You can comment on these lines, too. The button beside the name of a file opens all of it. Pull requests and commits have both as well. There the file is only to be read, as it is with those changes, and a deleted one as it was before.

**Pictures** show before and after, with their sizes. **Swipe**, **Overlay** and **Difference** at the picture put one over the other. The arrows beside the size show it large. An SVG shows its text, and the picture button beside its name draws it. A picture over 20 MB is not loaded. **Videos and sounds** play there, and any other file that isn't text says its size and can be downloaded.

**Files in Git LFS** show what they are, not the pointer that Git has. In a folder, that works for what Git LFS has already fetched there.

**Generated files are folded**, as you seldom read them: lockfiles, and what `.gitattributes` marks as `linguist-generated`, `linguist-vendored` or `-diff`. Press a file to open it. In a pull request, only the `.gitattributes` at the top of the repository counts, as it was before the change, so a pull request can't fold its own files. GitLab's own mark for generated files counts, too. Agents that read a pull request get only the names of these files, and ask for those they want to read.

**What isn't shown is said** after the last file: how many generated files are folded, and how many tests are hidden if you have **Hide tests** on. Press **Expand** or **Show** there to see them. If less than a tenth of the changed lines is shown, a line above the files says so.

## Pull requests

When an agent works on a branch, its pull request appears in the thread's [Glance](workspace.md#glance). Its tab says what blocks the merge: failed checks, conflicts, open comments. **Fix** puts one of these into your message to the agent.

Pictures and videos of private repositories show there, too: Loft gets them with your account. Press one to [see it large](threads.md#write-a-message). Agents can look at them as well.

What you'd open the host for, you can do right there:

- **Ready for review** is the main button of a draft. The arrow beside it also merges it, with one confirmation. **Convert to draft** is in the menu.
- **Close**, reopen, and edit the title and description, from the menu or the list of commands. If somebody else has changed the text meanwhile, you see both and choose.
- **Reviewers, assignees, labels** and the branch it goes into change where they are shown.
- **Failed checks** run again, one by one or all at once. Workflows of a fork that wait for you can be let run.
- **Log** shows a check’s output. Press a step to fold it, **Time** to show or hide local times, or **Expand log** for a larger view.
- **Update the branch** from the one it goes into, by a merge or a rebase, in the menu. A rebase replaces the commits that are there.
- **Merge when ready**, in the menu while something is in the way, has the host merge it as soon as nothing is. Where the host wouldn't, the menu says why, with a link to the setting if you may change it.
- **Merge** offers the ways that the repository and the rules of the branch allow. If the host doesn't tell Loft all of that, the host may refuse one, and Loft says so beforehand.
- **Delete branch** after the merge, and **Restore branch** brings it back. **Open a pull request to revert it** is in the menu.
- **Your own comments** are edited and deleted from their menu, and any comment gets your reaction there.
- **Paste a picture** into a description or a comment, and it goes to the host. Paste a link over words, and they lead there.

What can be taken back has **Undo** in the note. Loft merges, closes and reviews only the commit you've seen. If there is a newer one, you're told. You see only what the host has and your account may do.

In **Code**, open **All changes** to see one push, or **Compare two pushes** to see what changed between them. **Since I last looked** starts at the last version you opened. Go back to **All changes** to review lines or mark files as seen.

### Review

Write a comment at a line of the code, on a place in a picture, or on a file with the speech bubble beside its name, and choose:

- **Comment** sends it at once.
- **Add to review** keeps it until you send the review, also if you close Loft. Nobody else sees it before.
- **To the agent** puts it into your message. If you are writing one beside the changes, it goes there by itself, and the other two take it out again.

**Review** then sends all of them together, with what you think of the whole: a comment, an approval, or a request for changes. After new commits, a comment stays at its lines. If these are gone, or the picture is another one, it goes into the text of the review. GitHub takes comments only near changes: at other lines, what you write is for the agent. GitLab before 16.4 has no comments on files: there, yours becomes a comment on the merge request that names the file. GitHub has no comments on places in pictures: there, yours is on the file, and its first line says where, such as `At 120, 340 of 900 × 600 px`. Loft makes a pin of that line, as long as nobody changes it. GitLab has them only in the new picture, so it gets the same line for the old one.

Mark a file as **Seen** and it is folded. That is GitHub's own mark, so you find it there too. If the file changes later, it is open again and says **Changed since**. If there are new commits while you read, press **Show new commits** beside the version picker to see them.

GitHub doesn't let you approve your own pull request, and GitLab has no request for changes from outside, and updates a branch only by a rebase. Reactions and files marked as seen are for GitHub.

**Wake the thread on updates**, in the menu of the pull request in Glance, lets the agent continue by itself: when checks fail or pass, on comments and reviews, and on conflicts. Agents can also choose which updates wake them. For example, ask an agent to wait until the pull request is merged or closed. It sees the other updates the next time it runs. While the thread or its project is settled, Loft doesn't ask. Once it's back, the agent hears how things are now.

**Pull requests** in the sidebar, and in the bar on your phone, has all open ones you're involved in, on all accounts. **Needs you** shows requests for your review, pull requests with passing checks that can merge, and your own with failed checks or conflicts. **In progress** has drafts, running checks and work in a running thread. The rest are under **Others**. A stack stays together in the first group that matches one of its visible pull requests.

Press a heading to fold the group. Its count follows your search and filters. If you show only one [zone](projects.md#zones), you see those of its accounts. A thread that works on one is beside it.

The number in the sidebar is how many wait for your review or are yours to merge: not drafts, with checks passed and no obstacle to merging. While you look at the list, Loft asks your code hosts once a minute, and otherwise every 15 minutes, once for all your windows. If a host doesn't answer, you still see what it said last, and no number.

**Search** at the top finds by words at once: in titles, numbers, repositories, branches, authors and labels. `/` goes to it, and the arrows go through the rows. **Filter** has all else that is known of them, such as checks, reviews, conflicts, author and label. What you choose is kept. A host may not say all of it in a list: GitHub lists review decisions only for your own. Loft then says how many it left out.

**Enter** goes on with the same words and filters on the hosts themselves, also for what is closed or merged and what doesn't concern you. You see the 50 that were updated last for each account. Loft asks only when you press it, because GitHub takes 30 searches a minute. What a host can't search by, Loft says beside its results:

|             | GitHub | GitLab | Jira                 |
| ----------- | ------ | ------ | -------------------- |
| Checks      | yes    | no     | has no pull requests |
| Review      | one    | no     | has no pull requests |
| Merge state | no     | no     | has no pull requests |
| People      | yes    | yes    | only yourself        |

### Stacks

Pull requests on GitHub that build on each other are shown as a stack, in their order. When an agent opens one on top of another, Loft adds it to the stack. Merging one merges those below it, and Loft names them first.

## Issues

Issues of GitHub, GitLab and Jira open in tabs like pull requests. You can edit them, change labels and assignees, and close or reopen them. In Jira you do the last with the status. For Jira, sign in to Atlassian. A thread finds the issue by its key in the name of the branch, such as `ABC-12`.

**Issues** in the sidebar, and in the bar on your phone, has all open ones on all accounts: those assigned to you and those you created. Issues assigned to you or marked for triage come first. **In progress** shows those with a running thread, an open pull request or a tracker status that means work has started. The rest are in **Backlog**. As with pull requests, you can search them, filter them by status, label, priority or assignee, and go on with **Enter** on the hosts. You see only those of the zone that is shown. **New thread** starts one with the issue in the message, in a zone that has the account.

GitHub sometimes doesn't finish a search, and no host lists more than 50 of a kind. The list then says which account may have more. Loft asks for issues only while you look at the list, once a minute.

To have an agent work on one, [mention it with `#`](#mention-by-number) or paste its link. To start a thread for each new issue that matches a search, use an [automation](automations.md).

## Mention by number

Type `#` wherever you write a message, and Loft offers pull requests and issues: first those linked to the thread, then the open ones of the project's repositories, last changed first. Go on with a number, which also finds closed and merged ones, or with words from the title. For another repository, write it in front: `acme/app#12`. The agent can read what you choose, and a press opens it in a tab.

Merge requests of GitLab are behind `#` too, though GitLab writes them `!12`. Issues of Jira are found by words of their title.

What Loft knows already comes at once, and what it asks the hosts for comes below. You can send before that: what you typed then stays as it is. `Escape` closes the list.

## Thread links and watches

Ask the agent which pull requests and issues are linked to its thread. It can tell you which ones it watches, what wakes it (for example, only a merge or closure), and what it plans to do then. A link alone doesn't wake the agent. A watch usually means the agent needs the news to finish its work. Ask it to keep a passive watch instead if you only want it woken later, for example after a merge.

**Stop watching** keeps the link. **Unlink** also removes it from this thread, not from other threads or the host. Loft won't add it back just because you work on the branch again. To link it again, ask the agent in that thread to watch it.

## Pictures from agents

An agent can put screenshots into what it writes: a description, a comment or a review, for example light and dark side by side in a table. It takes them from the workspace or an environment. If Loft asks you first, you see the pictures and where they go. In a public repository, everybody can see them.

- **GitHub** keeps them as attachments, as if you had dropped them into the text. Your account needs write access to the repository. GitHub Enterprise Server doesn't take any.
- **GitLab** keeps them as uploads of the project, **Jira** as attachments of the issue.
- PNG, JPEG, GIF and WebP work, up to 20 MB each. GitHub takes 10 MB, and a server of your own may take less.

Loft can't take a picture back. Changing the text later doesn't delete the file at the host.

## What agents can do

|                                       |                                                                                                                                                                                                         |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Without asking**, on level Standard | read and search, clone, pull, push to a branch, open and change pull requests and issues, comment, review, run failed checks again, get what a run has left, cancel a run that the conversation started |
| **After asking you**                  | push to the main or a protected branch, replace commits, delete a branch, merge, create a public repository, publish a release, start a workflow, cancel any other run                                  |

[Permissions](permissions.md) can change both.

## Confluence

The same Atlassian account can open Confluence Cloud, so that agents search, read, write and comment pages. With an API token this works right away. If you signed in on Atlassian's page, choose **Add Confluence…** in the account's menu.

When an agent changes a page, only the parts it changed are written again. Macros and layouts elsewhere on the page stay as they are.

## Links

Links to pull requests, issues and commits open in Loft, if you have an account on that host. Hold `Alt` to open one beside the thread, or `Mod` to open it in your browser.
