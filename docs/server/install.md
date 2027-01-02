# Install Loft

Loft is one server for one person. If you only want it on your own computer, [the desktop app](#on-your-own-computer) sets up everything. Otherwise you need a Linux machine with x64 or arm64, or a Mac with Apple silicon, some disk space for its data, and nothing else: a database is built in.

Choose one of three ways:

|                                                | Good for                     | Needs                                                       |
| ---------------------------------------------- | ---------------------------- | ----------------------------------------------------------- |
| [Container image](#run-the-image)              | most servers                 | Docker or Podman                                            |
| [Single file](#run-the-single-file)            | a machine without containers | `git`, `ssh` and `curl`; on Linux glibc and `libatomic` too |
| [From a checkout](../internals/development.md) | changing Loft itself         | Node.js and pnpm                                            |

There is no stable release yet. Every three hours, if `master` has changed, a **nightly** is published with a tag of its own. The image `:nightly` follows the newest one. It converts the data of an older one. [Going back](updates.md#while-there-are-only-nightlies) has limits.

## On your own computer

Get the desktop app from the [latest nightly](https://github.com/tarik02-org/loft/releases), `loft-desktop-macos-arm64.zip` for a Mac with Apple silicon or `loft-desktop-windows-x64-setup.exe` for Windows on x64, start it, and choose **Use this computer**. On Windows, commands run in PowerShell unless you install Git for Windows for its Bash. [The first start](../guide/your-computer.md#the-desktop-app) needs a confirmation, as the app isn't signed by Apple or Microsoft.

- **It runs apart from the app**, from when you sign in to the computer. Agents continue while the app is closed, moved or deleted. It never runs as an administrator.
- **You need no password.** The app signs you in, because it can read your files. Other users of the computer, and web pages, can't get in. To use Loft in a browser too, set a password in **Settings → Sign-in**.
- **Agents work in the environment `local`**, beginning in your home folder. On macOS and Linux (with `bubblewrap`), their shell commands run inside Loft's OS sandbox: only your project's current folders and a temporary folder are writable, your home folder is read-only with keys (`~/.ssh`, `~/.aws`, etc.) and Loft's data folder closed, and **Read only** commands run isolated with no network. If a prerequisite such as `bubblewrap` is missing, or on Windows (where per-command sandboxing isn't supported yet), normal commands fall back to running directly with a note explaining why. File tools follow your [permission level](../guide/permissions.md), and the [system keychain](backup.md#on-your-own-computer) protects saved credentials from a copy of the data folder. For stricter network rules or a Windows sandbox, use [Loft Link](../guide/your-computer.md) with a Loft elsewhere.
- **Only this computer reaches it.** It isn't there for your phone.

**To stop, restart or remove it**, open the list of servers in the app, and choose **⋯** beside **This computer**:

- **Stop** keeps it stopped until you open or start it again. Its windows show the list of servers meanwhile.
- **Remove from this computer…** keeps your data, which is there again if you use Loft here later.
- **Delete data…** removes Loft with its database, settings, credentials, files, backups and logs for good. The folders of your projects stay, as do sandboxes and the **Loft Server** entry in your keychain, without which [a copy of the data](backup.md#on-your-own-computer) can't be opened.

Remove it before you delete the app. Deleting the app alone leaves Loft running.

### In a terminal

The [single file](#run-the-single-file) can do the same without the app, also on Linux with systemd:

| Command                | What happens                                                                   |
| ---------------------- | ------------------------------------------------------------------------------ |
| `loft service install` | installs Loft for you, or updates it, and starts it. `--port` chooses the port |
| `loft service status`  | shows whether it runs, its address, and where its data and its log are         |
| `loft service stop`    | stops it until `start`                                                         |
| `loft service start`   | starts it again                                                                |
| `loft service remove`  | removes it. Your data stays, unless you add `--delete-data`                    |

| System  | Its folder                                  | What starts it                        |
| ------- | ------------------------------------------- | ------------------------------------- |
| macOS   | `~/Library/Application Support/Loft Server` | the LaunchAgent `loft.server`         |
| Linux   | `~/.local/share/loft-server`                | `loft-server.service` of your systemd |
| Windows | `%LOCALAPPDATA%\Loft Server`                | the scheduled task `loft-server`      |

In there, [back up `data` along with your system keychain](backup.md#on-your-own-computer), and `logs/server.log` says what went wrong. The variables of a server don't count here.

On Linux, Loft ends when you sign out, unless an administrator runs `loginctl enable-linger` for you.

On Windows, run `install` and `start` in a terminal on the computer itself, not over SSH. Over SSH it also starts, but if it crashes, it stays off until you sign in again.

## Run the image

```sh
docker run -d --name loft --stop-timeout 90 -p 127.0.0.1:4400:4400 \
  -v loft-data:/data -v loft-home:/home/node \
  -e LOFT_ORIGIN=https://loft.example.com \
  ghcr.io/tarik02-org/loft:nightly
docker logs loft
```

- **`/data`** holds everything Loft keeps. Loft runs as the user 1000, who must be able to write there. For a folder of your own, run `chown 1000:1000` on it first.
- **`/home/node`** only matters if [agents work on the server itself](sandboxes.md#agents-on-the-server-itself).
- **`LOFT_ORIGIN`** is the address you open Loft at. Without it, Loft only answers on `localhost`.
- **`--stop-timeout 90`** gives running answers [time to finish](#stop-it).

To use PostgreSQL 18 or newer instead of the built-in database, set `LOFT_DATABASE_URL`, and see the [settings we recommend for it](configuration.md#settings-for-postgresql). This allows [updates without a gap](updates.md#without-a-gap). [compose.yaml](../../compose.yaml) runs both, from a checkout: `pnpm install`, `pnpm bundle`, then `docker compose up -d --build`. An image you build this way has no Loft Link and no program for sandbox servers, unless you also build the [Rust programs](../internals/development.md#rust).

## Run the single file

With `jq`, this gets the one for your system from the newest nightly in [Releases](https://github.com/tarik02-org/loft/releases), and starts it:

```sh
tag=$(curl -fsSL 'https://api.github.com/repos/tarik02-org/loft/releases?per_page=100' |
  jq -er '[.[] | select(.prerelease and (.draft | not) and (.tag_name | test("^v[0-9]+[.][0-9]+[.][0-9]+-nightly[.][0-9]{8}[.][0-9a-f]{7}$")))] | max_by(.published_at).tag_name') &&
  curl -fsSL "https://github.com/tarik02-org/loft/releases/download/$tag/loft-server-$(uname -sm | sed 's/Darwin/macos/;s/Linux/linux/;s/ /-/').tar.gz" | tar xz loft &&
LOFT_DATA_DIR=$HOME/loft-data LOFT_ORIGIN=https://loft.example.com ./loft
```

It unpacks itself into `program` in the data folder at the first start. Alpine isn't supported, as it has no glibc. If you see "Exec format error" on arm64, your kernel refuses files of this kind. Oracle's does. Use the image there.

**On a Mac**, get it with `curl`, as above. If a browser downloads it, macOS refuses to start it, since Apple hasn't signed it: run `xattr -d com.apple.quarantine loft` once.

**On Windows**, it's new, and nobody has tried it yet. Get `loft-server-windows-x64.zip` from the same release, unpack it, and start `loft.exe`. Git for Windows gives agents a Bash; without it, their commands run in PowerShell.

### Check the download

Each release is signed. In the folder with your download, also get `SHA256SUMS` and `SHA256SUMS.sig`:

```sh
echo "loft ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAzjQV57oW2lnfDPYd+Jy/eZy8DCODQt80ZDtCf+MZAu" > allowed
ssh-keygen -Y verify -f allowed -I loft -n file -s SHA256SUMS.sig < SHA256SUMS \
  && sha256sum --check --ignore-missing SHA256SUMS
```

## Without the internet

Loft downloads programs for other systems from its own release at GitHub when it first needs them: for a computer with Loft Link, a server for sandboxes, or an SSH host that runs macOS or Windows. If its server can't reach GitHub, do one of these:

- **Put them there by hand.** This gets all of them, about 80 MB. Use the version that **Settings → Updates** shows, and copy the files into the folder `support` in Loft's data folder:

  ```sh
  from=https://github.com/tarik02-org/loft/releases/download/v<version>
  curl -fsSL $from/SHA256SUMS | grep -o 'loft-support-.*' | xargs -I{} curl -fsSLO $from/{}
  ```

  Before you update Loft, put those of the new version there. Loft checks each file and ignores one of another version.

- **Use a mirror.** Put all files of a release at an address that Loft reaches, and set it as the [channel for updates](updates.md#let-loft-update-itself). Loft then gets these programs there too.

If Loft can't get a program, it says which file is missing and where to put it. Everything else continues to work.

Loft Microsandbox also needs [a release of microsandbox](sandboxes.md), which has a mirror of its own.

## Set the password

The first start writes a link to the log. Open it and choose a password. If you don't use it, the next start writes a new one.

**If you forget the password**, this prints a link that sets a new one, while the server keeps running:

```sh
docker exec loft node resetPassword.mjs               # the image
LOFT_DATA_DIR=$HOME/loft-data ./loft reset-password   # the single file, with the same variables
```

The link is valid for an hour. A new password signs out all devices. Passkeys and API tokens remain, so remove those you don't know in **Settings → Sign-in**.

## Next

- [HTTPS](https.md), for other devices, passkeys and notifications
- [What to back up](backup.md)
- [All variables](configuration.md)
- [First steps](../guide/first-steps.md) in the app

## Health

`GET /api/health` needs no sign-in. It answers `200` when Loft is ready, and `503` when the database doesn't answer or the server is stopping. The image checks it every 30 seconds. [Several servers](configuration.md#without-the-database) lead their pages to each other by it.

## Stop it

When Loft is told to stop, no agent starts another step, and answers that models are writing get a minute to finish. So give it 90 seconds before it is killed: `--stop-timeout 90` in Docker, `stop_grace_period: 90s` in Compose, `TimeoutStopSec=90` in systemd, `terminationGracePeriodSeconds: 90` in Kubernetes.

| What is running                                                   | After the restart                                         |
| ----------------------------------------------------------------- | --------------------------------------------------------- |
| Commands in environments, scripts, subagents, questions to you    | continue                                                  |
| An answer that took longer                                        | is requested again                                        |
| Commands in the workspace, or on the server itself in a container | get the same minute, then they end, and the agent is told |
| Calls of MCP servers, and of plugins' tools that change something | get the same minute, then they end, and the agent is told |

If Loft is killed earlier or crashes, nothing is lost except the answer that was being written. Loft asks the agent once to go on, and the thread says so. If the server stops again before anything came of it, the thread waits for **Continue**.

`LOFT_STOP_PATIENCE` changes the minute. If you make it longer, change the 90 seconds, too. [An update](updates.md) waits for up to half an hour instead.
