# The desktop shell

`packages/desktop` shows Loft in a window of its own, with Electron. The app inside comes from the server, as in a browser.

## Run and package it

```sh
pnpm desktop                                    # builds the shell and opens it
pnpm --dir packages/desktop build               # before each package
pnpm --dir packages/desktop package --mac       # or --win, into packages/desktop/release
```

A package only offers to have Loft on this computer if `pnpm bundle` and `SEA_TARGETS=<system> pnpm binaries` ran before it's made. From a checkout, the shell takes that file from `packages/desktop/dist/resources/server/loft`.

It only offers to connect this computer if the files of Loft Link are in `crates/cli/dist`:

```sh
gh run download <run> --name programs --dir crates/cli/dist   # of a nightly, within a day
chmod +x crates/cli/dist/*
```

**Help → Licenses** shows what others made that is in the shell. Those of Chromium are a file that Electron brings, and CI refuses a package without it.

`files.yml` makes the package for Macs on Linux, and the one for Windows on Windows. There it also installs it and starts the server in it, but nothing starts the app itself in CI. Nobody known to Apple or Microsoft has signed them. If you change `src/electron`, the preloads or the bundling, try it by hand.

On a Mac, Electron shows notifications only for signed programs. To test them, make a certificate of your own in Keychain Access, trust it for code signing, and package with `-c.mac.identity=<its name>`.

## The app doesn't trust itself to know where it is

`web/src/host/Host.ts` is what the app asks of its surroundings: keys, notifications, passkeys, sign-in windows. `browser.ts` and `shell.ts` answer it.

