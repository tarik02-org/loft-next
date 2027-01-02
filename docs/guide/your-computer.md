# Your computer

This page is about a computer that is connected to a Loft elsewhere. To have all of Loft on your computer, see [Loft on your own computer](../server/install.md#on-your-own-computer).

Agents can work on your own computer, in the folders you choose and nowhere else. This also works behind a home router: your computer calls Loft, and Loft never calls it.

The part that does this is **Loft Link**. It runs on macOS, Linux and Windows.

## Connect it

**In the desktop app**, open **Environments** and choose **Add…** beside **This computer**. A window opens in which you choose folders and sites. There is nothing to install.

**Without the app**, choose **Add → With Loft Link…** in **Environments**, and run the command it shows. It works once and for ten minutes. Then allow a folder:

```sh
loft link allow ~/work/site
```

If your shell doesn't find `loft`, use `~/.loft/bin/loft`. On Windows it is always `& "$HOME\.loft\bin\loft.exe"`.

On Linux you need `bubblewrap`. On Windows, install [Git for Windows](https://git-scm.com/download/win) for all users: agents know Bash best, and it comes with that. Without it, their commands run in PowerShell. Windows asks for an administrator once.

## Choose what agents can reach

```sh
loft link allow ~/work/site         # read and write
loft link allow ~/notes --read      # only read
loft link deny ~/notes/private      # closed, inside a folder they can read
loft link allow github.com          # a site, or *.npmjs.org
loft link status                    # what is allowed, and what is running
```

Only you decide this, on the computer itself or in the app's window. Loft sees the rules and can't change them.

- **Your home folder** can only be read. When you allow it, the places of your keys, such as `~/.ssh`, are closed at the same time. On Windows you can't choose it, and can't close anything inside a folder that agents can read.
- **On Windows, a folder has to be yours.** Loft can't give agents a folder that an administrator made, or a whole drive such as `D:\`, and says so when you allow it. Allow a folder that you made yourself, or give yourself full control of the other one, in PowerShell as an administrator: `icacls D:\work /grant "${env:USERNAME}:(OI)(CI)F"`.
- **The network** is closed except for the sites you allow. `loft link network` changes that.
- **A folder that agents may write in** can hold a script or a Git hook that you run later yourself. Look at the changes first, as with anyone else's code.

## Choose a shell

Loft finds the shells of your computer: Bash, Zsh, fish and others on macOS and Linux, and Git's Bash, PowerShell, Windows PowerShell and the Command Prompt on Windows. **+** offers a terminal in each. To set the one that your terminals start with, open **Environments** and choose **Change…** in the menu of the computer.

Agents use Bash unless a task needs another shell, such as PowerShell for a script that is written for it. What you allowed holds in all of them. WSL isn't among them, as it's a system of its own.

## Drop a file or folder on a message

In the desktop app of a connected computer, drop a file or folder on a message, and agents can read it where it is, even outside the folders you allowed. They can't change it. This ends when you settle or delete the thread, or when you choose **Stop sharing** on its card.

## Pause, stop and remove

| Command            | What happens                                                    |
| ------------------ | --------------------------------------------------------------- |
| `loft link pause`  | agents can't start anything new, and running commands continue  |
| `loft link resume` | they can work again                                             |
| `loft link stop`   | running commands stop too                                       |
| `loft link remove` | the computer is disconnected, and your folders stay as they are |

You can also pause, stop and remove it in **Environments**. If you paused it on the computer, only the computer can resume it.

When the computer is asleep or offline, its commands continue as soon as it wakes, and Loft reads their output when it is back.

## The desktop app

At the first start, it asks where Loft should run: [on this computer](../server/install.md#on-your-own-computer), or on a server whose address you know. If you quit in the middle, it continues there the next time.

The app shows Loft in a window of its own, with a tray icon, notifications, and `loft://` links. Everything else is as in the browser.

To work side by side, choose **File → New window** (Ctrl+Alt+Shift+N, or ⌘⌥⇧N on a Mac). On Windows and Linux, the menu is under **Loft**, at the top of the sidebar. Press Alt to open it, also while the sidebar is hidden. Choose the same server to share its sign-in, or another one, including **This computer**. **Open another server…** switches only the current window.

Right-click a word that is underlined as misspelled for suggestions, or to add it to the dictionary. Hold Shift for the system's own menu.

If a page crashes, the app reloads it. If it keeps crashing, the window says so, and you can reload it yourself or open another server. What you wrote in a message is still there.

If a part of the app crashes, the app notes it in `crashes.log` on your computer, and sends nothing. [Where that is, and what to look at before you pass it on](../internals/desktop.md#when-a-process-dies).

There is a build for Macs with Apple chips and for Windows on x64, with [each nightly](../internals/releasing.md). It isn't signed by Apple or Microsoft, so both ask once:

- **macOS** refuses the first start. Open **System Settings → Privacy & Security**, and choose **Open Anyway**.
- **Windows** says that it protected your PC. Choose **More info**, then **Run anyway**.

That was the last time: the app gets its updates itself, and neither asks about those again.

### Update the app

Everything inside the window comes from your server, so you rarely need [a new app](../server/compatibility.md). The app looks for one every hour, and when you choose **Check for updates…** in the menu **Loft**. **Settings → Updates** has it under **Desktop app**, and there you choose between **Off**, **Notify me** and **Install automatically**.

- **Update** downloads the new version, closes the app, and opens it again with the same windows, which takes up to half a minute. If you went on working during the download, the app asks first.
- **Otherwise it's installed when you quit the app**, and not when the computer shuts down. A version that was downloaded by itself waits for that.
- **If the new version doesn't start**, the one before comes back, and **Settings → Updates** says so. It's only tried again if you choose **Try again**.
- **Agents keep working** on this computer: Loft on it and Loft Link don't belong to the app's window.
- **Only versions that Loft has signed** are installed, and never one that is older than yours.

If it says that it can't change the app:

- **On a Mac, move Loft to Applications** and open it there. macOS runs an app that was never moved from a hidden copy.
- **If somebody else installed it**, or you have no right to change that folder, ask them to update it.
- **It needs about 1 GB** on that disk while it updates.

On a Mac, the app may ask for the microphone again after an update, as macOS doesn't recognize it.

There is no app for Linux to download, so nothing there updates it. Loft on your own computer has [its own updates](../server/updates.md#loft-on-your-own-computer).

## The program `loft`

Loft Link is part of a small program, `loft`. It can also sign in as you, for your own use in a terminal. Agents on this computer can't use that sign-in.

```sh
curl -fsSL https://loft.example.com/link/login | sh   # gets the program and signs in
loft login loft.example.com                           # signs in, if you have the program
loft ssh                                              # lists your environments
loft ssh nimbus                                       # opens a shell in one
loft logout
```

On Windows, the first line is `irm https://loft.example.com/link/windows/login | iex`, in PowerShell.

- **Without a browser**, as over SSH, use `loft login loft.example.com --code`. Confirm the code in **Settings → Sign-in** on any device.
- **For `ssh`, `scp`, Git and editors**, run `loft ssh setup` once. Your environments are then hosts such as `nimbus.loft`.
- **To end the sign-in from elsewhere**, remove it in **Settings → Sign-in**, under **API tokens**. It ends by itself after 60 days without use.

### Update it

`loft update` gets the version that fits your Loft, so [update Loft first](../server/compatibility.md). You can also update a computer from **Environments** or **Settings → Updates**: when it says **Update available**, choose **Update**. Running commands continue. If the new version doesn't start, the old one comes back.

If `loft` came with the desktop app or a package manager, update it there.

## Without HTTPS

Loft Link and `loft login` refuse a server without HTTPS, because anyone on the network path could run commands on your computer. `--without-https` overrides that. At home, [Loft's own key](../server/https.md#at-home-without-a-certificate) is the better way, and the command that Loft shows already contains it.
