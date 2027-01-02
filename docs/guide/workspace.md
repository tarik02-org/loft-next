# The workspace

Everything about a project opens in tabs around its threads. Each project remembers its own arrangement, on the server, so you find it the same in another browser.

`Mod` is ⌘ on a Mac, and Ctrl everywhere else.

## The sidebar

The **Back** and **Forward** arrows follow the history of this window. In the desktop app you can also swipe sideways with two fingers on a trackpad. An arrow fills as you swipe. Stop before it fills to stay where you are. Over a wide table or long lines of code, the same gesture scrolls the text instead.

At the top are the pages of Loft. **Projects**, **Pull requests**, **Issues**, **Environments** and **Connections** are always there, and **Sandboxes**, **Agents**, **Contacts**, **Memory**, **Usage** and **Problems** are behind **Show more**. A number says how many things wait for you, such as a contact suggestion or a memory change to approve. A yellow dot asks for your attention, and a red one means something isn't working. **Show more** shows the signs of the pages folded away.

In **Connections → Add**, search by name or category. For example, type `ssh` to add one host or import several from `~/.ssh/config`.

On a wide screen, **Connections** uses the sidebar for its own pages. Choose **← Loft** to return, or press `Mod+K` to search across Loft.

The ring beside **Usage** fills as you use your quotas. It takes the fullest limit of each provider and shows their average. Point at it to see each one. The ring turns yellow when any limit reaches 80% and red when you reach one.

**Drag a page** to where you want it, also over **Show more** to put it behind that or bring it out. If you hold it there, **Show more** unfolds until you let go.

Right-click a page to do the same without dragging, or to hide it. **Show a hidden page** in the same menu brings one back, such as **Keychain**, which is hidden at first. **Reset the pages** undoes all you have changed. On a phone, hold a page in the bar or above the settings for this menu. If none is left there, hold **Settings**. The search finds every page, wherever it is.

Below is your work. **Each row is one place to work in**: a project, which has a folder before its name, or a thread that is alone in its own. A click always leads into it. In a project, that is the thread that needs you, or else where you were last.