The app talks to the shell with `ShellBridge` of `@loft/domain/Shell`. Change the preload and the web app together. From the first stable release, the two can be a minor version apart, in both directions: [Compatibility](releasing.md#compatibility).

## What a page may do

The shell treats the server's page like any other page:

- **No Node, and a sandbox.** The preload adds one object, `loftShell`, only on the origin of the connected server. The shell checks each sender again and reads messages by a schema.
- **A window stays on its origin.** Web pages, mail addresses and links to an editor open outside, and anything else not at all. Signing in to a service has a window of its own.
- **The clipboard, fullscreen and the microphone are all it may ask the system for**, and only the page itself, not a frame in it. Electron has one permission for the microphone and the camera, so the shell looks at which one is asked for. macOS asks the person once more.
- **Each server has its own partition**, with its cookie.
- **`http` only for private networks** and this machine.
- **`loft://` links** can be written by anybody. So `link.ts` rebuilds the path from the few forms it knows, and an unknown server is only offered, never opened.

**The page asks, the window decides.** If a page wants to connect this computer, the shell opens a window of its own for choosing folders. The page never learns what was chosen. If a file is dropped, the preload finds out itself where it is, so a page can't ask for a path of its choice.

## The menu of a text field

Electron has no such menu, and only the shell knows which word is misspelled. So the page lets the event through, the shell tells it what can be done (`ShellMenu`), and `TextMenu` draws it. The page answers what was chosen, and the shell does that to the menu it told of last, once. **Paste** is the same as by the key, so files, pictures and secrets go the usual way.

A field adds entries of its own with `offerBesideText`. The message field gives those of its **+**. With Shift, before the page asks for menus, and within a craft, the shell shows the system's menu instead.

## The menu of the app

`appMenu.ts` in `client/src/commands` is its only description. It names commands, so their titles, keys and what they do stay in the catalog and where they are offered. Commands of plugins come along by their heading: **Tabs** in View, **This thread** and **Threads** in Thread, and any other in a submenu there. To add an entry, put its command into `STRUCTURE`. `standings` of `useCommands` says how it stands now, such as "Unpin" or a check.

| Where                        | Who draws it                                                                                                                                       |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| macOS                        | the system, at the top of the screen                                                                                                               |
| Windows, Linux and a browser | the page, in the Loft menu of the sidebar. Alt opens it in the desktop app, F10 anywhere. In a window as narrow as a phone, Alt shows the system's |
| KDE with a global menu, X11  | the system too. Electron exports none for a window on Wayland                                                                                      |

**The page tells how its menu is** (`AppMenu`), at most every 0.2 seconds and only if something has changed. `appMenus.ts` shows that of the window in front. The shell answers with the ID of what was chosen, and does by itself only what `SHELL_DOINGS` and `ShellOwn` name. It pastes for a page once for each time that the person has pressed something, so that a page gets no copied files by itself. Without a page that tells, as in the picker or with an older Loft, there are the entries that the shell does itself.

**A key does its thing once.** The page hears each key first. On a Mac, one that the page leaves alone goes on to the menu, and comes back as chosen. The page passes over that if it has just had the key (`leftAlone.ts`). So a key that has no meaning in a terminal has none by the menu either. Where a craft has the focus, the page never heard of the key, and the menu does it. Elsewhere Electron registers no key of a command.

On a Mac, what is enabled or checked changes in the items that are there, so a menu that is open stays open.

## Windows and saved servers

**File → New window** always opens a new picker. A change of server replaces only the view that asked for it. Each picker keeps its own link, error and local setup attempt by the ID of its web contents. A link to a server not already open gets a new window.

Windows of the same server share its partition, TLS pin, sign-in and notifications. The last app window of that server takes its notifications away when it closes. Closing a window never stops the local service.

The picker and local setup use a 600 × 580 window. Opening a server restores the app’s last position, size and maximized state. Neither setup nor a picture in a separate window changes what is saved for the app.

The `BaseWindow` keeps its root view. Leaving a server can destroy its renderer before the next page opens, so the shell swaps only the `WebContentsView` child. It fits the child to the content area on attachment and on resize. Each view gets its partition, preload and sandbox when created.

When several servers are saved and `askOnLaunch` is on, launching opens the server picker (`ProfilePicker.tsx`) with pinned servers in their dragged order first and unpinned servers sorted by `lastUsed` descending.

The Loft menu in the sidebar and **Settings → Desktop app** share one `ShellDesktop` subscription (`heedDesktop`). Both let the person switch servers (`SwitchServer`), start or stop the local server and see its log (`LocalAction`). Only the settings offer restart, removal with confirmation by the shell, and the choice of whether to ask on launch (`SetAskOnLaunch`).

**Stopping the local server on purpose leaves it.** `Apps.stopLocal` has each of its windows show the picker before the service stops, so that a page can still send what it has. If the person stays in one of them, nothing is stopped. It is the same from the sidebar, the settings and the picker, and doesn't go by `askOnLaunch`, which would lead straight back. A server that ends by itself, restarts or updates keeps its pages. `LocalServer.now` has what the person is having it do and why that failed, and each picker asks again when the shell tells `ShownChanged`.

**Only the picker deletes its data**, as the page of a server isn't trusted with that. The program does it (`loft service remove --delete-data`): it stops the service, moves the data folder to `.loft-deleting`, and then deletes that. So if a part can't be deleted, no new Loft takes the rest for its own, and doing it again deletes what was left.

## The first start

`domain/src/Onboarding.ts` has the steps, each with its state and how one knows that it is done. The shell keeps the states in `shell.json`, and its page draws the first step that isn't done. It has nothing of Electron, so that another app can go by it too. To add a step, give it a line in `STEPS` and `ORDER`, and a page in `packages/desktop/pages`. Forgetting the last server starts it over.

## Loft on this computer

The package has the server as one file. `LocalServer.ts` has it install itself (`loft service install`, [the launcher](releasing.md#on-somebodys-own-computer)), and then opens it like any other server. The app has no other part in it: it knows neither where the files are, nor how the system starts them.

**It signs the person in** because it can do what only their user can:

1. `loft service sign-in` leaves the hash of a new secret in the data folder, which only the user can read. It prints the secret, the address, and the hash of the server's TLS key.
2. The shell connects over TLS, and accepts that key alone. So if another program has the port, it learns nothing.
3. It sends the secret from the server's partition, and gets a normal session as a cookie. The secret works once and for a minute, and only on a server that was installed this way.

A page can't do any of that. It may only ask the shell to sign in again (`SignInHere`), and only the page of this server.

**A server that was made anew has another key**, as after `loft service remove --delete-data`. The program names it, so nobody is asked. Chromium keeps each verdict on a certificate until the app ends, also for the key before, and Electron has no way to drop one. So the shell restarts once, clears the partition while no window uses it, and opens the server. If other windows are open, it asks first, as the restart closes them. A key that the program doesn't name gets no sign-in.

**Not taken: a session of an app** (`LoftApp`). What is in the window is a page, and pages get none.

## How the app updates itself

No part of this needs Apple or Microsoft, as neither has signed the app. `electron-updater` isn't used: on a Mac it needs a certificate of Apple's, and it checks neither Loft's signature nor the build time.

```mermaid
sequenceDiagram
  participant App as The app, AppUpdates
  participant Updater as loft replace-app
  participant New as The newer app
  App->>App: signature, then build time, then checksum
  App->>App: unpack into .loft-update beside itself
  App->>Updater: start a copy of it, and hold its input
  App--xUpdater: ends, and so does that input
  Updater->>Updater: keep the app as previous, put the newer one there
  Updater->>New: start, with a file to make
  alt the file is there within 90 s
    New->>Updater: it can show a page
    Updater->>Updater: delete previous
  else
    Updater->>Updater: take previous back, and write why into problem
  end
```

- **What decides is no part of Electron**: `newestApp.ts` and `AppUpdatesLive.ts` know it only through `ElectronApp`. What replaces the app is a hidden command of Loft Link's program, `crates/cli/src/replace.rs`, as on Windows no program can replace itself.
- **A nightly is newer if it was built later.** The commits in the names of two are in no order. An older one is refused also if its signature is right.
- **When the person quits**, the newer app is started without a window to see whether it runs, and ends again. So they wait for nothing the next time, and a version that doesn't run is never the one they meet. On Windows that start also has the antivirus look at it, which takes the longest.
- **On Windows** the same installer does it, with `--updated`. `build/installer.nsh` has it wait for the app, and leave everything else that is called `loft.exe`.
- **On a Mac** the archive is fetched by the app itself, so it has no mark of quarantine, and macOS asks about nothing. [What macOS remembers of the app](releasing.md#the-certificate-of-the-app-for-macs).
- **Nothing for Linux**, and nothing in a checkout or a preview: there the page has no row for it.

## A server without a certificate

The shell keeps the first key that answers, and from then on accepts only that one, or one it has signed for. If the key changes otherwise, it says so and doesn't connect. Chromium treats the pages as secure, so nothing is missing.

If the server speaks no TLS at all, the person is warned. The shell then has to restart once, because Chromium learns only at the start which addresses to trust.

## The title bar

The app draws up to the edge, and learns from `navigator.windowControlsOverlay` where the system's buttons are. Installed web apps use the same path via `display_override` in `manifest.webmanifest` and `env(titlebar-area-*)` before script runs. A new row at the top of a page takes `ref={besideButtons}` and the padding `--room-start`, `--room-end` and `--room-above`.

All of the top moves the window, except for what can be pressed there. Three things are easy to get wrong, all in `packages/ui/src/styles/title-bar.css`:

- **What is scrolled out of sight still counts.** Chromium goes by where an element is, even if it is cut off there. So a link in a conversation keeps the window from moving once it is scrolled under the tabs. A new area that scrolls below the top belongs in the list of those that take no part.
- **What can be pressed must be a button or a link**, or be named there. Anything else at the top moves the window instead.
- **The upper third always moves the window**, 12 pixels, also over tabs and buttons, so there is a place to hold it when the tabs fill the strip. In a window that isn't maximized, Windows takes the first 8 of them to resize it. In a maximized one, a press at the very edge of the screen doesn't reach a tab.

While something is dragged over the page, nothing moves the window, or a tab couldn't be dropped at the top.

Windows opened for a picture, a file or the documentation keep the system frame.

## When a process dies

Each process that didn't end as it should adds a line of JSON to `crashes.log` in the data folder: a page, the GPU, or a helper. It has the time, the reason, the exit code and the versions, and for a page its address up to the path. What comes after `?` or `#` can be a secret, so it's left out. Once the file has 1 MB, it becomes `crashes.old.log`, in the place of the one before.

A process that crashes also leaves a minidump in `Crashpad`, next to the log. Electron deletes the oldest ones itself, once they have more than 128 MB together. Nothing is uploaded.

| System  | Data folder                          |
| ------- | ------------------------------------ |
| macOS   | `~/Library/Application Support/Loft` |
| Windows | `%APPDATA%\Loft`                     |
| Linux   | `~/.config/Loft`                     |

**A minidump can have secrets in it**, as it's a part of the memory. Look at both before you pass them on.

Three things aren't in the log:

- **The main process.** When it crashes, nobody is left to write, so there is only the minidump. The same is true if it dies within a few milliseconds of another process.
- **A frame with a process of its own**, such as a craft. Electron doesn't tell of it. If it crashes, there is a minidump.
- **The first moments**, until `main.ts` calls `keepDumps`. No window is open by then.

## When a page dies

A page whose process has died is loaded again in the same window, up to three times in a row. If it dies once more, the window explains that, with **Reload** and, for the page of a server, **Open another server**. After a minute without a crash, the count starts over. `ComingBackLive.ts` does this for all windows, so whoever opens one has nothing to do for it.

- **The explanation is all in its address** (`explanation.ts`), so it needs neither the server nor the shell's own pages. It has no script. The shell hears that a link in it was pressed, and listens only while the window shows it.
- **If the explanation dies too, the window stays empty.** Then no page would live, and trying on would never end.
- **A window that was put away stays so** while its page comes back. It comes up only with the explanation, or nobody would learn that it no longer notifies them.
- **Running out of memory is treated like the rest.** The dead process has given its memory back, and three times is the limit.

What was typed into a message is a draft, and is there again. What is only in the page is lost, such as a form that wasn't saved or a file that was still being uploaded.

## How it is made

The main process is one Effect program, `shell.ts`. Its services hold all state: servers, windows, notices, this computer. Electron is only behind the services in `src/electron`, which the tests replace, and in the two preloads.

A window is a scope, so whatever listens for it ends with it. Lint allows no `async` here either, except for one `await` in `main.ts`: Electron must hear which servers to trust before it is ready.

Each window of the shell that draws its own page has one Effect runtime, made in `pages/main.tsx` and disposed when the page leaves. It shares `useFork` and `useStart` of `@loft/plugin/host/runtime` with the web app. A retry or a listener ends with its component; what a person starts can outlive the component. Tests give the runtime their own clock and `Shell` in place of the preload.
