# Environments

How Loft reaches the places where agents work, and who keeps a sandbox awake.

## The daemon

Loft puts Pi's daemon, `pi-env`, on every environment. On a server it is where Pi keeps its tools, and in a sandbox in `~/.local/share/loft`. It does files, commands and terminals, and nothing else. It is started by Loft, over SSH or whatever the environment offers, and has no port, no key and no idea of agents.

**`--token` is a delimiter, not a credential.** Pi's daemon prints `PI-ENV <token>` once so its client can skip what a login shell printed before it. Only SSH needs a random delimiter. On a stream of its own (a sandbox, Loft Link, a local daemon or `pi-env http`), the client uses the public `0` instead. The pnpm patch changes the client, not the daemon or how Loft Link signs in.

**Commands outlive the connection.** The daemon holds them, and Loft finds them again after a restart. That's why a command continues through an update of Loft.

The services above it, for files, terminals, programs and ports, are the same for all kinds: SSH, Loft Link, a sandbox, or Loft's own machine. Only `EnvironmentConnections` knows the difference.

**If its program is deleted**, a daemon continues, but starts no more terminals. The next command finds that, puts the program there again and connects anew (`EnvironmentConnections.renewed`). What runs over the connection before continues.

**SSH** is done by OpenSSH's `ssh`. An environment entered by hand can use an alias from the `~/.ssh/config` of Loft's user. One that follows an SSH host has a configuration of Loft's own. Keys never leave the server: an agent signs for them ([Credentials](credentials.md)). The host's key is confirmed by a person once.

## Shells

Agents write Bash, so a command that names no shell runs in it. `EnvironmentShells` finds the others, over the daemon and by itself, so it needs no new Loft Link: by `PATH` and `/etc/shells`, and on Windows by Git and `where.exe`. The catalog keeps what was found, as looking again would wake a sandbox. It is renewed where something begins on a new connection.

`shellStart.ts` has all that they differ in:

- **PowerShell** ends with 1 for whatever a program ended with, so Loft has it say the program's own code.
- **Windows** hands a program one line, which each takes apart in its own way. So the command goes along in a variable, and `cmd` starts the shell: it sets the console to UTF-8, and gives a command nothing to read.
- **`cmd`** takes only one line. It gets the command as a batch file in the temporary folder, which PowerShell writes and deletes after it. So a loop needs `%%i`, and a command that is killed leaves its file there.
- **Without Git's Bash**, a command runs in PowerShell, and its agent is told. What others speak with over pipes, such as an MCP server, still needs Bash.

The sandbox of Loft Link is around the daemon, and that of **Read only** stands before the shell. So no shell gets further than another. What Loft reads out of a command, such as whether it only looks, it reads only of shells that are like Bash (`readsLikeBash`). A command for another one counts as one that may have changed something.

**WSL** is left out. It is another system, with its own files, users and network. It would need a daemon inside of it, as an environment of its own.

## Ports

`EnvironmentPorts` connects to a port _from inside_ the environment, so also to its loopback. Browsers and portals use this. It wakes nothing and asks nobody: whoever calls it decides who may.

## Sandboxes

In the code, a **machine** is what a provider makes, behind an environment. People never see the word.

```mermaid
stateDiagram-v2
  [*] --> awake: created
  awake --> asleep: 15 minutes without activity or settled by hand or by outcome
  asleep --> awake: a command
  asleep --> archived: 3 days
  archived --> awake: a command, in a new machine
  archived --> [*]: 30 days
```

A sandbox also goes when its project is deleted for good, unless the person kept it. If a provider can keep nothing while a machine sleeps, it goes straight to the archive.

**Loft has the clock, not the provider.** A provider only does what it's told, so the same rules hold for each.

