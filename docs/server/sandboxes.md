# Sandboxes and the server itself

Agents need somewhere to run commands. As whoever runs the server, you can offer two places besides [your servers and computers](../guide/environments.md): sandboxes, and the machine that Loft runs on.

## A server for sandboxes

Sandboxes are small virtual machines, made with [microsandbox](https://github.com/superradcompany/microsandbox). They run on a Linux server, on [a Mac](#on-a-mac), or on [a computer with Windows](#on-a-computer-with-windows).

A Linux server needs

- KVM: `/dev/kvm` exists, and your user may use it. On most systems that means being in the group `kvm`,
- glibc 2.28 or newer, and systemd,
- enough memory for the sandboxes that are awake at the same time.

It can be the machine Loft runs on, but not Loft's own container. It doesn't have to be reachable from Loft: the server calls Loft.

**Add it** on the page **Environments**, under **Sandbox providers**. There are two ways:

- **On an environment you have**, over SSH: choose it. Loft checks that it has what's needed, says what's missing, and runs the command itself. It never uses `sudo` and changes no groups. Agents in that environment run as the same user as the sandboxes, so they can get at them. If the program would stop when that user signs out, the dialog shows the command that prevents it, for an administrator.
- **On another server**, or a computer with Loft Link, whose rules don't allow this: run the command it shows as the user who will own the sandboxes, not as root. The command works once and for ten minutes.

This installs a small program, Loft Microsandbox, as a service of this user, in `~/.loft-microsandbox` or in [folders that you choose](#choose-its-folders). Loft downloads microsandbox itself, checks it, and passes it on. In a network without internet access, set **Download from** on the plugin's page in **Settings → Plugins** to a mirror.

### Choose its folders

Open **Advanced** in the dialog before you add the server. This works on Linux, a Mac and Windows, and also where Loft runs the command itself. What has an empty field goes into **Folder**, and that is `~/.loft-microsandbox` if you leave it empty.

| Field                  |                                                                                                           |
| ---------------------- | --------------------------------------------------------------------------------------------------------- |
| **Folder**             | everything that has no folder of its own: the program, microsandbox, the database and the keys            |
| **Sandboxes**          | the disks of sandboxes that are awake or stopped, best on a fast drive                                    |
| **Sleeping sandboxes** | a file for each, with its disk and memory. This is usually the largest part, and may be on a slower drive |
| **Images**             | what sandboxes are made from                                                                              |

- **Give full paths**, such as `/tank/sandboxes` or `G:\Loft`. The user of the server has to be allowed to write there. In each, Loft makes a folder of its own that nobody else can open. Two servers can't share one, so give each its own on a network drive.
- **They can be on different drives.** Going to sleep and waking copy the sandbox anyway, so that costs no more room or time than on one drive.
- **They stay for good:** updates and restarts keep them, and removing the server deletes what is in them. To choose others, remove the server and add it again.
- **The path of Folder must be short**: up to 49 characters on Linux, 45 on a Mac and 111 on Windows.
- **If the drive of one of the last three is missing**, as when it isn't mounted yet after a restart, the server's row says which folder isn't there. No sandbox on it is taken for gone, and all go on once it is back.

Archives aren't on this server. They go to the [storage](files.md) that you choose in **Settings → Storage**.

### On a Mac

Your own Mac can run sandboxes while you work at it. It needs Apple silicon, and nothing has to be installed or turned on first. Run the same command as on a Linux server, in the Terminal.

**It starts when you sign in**, and ends when you sign out. It calls Loft itself, so nothing has to reach the Mac.

**Your own programs go first.** Sandboxes run at a lower priority. Those that are awake have at most half of the Mac's CPUs and memory together, and no new one is created when less than 20 GB of the disk are free. Change that under **Limits…** in the menu of the server's row.

**When the Mac shuts down, restarts or you sign out**, the sandboxes are stopped. Their files stay, but programs in them end, and what was written in the last few seconds may be lost. They start again when an agent needs them.

A few things are different from Linux:

- **Images have to be made for arm64.** One that is there only for x86 doesn't start.
- A sandbox keeps the memory it has once used until it sleeps or stops.

### On a computer with Windows

Your own PC can run sandboxes while you work at it. It needs

- Windows 11 on x64,
- the Windows Hypervisor Platform. If it's off, the command says so, and shows what an administrator has to run once to turn it on. Windows then wants a restart.

Run the command for PowerShell from the same dialog, not as an administrator. If your user's drive has little room, choose [another folder](#choose-its-folders) first: `G:\Loft`, for example. Only you, the system and administrators can open it.

**It starts when you sign in to Windows**, and ends when you sign out. It calls Loft itself, so nothing has to reach the PC.

**Your own programs go first.** Sandboxes run at a lower priority, for the processor and the disk. Those that are awake have at most half of the PC's CPUs and memory together, and no new one is created when less than 20 GB of the drive are free. Change that under **Limits…** in the menu of the server's row. If there isn't enough left, no other sandbox wakes up until one goes to sleep.

**When Windows shuts down, restarts or you sign out**, the sandboxes are stopped first. Their files stay, but programs in them end. They start again when an agent needs them. If the PC loses power, what wasn't written to the disk yet is lost.

A few things are different from Linux:

- Windows reserves all of a sandbox's memory when it starts, even if the sandbox uses little. So more memory for a sandbox means a restart.
- A larger disk means a restart, too.

## When sandboxes sleep

When you settle a project or its last open thread, Loft stops background commands in the settled threads, then puts unused sandboxes to sleep without waiting for the idle timeout. It skips any that another open project still uses, that have a running command, terminal, SSH visit or open portal, or that you keep awake.

A sandbox that sleeps is one file with its disk and memory. The server compresses that file, unless its disk does so by itself, as ZFS usually does. It takes more room again once it wakes.

When a project settles automatically because its work is done, the same unused sandboxes go to sleep. Only settling by hand stops background commands. Settling after days of inactivity doesn’t change when a sandbox sleeps.

An open portal alone doesn't keep a sandbox awake past the idle timeout. [Opening its page](../guide/browsers.md#show-a-page-to-others) wakes it again, unless everybody can see it. To leave a preview available, choose **Keep awake** in the sandbox's menu. Traffic through it or Aperture counts as activity. So does a running command, except for a server or watcher started with both `background: true` and `silent: true`. That keeps the sandbox awake only while an agent in its project works (up to the command limit) or its terminal reads or writes.

## Templates

A template says what a sandbox is made from. Create one on the page **Environments**:

| Field                   |                                                                 |
| ----------------------- | --------------------------------------------------------------- |
| **Image**               | any container image with `bash`, `tar` and `gzip`               |
| **CPU**, **Memory, GB** | for each sandbox                                                |
| **Disk, GB**            | the largest it can get; only what is written takes room         |
| **Setup script**        | runs in every new sandbox, and in one restored from the archive |
| **Folders to archive**  | all that is kept when a sandbox is archived                     |
| **Own times**           | when it sleeps, and when it is archived and deleted             |

Sandboxes that exist stay as they are when you change a template. [Update them one by one](../guide/environments.md#sandboxes).

### Follow a tag

A tag such as `nightly` or `26-trixie` moves to a newer image now and then. Turn on **Follow** below the image, and Loft keeps the template at the image that the tag means now, by its digest. So all sandboxes from it are the same, and it shows which build that is.

Loft asks the registry every six hours. A newer image is then in **Settings → Updates**, and **Update** puts it into the template. With **Install automatically** for **Sandbox templates**, Loft does that itself. Sandboxes that exist stay as they are.

To go back to an older image, turn **Follow** off and enter its tag.

### Private registries

For an image in a private registry, add a login to the [keychain](../guide/keychain.md) with the registry as its site, such as `ghcr.io`.

## How many are awake

Each server has its own limits, so one that is full keeps nobody from another. What counts is the memory that its sandboxes were given, not what they use at the moment.

Without a number of yours, sandboxes on a Linux server can be awake as long as they have at most three quarters of its memory together, and at least 2 GB stay free for Loft and other programs:

| Memory of the server | For sandboxes | That is, with 4 GB each |
| -------------------- | ------------- | ----------------------- |
| **128 GB**           | 96 GB         | 24                      |
| **32 GB**            | 24 GB         | 6                       |
| **8 GB**             | 6 GB          | 1                       |

A single sandbox may have more than that while no other one is awake there.

To change this, open the menu of the server's row under **Sandbox providers** and choose **Limits…**. Under **All sandboxes together**, enter how many can be awake, or how much CPU and memory they can have. Those that are awake stay awake.

- **CPU and memory that you enter** hold for everybody.
- **The number of sandboxes**, and the memory where that field is empty, hold for agents. [You can go past them](../guide/environments.md#sandboxes).
- **On a Mac or a computer with Windows**, half of the CPUs and memory hold for everybody where you enter nothing.

An agent can't make a sandbox that is awake larger than these limits allow either.

## Limits of a server

A sandbox can have all the processors and memory its server has. To allow less, open the menu of the server's row under **Sandbox providers** and choose **Limits…**. An empty field means no limit but the server's own.

The limits hold for templates, for new sandboxes, and when somebody changes a size. A sandbox that already has more keeps it.

**Before the disk is full**, Loft archives sandboxes there that are asleep, one after another, until there is enough room again. The one that wasn't used for longest goes first, and those with work that isn't committed or pushed go last. If such work is in a folder that isn't among the **Folders to archive**, the sandbox isn't taken at all. The same goes for a repository there without a remote, and for one that Loft couldn't check. It also never takes one that is awake, that you **keep for good**, or that is never to be archived. And it leaves out those of a project where an agent works, or continues by itself within hours.

By default, that starts when less than a twentieth of the disk is free, but at least 25 GB and at most 50 GB, and stops at one and a half times as much. On a disk under 125 GB, it starts at a fifth. **Limits…** has both numbers, and turns it off.

To archive a sandbox, Loft has to wake it, and for a moment that takes about as much room again as the sandbox has, or several times that where [its file is compressed](#when-sandboxes-sleep). So it takes only one that fits, and never two at once. Those whose time is over wait for their turn then, and those that you keep or need soon until there is room again. Those that you archive yourself wait while Loft makes room, or go one at a time, until there is enough room to wake a few together.

The server's row says when Loft makes room, and when it needs you. You're also notified, once:

- for half an hour, nothing was left that may go, or that fits into the room there is. If all that is left would lose work, the notification says how many sandboxes that are,
- three sandboxes were archived, and there is hardly more room than before. Something else fills the disk, or keeps what was deleted, as snapshots of ZFS do. Loft tries again after an hour. Until then, only those whose time is over go on into the archive,
- sandboxes couldn't be archived, for example because the storage for archives is full. They sleep on, and Loft tries again after an hour.

Archives in the data folder of Loft's own server leave a tenth of its disk free, at most 5 GB. When only 1 GB more is left than that, Loft archives nothing until you [add an S3 bucket](files.md) and use it for new files, or make that disk larger.

The program on the server has to be of this version or newer.

On a Mac or a computer with Windows, the same dialog also says how much of the disk all sandboxes may have together. When the drive or that share is almost full, the server's row says so.

## Update or remove a server

Update the program after Loft itself: [which versions work together](compatibility.md). **Settings → Updates** says when there is a newer one, and **Update** installs it. If the new one doesn't start, or can't connect within a minute, the one before is back, and the row says why. Sandboxes and the commands in them keep running meanwhile.

An older program that can't do that yet, or one that Loft has no signature for, has the command to run on the server there instead.

**Turn off**, in the menu of its row, leaves everything there as it is. Sandboxes don't age while their server is off or away. The row says since when a server hasn't answered. Agents that need it are woken one after another once it's back.

**Remove…** deletes the program and all its data on the server, so delete its sandboxes first. If the server is away, the program stays there. Then run it there with `remove`, which also deletes every sandbox. The command that installed it has printed how.

## Agents on the server itself

This is on for [Loft on your own computer](install.md#on-your-own-computer), and off everywhere else. Set `LOFT_LOCAL_ENVIRONMENT=true`, and agents can work on the machine or in the container that Loft runs in. It appears as the environment `local`.

**Only do this if you'd give agents everything Loft has.** What runs there can read Loft's variables, its database and `secrets.key`.

In the container, commands run as the user `node`, without root, with Bash, Git, SSH, curl and Node.js. For more, build an image `FROM` Loft's. Only `/home/node` is kept when the container is replaced, and commands end when Loft restarts.

To use the machine that runs the container, add it as a server over SSH instead.