The [threads of a project](#the-threads-of-a-project) are inside it. Work that an agent has started with files of its own is a row below the one it was started from, and the arrow folds those.

A row's mark tells you what's going on in it:

| Mark                | Means                                                   |
| ------------------- | ------------------------------------------------------- |
| Amber question mark | it needs you: an agent waits for your answer, or failed |
| Red spinner         | the last turn failed while a subagent is still working  |
| Spinner             | an agent is working                                     |
| Green check         | an agent finished its task, and you haven't looked      |
| Gray check          | an agent finished its task, and you have looked         |
| Gray hourglass      | it waits for something and continues by itself          |

A dot at the arrow of a folded row says that something below it needs you, or has finished. Deeper nested rows start folded and expand when you unfold them or open something inside.

Rest the pointer on a row for a card with more, where you can often answer right away.

Rows don't jump around while agents work: what moves one up is you writing in it. Threads in which nothing has happened for 30 days appear once you open their project, and the search finds them. Drag a row to the top to pin it, or into a message to mention it.

**Drag a row onto another one** to put it inside. The row that lights up is the one it goes into, and a folded one unfolds if you hold it there. To take it out again, drop it between rows of the open list that it has nothing to do with: the whole list lights up. **Move into a project…** in its menu does the same, also on a phone.

To get one out of the way, [snooze or settle](projects.md#snooze-and-settle) it. **Settled** lists stay collapsed until opened and load the most recent rows in pages, with **Load more** and **View all** (which opens **Projects** filtered to those settled rows). `Mod+B` hides the sidebar, and `Mod+Alt+↑` and `Mod+Alt+↓` go through its rows.

## The threads of a project

Click the folder before the first tab for all its threads, those that need you first: also those without a tab, the ones you've begun to write, and the [settled ones](threads.md#settle-a-thread) behind a line. **New thread** begins another one beside them. Right-click a thread there for its menu.

Drag a thread from the list to an edge of a panel to open it beside the others, between tabs to put it there, or into a message to mention it.

A thread that is alone has no such button. Choose **New thread beside it** in its menu, or **+ → New thread in this project**, and the two are a project from then on. It has the name of the first thread, until you type another one in its row.

On a phone, the title of a thread leads to the others.

## Tabs

`Mod+Alt+T` or **+** opens anything: a file, a terminal, a browser, the project's changes.

- **Threads and files** open in the middle, **lists** such as Files at the side, and **terminals** at the bottom.
- **A preview**, with its title in italics, is replaced by the next one. Start writing in it, or double-click its title, and it stays.
- **Move a tab** by dragging it, and in this project, others of its kind open there too. Hold Shift to let it float.
- **What agents open** stays in the background, with a dot.
- **Closing the tab of a thread** only hides it: the [list of threads](#the-threads-of-a-project) brings it back.

| Key                            | Does                                                                        |
| ------------------------------ | --------------------------------------------------------------------------- |
| `Mod+Shift+[`, `Mod+Shift+]`   | go to the previous and the next tab                                         |
| `Mod+1` to `Mod+8`, or `Mod+9` | goes to that tab, or to the last one                                        |
| `Mod+Shift+T`                  | brings back what you closed last, and pressed again, what you closed before |
| `Mod+J`                        | shows or hides the bottom, with your terminals                              |
| `Mod+Alt+B`                    | shows or hides the side                                                     |
| `Mod+Alt+E`                    | makes the tab fill the window, and back                                     |
| `Mod+I`                        | leads to the message field                                                  |

`Ctrl+PageUp` and `Ctrl+PageDown` change tabs too, and so do `Ctrl+Shift+Tab` and `Ctrl+Tab`, also on a Mac. A browser keeps some of these keys for its own tabs. There, use `Mod+Alt+[`, `Mod+Alt+]` and `Mod+Alt+Shift+T`.

In a terminal, `Ctrl+Tab` and all keys with `Ctrl+Shift` or ⌘ change tabs. The others with `Ctrl` are for the program that runs there.

**Close more**, in a tab's menu, closes the others beside it, those to its right or left, or all. What you haven't saved stays open, and so does a terminal in which something still runs. Loft tells you what it kept.

**A closed tab comes back** where it was, with what it showed, also after a reload. A page of a browser is loaded again if it was closed too. A terminal you opened ends with its tab, so it doesn't come back.

**Tidy up the panels**, in a tab's menu, puts everything back in its place. Choose where each kind opens in **Settings → Panels** for all projects or a zone, or in **Project settings → Panels**.

## Files

The tab **Files** (`Mod+Shift+E`) has every folder the project works in, and **Shared files**, which the server keeps for the project. All its agents see those, too. `Mod+P` opens a file by its name.

Text files are edited where you read them. `Mod+S` saves; until then your changes are a draft that survives a reload. If someone changed the file meanwhile, Loft shows you the difference and writes nothing until you choose.

Right-click any picture to copy or download it. `Mod+C` copies the one you're looking at.

Drop files on a message to give them to the agent, up to 2 GB each. If the page was closed before a file had arrived, the message says so. Add the file again, and the upload continues.

## Terminals

**+** opens a terminal in any environment of the project, also with [another shell](your-computer.md#choose-a-shell) than the default. Every command an agent runs in an environment has one too: watch it, or type into it yourself. Terminals keep running when you close the app or lose the connection.

Agents can type into the terminals of their own commands, but not where a password is asked for. That's yours to enter. When a command asks for a login or a password, its agent hears of it after a few seconds, and you see **Waiting for your input** at the command. What you type continues it, and the agent sees neither the user name for Git nor the password.

## Search

| Key           | Searches                                              |
| ------------- | ----------------------------------------------------- |
| `Mod+K`       | threads, what was said in them, commands and settings |
| `Mod+Shift+P` | only what you can do right now. In Firefox, use `F1`  |
| `Mod+F`       | the thread, file, changes, pull request or issue open |

Results contain all your words, in any order. The output of commands isn't searched by `Mod+K`, but `Mod+F` finds it.

`Mod+/` lists all keys. Change them in **Settings → Shortcuts**. What you need most is also in the menu: under **Loft** at the top of the sidebar, which `F10` opens, or at the top of the screen in the desktop app on a Mac.

## Glance

Choose the blocks and their order for all threads or a zone in **Settings → Appearance**, or for a project in **Project settings → Glance**.

The card beside a thread shows its context, cost, environments, pull requests, ports, and whatever runs at the moment. `Mod+Shift+B` shows or hides it. Drag its blocks by the handle into your order, or choose **Arrange…** to leave some out. Drag a row, such as a repository, a browser or a thread, into any message to mention it.

## On a phone

The app starts with your rows, and the threads that wait for your answer come first. Tap a row to go into it, swipe it right to settle it, left for the rest. Hold it for its menu. Files, changes and terminals are in the thread's header.

The bar at the bottom has the threads, up to two pages that are lists, **Pull requests** and **Issues** at first, and the settings. All other pages are at the top of the settings. Both follow what you chose for the sidebar, so a page that you hide there isn't here either.

Hold a word in a message to select it, as anywhere on your phone. What else you can do with a message is behind **…** below it.

Threads you've read before open without a connection. What you write then is sent once you're back online.

To install Loft on a phone, open it in the browser and add it to the home screen.

## Appearance

**Settings → Appearance** has themes for light and dark, fonts and density. Changing a built-in theme makes a copy of your own. It's the same on all your devices. How much threads show is their [view](threads.md#choose-what-you-see).

In **Rows & cards**, choose **Desktop sidebar** or **Mobile home**. Start with **Compact**, **Balanced** or **Rich card**. Drag a field to a line or to **Hidden**, or press it to move it. Press **Title** to let long names wrap, or **Environment** to shorten the details.

A **spacer** pushes what follows it to the other end. **Keep empty lines** reserves room when a field has nothing to show. Changes apply at once. **Reset to default** resets just the list you're editing.