- **Settling by hand** lets a sandbox sleep early. After commit, `onSettle` stops background `bash` calls in the settled threads and their subagents. Then `restOnSettle` checks every project that has it, even through a single thread. All must be settled or have all their threads settled. A running terminal, an SSH visit, an open portal or a hold prevents early sleep. A server stopped during suspend is ended on wake. The idle timeout is unchanged.
- **Settling by outcome** asks `restOnSettle` for the same check, but doesn’t stop commands. `SettleMachinesLive` listens for changes and looks again at the next deadline. It remembers which outcomes it has handled so waking a sandbox doesn’t put it straight back to sleep.
- **Activity** is a running command, for four hours at most, a person typing, an open `loft ssh`, traffic through a portal or Aperture, or **Keep awake**. For a `bash` command started with both `background` and `silent`, only a turn in its project (up to the same limit) or terminal input or output counts. An open terminal in the app or a look isn't.
- **Who uses one** writes that into its row every 20 seconds. Two servers decide by that, and only one changes a machine at a time. The app isn't told: it asks again only while somebody reads when a sandbox goes to sleep (`useSleepTimes`).
- **Before a machine leaves**, the database says so. If a server dies halfway, the next one continues, and nobody finds a machine half asleep.
- **Before a machine sleeps**, Loft looks at the checkouts in it, for up to 30 seconds: [Settling](projects.md#settling). If that fails, it sleeps all the same.
- **An archive is read back and compared** before the machine is deleted.
- **A machine nobody knows** is left alone. It may belong to another Loft on a copy of the database.

`machineKeeper.ts` schedules machine changes, provider comparisons and disk checks on one clock. Checks due together share a first read, not a lock: a slow provider must not delay a wake. `machinePhase.ts` reads the row for each decision. Changes that could put a machine to sleep or archive it check the row again under lock.

**How many are awake** is decided in one place, `machineLimits.ts`, and `awakePlaces.ts` has its rules without any service. It counts under one lock in the database, so two servers of Loft never both take the last place.

- **A server's limits come with its provider** (`together`): a number of sandboxes, CPUs and memory. There is no second count: what a machine takes is its `spec`, and it counts from when it is wanted awake until it sleeps. Microsandbox keeps the numbers beside its other limits. Of a Linux server it asks for the memory as its program connects, and takes three quarters where a person said nothing (`allowance.ts`). On a Mac or a PC the program also refuses by itself (`admit`), by the same numbers.
- **Firm or not:** CPUs and memory that a person has entered hold for everybody. Past all else, a person can go with `anyway`, which the refusal `AtLimit` offers by saying what it `costs`. A call of an agent has `AskedBy`, and `anyway` does nothing there.
- **A share** (`machines.atOnce` of a zone or a project) counts the sandboxes of that place, with all projects inside it. Those of all places hold beside each other, unlike other settings, where the narrowest wins. So `awakeShares` has them apart.
- **The line:** who waits for room on a server keeps that server's room from those behind, or a large sandbox would wait forever behind small ones. Who waits for a share is in nobody's way. One that could never fit gets its turn, so that it's told so.
- **A larger size** of one that is awake goes by the same limits, for agents all of them and for a person the firm ones.

**Creating at the awake limit** leaves `create_environment` (or its script) as a [background call](harnesses.md). Each request has its own place in `machine_creations`, ordered together with `machine_waits`. `MachineTurnsLive.ts` signals just the call whose turn it is. It rechecks capacity under the count lock, creates once by thread and call ID and sends the name as its outcome. No retry by the agent or five-minute reservation is needed. A restart takes up the same call. Stopping it or settling by hand cancels the wait and marks a sandbox already starting for deletion.

**Other refusals are told later.** An agent that can't use an existing sandbox, or asks to create one while its server is away, gets the reason and a row in `machine_waits`. `MachineTurnsLive.ts` tells it once it can, by the same way as events, so nobody polls or sets a timer.

- **The first one refused comes first.** Its place is kept for five minutes. Until then, `checkLimit` refuses other agents, but never a person.
- **One is told every 15 seconds**, and the first one 15 seconds after a server is back. If all of them woke their sandboxes at once, the server would go down again.
- **Whoever asked the thread for something waits along**, also if they asked after it was refused: its agent does nothing before it has the sandbox. So it isn't asked whether it is done.
- **A thread has one such refusal**, the last that it was refused. The row goes when the agent gets it, is done or was stopped, or when the sandbox or the thread is gone.
- **After Loft starts**, work for a recently seen Microsandbox server waits for its first connection, at most 30 seconds from when the provider registry starts. Its program waits up to 20 seconds between attempts. A known outage, a reported problem or a refused protocol gets no grace. The wait is before dispatch: no command or edit is sent again.
- **A provider that is `away`** stays registered with the reason. Nothing but `destroy` is asked of it, and time stands still for its machines.

**What is asked of many** (`machineQueue.ts`) is noted at each machine as `queued`, so it survives a restart and nobody has to stay on the page. Three are taken at a time, as an archive starts the machine first. A place is free again once the machine is where it should be or has a problem, which the rounds then try again as always.

- **When its turn comes**, a machine is changed as if a person had asked only for this one, by the same rules. The change that begins it also takes it out of the queue, so nothing comes between. If that is refused, the reason stays in `queued`.
- **Whoever wakes a machine takes it out of the queue.** The person was told that it sleeps, and nobody has looked at the work that is new in it.
- **The app sends a request again** if the connection was lost before the answer. Each machine keeps the ID of the last request (`asked_by`), so it is asked once, also if it was woken since or Loft was restarted.
- **An update has a limit on what it may cost.** If the template changes again before the turn, nothing is made anew that wasn't said to be.

An archive has the folders of the machine's spec that are there, encrypted in parts of 8 MB. The bytes go through Loft, so the environment never gets a key to the storage.

**What the image has packs them** (`packFolder.sh`, `unpackFolder.sh`): `tar`, with `zstd` on all processors if it is there, or else `gzip` on one, which takes several times as long.

- **Nothing is written to the disk of the machine** but what is unpacked, as it may be full.
- **Loft asks for each 8 MB**, as the connection holds nobody back: with a slow storage, all of the archive would end up in Loft's memory. What comes beyond that fails the archive, as anything may run in a sandbox. On the way back, the machine says when it has taken as much.
- **An archive is whole** if `tar` and all after it ended well, something came of it, and each part could be read back. Only then the machine goes.
- **Its first bytes say what packed it**, also of those from before there was `zstd`. If the image has none by now, Loft unpacks that itself and hands on the plain `tar`.
- **How large it gets is known only at its end.** If Loft's own disk gets too full on the way, the rest is only counted, so that the machine isn't woken again before there is room for all of it.

**A template that follows a tag** has its image by the digest of the index, which is good for all processors, and beside it the tag of that build if the label `org.opencontainers.image.version` names one. `TemplateImagesLive.ts` asks for the digest alone, by `HEAD`, which Docker Hub counts as no download. What a registry has said is only in memory. If it doesn't answer or refuses the login, the list of updates says that, and not that there is nothing newer.

**To its template of now.** A machine keeps what its template said when it was made (`from_template`), so Loft can tell what the person changed of this one from what the template changed since (`templateUpdate.ts`). Folders change in place: they only say what the next archive takes. What can't change in place is made anew: the machine is archived as always, with its old and its new folders, and takes its new spec at the moment it is (`renewing`). So wherever a server stops, there's a whole machine or a whole archive.

**Room on a server's disk** is kept by `roomKeeper.ts`, once a minute, for a provider that says how much stays free (`keepsFree`). `makingRoom.ts` has the rules, without any service:

- **An archive takes room itself.** A sandbox that sleeps is [one file](#loft-microsandbox), with its disk and its memory. To wake it, all of that is unpacked beside the file, which goes only once the sandbox runs. So `fits` goes by the unpacked size (`toWake`) and asks for 5 GB more, while what an archive frees is what the file takes (`takes`). The step looks once more right before it wakes one.
- **One at a time.** The next one is chosen under the lock by which machines are counted, so two servers do it once. `rest` archives no machine that sleeps on a provider with too little room, or of which that isn't known yet (`isTight`). Else all whose time is over would wake at once.
- **None goes that would lose work.** A machine that sleeps can't be asked, so before that Loft writes down where each checkout with work of its own really is, and which of the machine's folders that is in (`LeftCheckout`). `makingRoom.ts` compares this with the folders that the archive would have now. What isn't known counts as lost. Once it is awake, `store` looks again before it packs. Archiving after days doesn't ask.
- **Two drives.** When `sandboxes` and `asleep` are on different drives, `vitals.disks` lists `sandboxes` first and `asleep` last: `roomOf` checks `asleep` for whether room is needed and how much was freed, and `sandboxes` for whether one fits to wake.
- **The queue of many machines** (`machineQueue.ts`) holds up sleeping archives and renews while `roomKeeper` is making room, and runs them one at a time when `roomKeeper` is stuck. Above the lower mark it does neither, whatever `making_room` says, if the largest few that sleep there fit together; `roomKeeper` never picks one that waits in the queue.
- **The room is known late** on some file systems, so nothing is decided for a minute after each.
- **Every three are looked at together.** If less than a quarter of what they took is free, more would go in vain for an hour. What others took meanwhile counts as made free, as people go on working and sandboxes fall asleep. Those whose time is over go on, one at a time.
- **What a server left** that was killed in the middle of an archive is removed before the next try, as it takes the room of that.
- **Before one is woken**, also when its time is over, a few bytes are written to the storage for archives. Waking it ends its programs, which would be for nothing if the storage is away.
- **Loft's own disk** keeps a reserve that only uploads and the database may use (`Blobs.hasRoom`). It is asked with 1 GB before one is woken, as nobody knows yet how large its archive is, or with the size of one that did not fit, and before each part.
- **Its programs end before `tar` runs** (`endPrograms`). They come back with the memory, and one that had little left would read the same from its disk again and again.
- **It is woken with its memory**, although all that runs in it ends. Going by the disk alone takes microsandbox as long, as it unpacks the whole file either way. And what was written in the last seconds may be only in the memory: a commit from then was broken without it.
- **One that fails sleeps on.** It isn't tried again and again as others are, as each try takes that much room.
- **Who may need one** is asked of `AtWork`. Machines know nothing of threads, so `threads/AtWorkLive.ts` says it.

What was done is in `making_room`, a row for each provider. `MakingRoom` reads it as `Idle` (finished), `Archiving` (including the wait for space to show up) or `Stuck` (nothing safe to try now). `RoomToldLive.ts` notifies once each time, and says for how long that holds: browsers close a notification that isn't in `notifications.told`.

The folders could be read without waking a sandbox, but that isn't just unpacking a file. Its disk is a chain of layers with an ext4 on them, whose journal may have to be replayed. It has only what differs from the image, so both have to be put together as OverlayFS does. And what programs had written but the kernel hadn't is only in the memory.

## Loft Microsandbox

The program in `crates/microsandbox` runs sandboxes on a person's server with [microsandbox](https://github.com/superradcompany/microsandbox). It calls Loft, so the server needs no open port.

- **It decides nothing:** `plugins/microsandbox/src/ProgramRpcs.ts` has everything Loft can ask.
- **Sleep is a file** with disk and memory. It is complete before the machine goes, and deleted only once the machine is back. So wherever something stops, one of the two exists. If the memory can't be saved, the machine is stopped and keeps its disk.
- **Before it sleeps, its system lets go of its caches** (`let_go` in `library.rs`), which are usually most of its memory: they hold what is on its disk anyway. Only whole free blocks of 2 MB are given back to the server, and only zeros are left out of the file, so the guest compacts its memory and gets ten seconds to give it back. If this fails, the machine sleeps with all of it. Not on a Mac or Windows, where memory that was given back may keep what was in it.
- **The file is compressed where its drive doesn't do that** (`compresses` in `src/system`): on ext4, XFS and APFS always, on NTFS unless the folder is marked as compressed, and on btrfs unless the mount or the folder says so. Everywhere else the file is a plain `tar`, also on ZFS: whether that compresses, only its own tools tell, and doing it twice costs seconds of processor time at each sleep. Microsandbox packs with Zstandard while it writes and unpacks while it reads, so nothing is there in both forms. It looks at the file itself for which one it is.
- **How much room it needs to wake** (`to_wake`) is the length of a plain file. Of a compressed one it is kept in `sizes/<name>`: microsandbox doesn't say it, so the program reads the file once before the machine goes, which also shows that it is whole. If a version from before has written `sizes/<name>` anew, it is counted at the start. Where the drives of `asleep` and `sandboxes` both compress, or are one that isn't known, what the file takes counts instead.
- **Folders** (`folders.rs`): `sandboxes`, `asleep` and `cache` can each be elsewhere, and everything else is in the program's home. `folders.json` has what a person chose, and `config.json` tells it to microsandbox. The commands pass them as variables, such as `LOFT_SANDBOXES`: a script that broke off then still runs nothing, which arguments after `main` would change.
- **They can be on different drives**, since microsandbox 0.8.7 writes and reads a machine that sleeps byte by byte. It links and clones files only within `sandboxes` and within `cache`. Look at that again with a newer version.
- **A folder elsewhere is only made when the server is added.** If it's missing later, its drive is away, and the program answers with an error. With an empty new folder in its place, Loft would take every sandbox for gone.
- **Of the drives in `vitals`**, the first is the one with `sandboxes`, and the last the one with `asleep`.
- **Sandboxes continue** while the program or Loft restarts. Without a connection, they are stopped after a while and keep their disks.
- **What the systems do differently** is in `src/system`: checks, the service, files of others. In the place of KVM and systemd, a Mac has Apple's hypervisor and launchd, and Windows the Hypervisor Platform and a task at sign-in. Only `msb` needs Apple's entitlement for the hypervisor, and comes signed with it. So this program is built on Linux, as Loft Link is.
- **At a Mac or a PC with Windows sits a person**, so all machines that are awake share a part of the computer. The program keeps to that itself, also if Loft counted wrong. Loft tells it what the person has set each time it connects, and [counts by the same numbers](#sandboxes) before it asks for a machine.
- **Guests allow memory overcommit** (`/proc/sys/vm/overcommit_memory` = `1`), written via microsandbox's guest agent when a machine starts, wakes, or restarts. Sandboxes have no swap, so Linux's default heuristic (`0`) otherwise rejects virtual-only RW arena reservations (WASM, V8, `oxc_allocator`) on 4 GB guests with `ENOMEM`.
- **Two faults of microsandbox on Windows** have a way around. At about every third start, the guest doesn't trust the processor's clock and takes one that stands still when idle. `tsc=reliable` prevents that, and the program checks each new machine's clock, in case a later version ignores it. Growing the disk of a running machine breaks it, so there it costs a restart.
- **Before Windows ends the session**, it asks each window. The program has a hidden one, and stops the machines when it's asked.
- **Before macOS ends the session**, it sends each process a signal. The program stops the machines when it gets one, unless another process holds the lock on the file `replacing`: then a newer version takes its place, and the machines go on. If a machine gets the signal first, it ends at once, and what its system hasn't written to the disk yet is lost.
- **Loft fetches `msb` and `libkrunfw`** from microsandbox's release, checks them, and passes them on. They aren't in Loft's own files, as `libkrunfw` contains a Linux kernel under the GPL.
- **Its version** is that of the Loft it was built with. A matching `PROTOCOL` alone does not guarantee [compatibility](releasing.md#compatibility).
- **Sizes change while a sandbox runs**, as each is started with room for all that its server has: empty places for processors and memory, which cost almost nothing. On Windows only for processors, as memory would be reserved at once. Below what it was started with, and for one from before, it's started anew. `sizes/<name>` says what each was started with, and what one that sleeps gets as it wakes.
- **What each takes of the disk** is said with each list: a few files per machine are asked for their size, and none is read.
- **Access to a private registry** is only in memory while the machine is made. Logins of the server's own user are never used.

It signs in and renews its key like [Loft Link](loft-link.md#how-it-calls).

## SSH hosts

`plugins/ssh` reaches servers where nothing may be installed. That's a different thing from an environment.

- **A terminal is `ssh` itself**, run by the daemon on Loft's own server. So it survives an update. Its configuration is in a folder that only Loft can read, and is deleted as soon as the last host has let it in.
- **Files and agents' commands** use a second connection in Loft's process, with `ssh2`. It can't ask anybody anything, so hosts that want a code only have a terminal.
- **An upload** goes to a file beside the target, which gets its name when everything is there.

## `loft ssh`

The program on a person's computer opens a WebSocket to Loft, and Loft starts `loft ssh serve` in the environment, over the daemon's plain pipes. So nothing listens on a port, and no key is needed: Loft already knows who it is. The program is copied there once for each version (`BroughtProgram`), and unused ones are removed after a week.

In a sandbox it stays beside `pi-env` in `~/.local/share/loft`, so clearing caches leaves both programs in place. It also listens on the sockets by which commands [sign with keys](credentials.md#the-way-to-the-socket) that stay on the server. Loft itself is connected to it then.

## How they are doing

`vitals` measures processor, memory and disks every five seconds while somebody looks at the page, and otherwise every three minutes. A script prints what the system itself says. Nothing is installed, nothing is woken, and nothing is stored: for history, use a monitoring system.
