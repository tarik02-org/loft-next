# Releasing

What is published, how a version comes about, and how it is signed.

## What is published

| Tag of the image                                 | Made by                                      | Workflow       |
| ------------------------------------------------ | -------------------------------------------- | -------------- |
| `:nightly`, `:<version>-nightly.<date>.<commit>` | changes to `master`, every three hours       | `nightly.yml`  |
| `:pr-<number>`                                   | a pull request with the label `preview`      | `preview.yml`  |
| `:deployed`                                      | a person, for the nightly that is rolled out | `deployed.yml` |

Each nightly is a prerelease with a tag such as `v0.1.0-nightly.20261231.226bfe8`. Its notes begin with what people download, and have the changes below. The app leaves the first part out.

| File                                             | What it is                                                    |
| ------------------------------------------------ | ------------------------------------------------------------- |
| `loft-desktop-<system>-<machine>`                | the desktop app                                               |
| `loft-server-<system>-<machine>`                 | the single file                                               |
| `loft-update-<version>.zip`, `bundle.json`       | the bundle, and what a Loft that updates itself reads first   |
| `loft-update-desktop-<system>-<machine>.json`    | the same of the desktop app: its version, build time and hash |
| `loft-support-<program>-<system>-<machine>.gz`   | a [program for another system](#programs-for-other-systems)   |
| `claude-<version>.loft`                          | Claude Agent                                                  |
| `loft-docs.tar.gz`                               | the documentation                                             |
| `SHA256SUMS`, and `.sig` of it and `bundle.json` | checksums of all files, and [signatures](#signatures)         |

`domain/src/ReleaseFiles.ts` has the names, with `linux`, `macos`, `windows` and `x64`, `arm64`. Only the single files for Linux say `x86_64` and `aarch64`, so that the command in [Install](../server/install.md#run-the-single-file) can make the name from `uname -sm`. Never rename `bundle.json`: it's the one name that every older Loft looks for, and it says what the bundle is called. GitHub lists files by name, so what Loft gets for itself should come after `loft-server`.

Only the newest 12 nightlies stay. `prune-nightlies` deletes older releases and their tags, and old images with their manifests. Try it with `--dry-run`. To keep an image that is in use, give it the tag `deployed`:

```sh
gh workflow run deployed.yml -f version=<version>
```

### How a nightly comes about

1. `nightly.yml` runs every three hours and by hand (`gh workflow run nightly.yml --ref master`). If there are no commits since the newest published nightly, it stops. Otherwise it starts the builds, and runs `ci.yml` beside them unless **passed** already succeeded on that commit.
2. `server.yml` makes and starts the bundle. `programs.yml` builds and signs the programs for computers and sandbox servers if they aren't in the cache. `image.yml` makes the image from the bundle for each kind of machine, and `files.yml` makes the single files, documentation and desktop packages. Each desktop package takes its server from the archive for that system.
3. Once all pass, `publish.yml` signs the files and uploads them to a draft with the changes since the previous nightly. It tags the image and publishes the draft. The Nightly channel chooses by publication time, not by the order of commit hashes on the same day. It checks the signature and the build time in `bundle.json` before updating a signed Loft.

### How an Edge build comes about

`edge.yml` starts when `ci.yml` has ended for a push to `master`. It makes only what a Loft that updates itself needs:

1. `plan-edge` takes the newest commit of `master` whose **passed** succeeded, whichever push woke it. So of several pushes in a row only the last is built, and after a failed build the next push tries again. It stops if the channel already has that commit.
2. `server.yml` makes and starts the bundle of that commit, as for a nightly. `programs.yml` mostly finds its programs in the cache.
3. `sign-release` signs it, and `publish-edge` uploads what isn't there yet.

All builds are in **one prerelease with the tag `edge`**, so the list of releases has one entry for them, and watchers get one mail, not one per merge. It is never "Latest". The tag stays where it was made.

| File                                      | What it is                                               |
| ----------------------------------------- | -------------------------------------------------------- |
| `bundle-<version>.json`, and `.sig` of it | what `bundle.json` is for a nightly                      |
| `loft-update-<version>.zip`               | the bundle                                               |
| `loft-support-<program>-…-<hash>.gz`      | a program, named by its content, so that builds share it |

**The title of the prerelease is the newest version**, and Loft begins there. It changes last, when all files are up, so nobody gets half of a build. Nothing is ever replaced, so an update that has begun still finds its files. The newest 12 builds stay, and the newest 12 of each program.

### Try a pull request

Give it the label `preview`. Then it has an image and a prerelease `pr-<number>` with all files, and a comment says how to start them. Each push renews them, and they go once it's closed or loses the label. They aren't signed, as only `master` has the key, so no Loft updates itself to one. Pull requests from forks have none.

## Versions and changelogs

[Changesets](https://github.com/changesets/changesets) keeps them. Four things have a version: Loft (`@loft/server`), Claude Agent, the program `loft` (`@loft/cli`), and the desktop app. The program's version moves only when `crates/` changes.

**Until the first release**, no pull request touches `.changeset`. It has a draft for each part, which also says that a release waits. Whoever makes that release writes them anew from the documentation.

**After that**, each pull request that people notice brings a file of its own: `pnpm changeset` asks what they will notice, and writes it.

## Compatibility

[Compatibility](../server/compatibility.md) has the rules, as people read them. This is what they ask of a change.

**While there are only nightlies**, the web app, desktop shell, programs in `crates` and launcher support only the current contract. Build nothing for older ones yet. The database is the exception: every published nightly and Edge build [updates directly](database.md#migrations), and saved work stays readable, including history and local drafts.

**From the first stable release:**

- **A patch** breaks no protocol, leaves the numbers of protocols and `CONTRACT_VERSION` alone, and takes nothing away from the database. An older patch has to work with everything it writes.
- **An update works from any patch** of the previous minor version, not only from the last. Rows that an even older one wrote can still be there.
- **Loft speaks the protocol of the previous minor version too**, with Loft Link, the sandbox server program and the launcher. Those have to work only with their own minor version of Loft and the next, except for the Loft Link that the desktop app brings.
- **The desktop shell, with its Loft Link, and native apps** work with Loft one minor version away in both directions, as an app store may update an app before its person updates Loft. So either side can lack what the other has.
- **The web app** needs nothing of that. An older page [reloads](web-app.md#an-update-while-the-page-is-open).

Keep any translation at the boundary, out of business logic.

### Before the first stable release

The rules need this, and it doesn't exist yet:

- **Refuse to skip a minor version**, before any migration runs. `Database.ts` runs whatever is missing, and the database doesn't say which version wrote it.
- **Offer the next minor version, not the newest.** The Stable channel takes GitHub's latest release (`updates/releases.ts`), and `UpdatesLive.ts` only compares when it was built. So it would skip a minor version, and offer a late patch of 0.2 to 0.3.
- **Accept the previous protocol.** `computerCalls.ts` for Loft Link and `ServersLive.ts` of Microsandbox want exactly the current number, so the first change would cut off every older program. So does `ThisComputer.tsx` of the web app with the Loft Link that the desktop app brings, which can even be newer than Loft.
- **Warn before an update to the next minor version** if a connected program is too old for it. Loft Link has version numbers of its own, so nothing says yet which minor version one belongs to.
- **Test versions against each other**: updates from the first and the last patch of the previous minor version, and older programs and apps with a newer Loft and the other way round. `frozenMigrations.test.ts` starts from early migrations, not from the tables of a release, and CI only runs parts of the same commit together.

## Make a release

There is none yet, and no workflow for it: only nightlies are published. What it needs is in `packages/ci`: `release-title`, `tag-release` and `publish-release`.

## The bundle

`pnpm bundle` puts everything into `packages/server/dist/loft`. It needs only Node.js, and is the same for all systems. The image is this folder.

| In it                                 |                                                                |
| ------------------------------------- | -------------------------------------------------------------- |
| `server`                              | all JavaScript, with a launcher, and Loft's plugins as files   |
| `server/shared`                       | the modules that plugins share with the server                 |
| `web`                                 | the app, and [the documentation](web-app.md#the-documentation) |
| `plugins`                             | plugins that come along, turned off                            |
| `link`                                | [programs for other machines](#programs-for-other-systems)     |
| `bin`, `vendor`, `node_modules`       | what packages look for in a fixed place                        |
| `about.json`                          | version, commit and migrations                                 |
| `LICENSE`, `THIRD_PARTY_NOTICES.json` | Loft's terms, and those of everything in it                    |

### Programs for other systems

Loft puts programs on other machines: Loft Link, Loft Microsandbox and Pi's daemon, each for several systems. Most servers need two or three of them, so a release has them as files of their own:

| Where                     | What is in it                                                                        |
| ------------------------- | ------------------------------------------------------------------------------------ |
| The bundle, so everything | Pi's daemon for Linux, as almost every sandbox and server needs it. All `.sig` files |
| A single file, the image  | besides, Loft Link's program and Pi's daemon for the system that it runs on          |
| `loft-support-…`          | all others, which `SUPPORT` in `domain/src/ReleaseFiles.ts` names                    |

- **`link/support.json`** in the bundle has the release, and the hash of each file. As the signature of `bundle.json` and `SHA256SUMS` cover the bundle, they cover these hashes too. Nothing is unpacked before its hash was compared.
- **`SupportPrograms`** gets them with `makeDownload`, as plugins get theirs, and keeps them in `support/ready` of the data folder by their hashes. So a program that hasn't changed isn't downloaded again with the next version.
- **When:** as soon as a computer or sandbox server connects, or else with the first use. Before an update starts the next version, `prepare` gets for that one all that this version has downloaded or used. If that fails, the update doesn't go on.
- **Cleaned up** a day after the last server that has them in its `support.json`, so the version before finds its own if it comes back.
- **Without `LOFT_RELEASE`**, as `pnpm bundle` runs on your computer, nothing is taken out and nothing is downloaded. Only `server.yml` sets it, for Edge to `edge`.

### Single files

`pnpm binaries` makes the single files from it, all on Linux: Node.js for the other system comes from nodejs.org. They unpack themselves at the first start, since threads and WebAssembly have to be files. The one for Macs is signed without a certificate, as Macs with Apple silicon start nothing without a signature.

**Settings → Licenses** shows the terms of everything in the bundle, and of plugins that were added. The bundle and the single files also have them as Markdown. Node.js, the programs in Rust and the desktop app are included, each with a list of its own. If the local Node.js installation omits its license file, the build links to the license for that version instead. How a new one gets there: [Add a dependency](development.md#add-a-dependency).

## The launcher

`server/launcher.mjs` starts the server as a process of its own and holds the port. So one version can hand it to the next.

Another version is a bundle in `versions/<version>` of the data folder. The launcher starts it beside the old one, or after it with PGlite. Once it's well, the old one finishes its work and ends. If the new one isn't well within two minutes, or ends within ten, the last good version continues, and `failed.json` says why. `chosen.json` remembers the choice, until the image or file itself is another one. The folder of a version stays until its server has ended, which may be half an hour later: it still reads from there, such as QuickJS for each script.

After `GiveOver`, the old server has half an hour for agents and thirty seconds to close. If it still runs, the launcher sends `SIGTERM` and, ten seconds later, `SIGKILL`. Thread leases that the server couldn't give back expire within thirty seconds of the last renewal.

### On somebody's own computer

`loft service` of the single file installs it for its user: LaunchAgent, `systemd --user`, or a scheduled task. What they start is the copy in `bin`, never the one in the app. Three things are different there, all by `LOFT_SERVICE_DIR`, which only that service sets:

- **The launcher answers questions** on a socket in the folder (on Windows a pipe): which version runs, take this version, stop. `service/control.ts` has them. Windows has no other way to stop it without cutting off agents.
- **The newest version stays.** Elsewhere, whoever changes the image or file has chosen that, even if it is older. Here an app may bring any file, so the launcher compares when both were built. A version on trial that was well when the computer was turned off is kept too.
- **The program in `bin` follows.** An app with a newer server unpacks it into `coming` and asks the launcher to take it, so it has the same trial and way back as an update by Loft itself. Only when it has lasted does its file replace the one in `bin`.

So the launcher alone decides which version runs, whoever has brought it.

### Plugins and versions

A plugin's code is unpacked beside a link `node_modules` that leads to `server/shared`. So Node finds the shared modules by its own rules. In the app, an import map does the same.

## Builds of agents

In **developer mode**, an agent can replace the running Loft with a build of its own (`run_build`), or add a plugin (`add_plugin`). The person is asked on every level, as a server knows all secrets. Only a rule that names the tool changes that. Turning the mode on needs the password or a passkey. **Back** returns to the published version.

A build that only changes the app is shown without a restart, if it makes the same requests. If it stays blank, open `/back`.

At each start, such a build creates the tables of all migrations that ran once more, in a separate schema, and compares them. If they differ, because it changed an old migration, it doesn't start.

## Signatures

Everything that is released is signed with one Ed25519 key, in the format of `ssh-keygen -Y sign`. The public half is in `LOFT_KEYS` in `domain/src/Signed.ts`, and in `crates/cli/protocol/keys.json`.

| Signed                       | Checked by                                                           |
| ---------------------------- | -------------------------------------------------------------------- |
| `bundle.json`, also of Edge  | Loft, before it installs a version                                   |
| `loft-update-desktop-….json` | nobody yet, and later the desktop app, before it installs a version  |
| files of plugins             | Loft                                                                 |
| the program `loft`           | each computer                                                        |
| `SHA256SUMS`                 | [whoever checks a download](../server/install.md#check-the-download) |

Signing comes once everything is built and tested, by `publish.yml` and `edge.yml`. Only the programs for computers are signed earlier, as their signatures go into the bundle. All of it runs at GitHub, not on our own runners, where other jobs could read the key. The key is in the environment `signing`, which only `master` can use, and in the owner's vault. A signature means that something came through CI. It doesn't mean that it is good.

A workflow that calls `publish.yml` or `programs.yml` needs `secrets: inherit`. Otherwise the key is silently empty.

### The certificate of the app for Macs

macOS remembers what a person has allowed an app, such as the microphone, by who signed it. Without a certificate that is the hash of the app, so each version would be asked about again. `publish.yml` signs the app again with a certificate that Loft has made itself, if the environment `signing` has one: `LOFT_MAC_CERTIFICATE`, the private key and the certificate as PEM. Everywhere else, also in previews and forks, the app has none.

Apple doesn't know this certificate, so it changes nothing about the first start. Nobody has to trust it either: whether an update is from Loft says the Ed25519 key.

- **To make one**, for 20 years, on a disk in memory as for [a new key](#if-the-key-is-stolen):

  ```sh
  openssl req -x509 -newkey rsa:3072 -sha256 -days 7300 -nodes -keyout key.pem -out certificate.pem \
    -subj "/CN=Loft" -addext "basicConstraints=critical,CA:false" \
    -addext "keyUsage=critical,digitalSignature" -addext "extendedKeyUsage=critical,codeSigning"
  cat key.pem certificate.pem > loft-mac.pem
  gh secret set LOFT_MAC_CERTIFICATE --env signing --repo tarik02-org/loft < loft-mac.pem
  ```

  Keep `loft-mac.pem` in the vault.

- **If it's lost or stolen**, make a new one. People are asked for the microphone once more, and nothing else happens. With a stolen one, somebody can make an app that macOS takes for Loft, but only on a Mac where its person starts that app.

### If the key is lost

Copy it from the vault to GitHub again. The next nightly fails if it is not the one that Loft knows:

```sh
pbpaste | gh secret set LOFT_SIGNING_KEY --env signing --repo tarik02-org/loft
```

If it isn't in the vault either, treat it as stolen.

### If the key is stolen

Whoever has it can sign a "newer version" of Loft.

1. Set **Settings → Updates** to **Off** in every Loft that runs.
2. Make a new key on a disk in memory, and give it to GitHub and the vault:

   ```sh
   disk=$(hdiutil attach -nomount ram://8192 | awk '{print $1}')
   diskutil erasevolume HFS+ LoftKey "$disk"
   ssh-keygen -q -t ed25519 -N "" -C loft -f /Volumes/LoftKey/loft
   gh secret set LOFT_SIGNING_KEY --env signing --repo tarik02-org/loft < /Volumes/LoftKey/loft
   pbcopy < /Volumes/LoftKey/loft    # into the vault, then copy something else
   cat /Volumes/LoftKey/loft.pub
   diskutil eject "$disk"
   ```

3. Replace the key in `LOFT_KEYS`, in `crates/cli/protocol/keys.json`, and in [Install](../server/install.md#check-the-download).
4. Update every Loft by hand once, with the image or file of the next nightly. The running ones know only the old key and refuse it.
5. Run `loft update` on every computer with Loft Link, for the same reason.

If the environment has to be made again:

```sh
gh api -X PUT repos/tarik02-org/loft/environments/signing --input - <<< '{"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}}'
gh api -X POST repos/tarik02-org/loft/environments/signing/deployment-branch-policies -f name=master -f type=branch
```
