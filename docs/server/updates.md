# Updates

**Settings → Updates** lists everything Loft works with that has a newer version: Loft itself, plugins, imported skills, Loft Link on your computers, the program on your servers for sandboxes, [templates that follow a tag](sandboxes.md#follow-a-tag), and the harnesses that Loft has installed for your providers. Press **Update** for one, or **Update all**.

- **What's new** opens the release notes where the update comes with them. Use **View release** to open the release page when there is one.
- **An update waits** until no agent would lose something by it, and the row says so. **Update now** doesn't wait.
- **Update all** leaves out what you have to look at first, such as a plugin whose publisher you don't trust yet. It also skips manual-only items, skills and untested harnesses. Loft comes last.
- **A harness** such as Claude Code comes in the version that Loft was tested with. Only choose **Install automatically** if you want to take versions that haven't been tested with Loft. If it doesn't start or answer there, the version before stays. Yours is kept until Loft brings an even newer one. One from a repository of your choice is updated from its releases in the same way.
- **For each kind** you choose what happens: **Off**, **Notify me** (the default) or **Install automatically**. A dot at Settings tells you about the kinds on **Notify me**. A plugin can also have a setting of its own, in its menu.

If Loft can't update a program from there, the row has the command to run.

## Wait before automatic updates

Loft waits **3 days** from publication by default. Change **Minimum release age** in **Settings → Updates**, or enter **0** for no wait. **Update now** skips this wait for one version. If agents are still working, you can let them finish.

- **Add exception** for one harness, plugin, imported skill or Loft. Choose **Manual only** to keep its version, **No wait** or **Custom wait**. Changing the wait doesn't turn automatic updates on. Open an exception and choose **Use default** to remove it.
- Loft checks the age of the **newest** release. If a channel such as Nightly or Edge publishes more often than the wait, it may never catch up. Choose **No wait** for Loft to follow it closely.
- Updates marked as security fixes skip the wait but not **Manual only**. Releases without a date also skip the wait. Git and MCP skills have no publication date: only turn on automatic updates for skills if you trust their sources. A skill with warnings still needs your review.

## While there are only nightlies

The **Nightly** channel follows the newest published nightly in [Releases](https://github.com/tarik02-org/loft/releases). It needs no GitHub token. If your installation still looks for the single tag `nightly`, [update by hand](#update-by-hand) once with a new image or [single file](install.md#run-the-single-file).

You can go straight to the newest nightly, even after missing several, but [without guarantees](compatibility.md#nightlies). [Back up](backup.md) first, including the key that opens your files and credentials. If the startup transaction fails, its changes roll back. Restarting an older version does **not** undo a conversion that already committed.

Going back to an older nightly works for as long as no newer one has taken anything away from the database. Then the older one says so and doesn't start. Nightlies from before 29 December 2026 don't work with a converted database at all.

### Edge

The **Edge** channel has each change to Loft minutes after it's merged and its tests have passed. Choose it under **Settings → Updates**. Several changes in a row may come as one version. It has the same guarantees as Nightly, which are [none](compatibility.md#nightlies), and nobody has run an Edge version for hours before you.

- **Only Loft's own update** comes this way, with the programs it needs for your computers and sandbox servers. It works the same in a container, from a single file and with the desktop app. Images, single files and the desktop app itself are made only for nightlies.
- **Loft has to reach GitHub.** For a [mirror or files put there by hand](install.md#without-the-internet), use a nightly.
- **If you go back to Nightly**, you keep the version you have until there is a nightly with newer changes.

## When there are stable releases

Go from one minor version to the next without skipping any, and update Loft before the programs that connect to it. [Compatibility](compatibility.md#update-to-the-next-minor-version) has the steps with an example, and says which versions work together.

## Let Loft update itself

Loft looks for a newer version every five minutes, and at once when you press **Check**, which also works with **Off**. When it installs one of itself, the new server starts beside the old one and takes over between two steps of each agent. With the built-in database, the old one has to stop first, so Loft is away for some seconds. Its row says which step it is at, and at which one it failed.

- **The channel** is **Stable**, **Nightly**, [**Edge**](#edge), or an address of your own with the files of a release. For private releases, choose a credential there.
- **Only signed versions** are installed, unless you run an unsigned one yourself.
- **Programs for your computers and sandbox servers** are downloaded first. If one can't be, the version you have stays, and the row says which file is missing. [Without the internet](install.md#without-the-internet), you can put it there yourself.
- **If the new version fails** to start within two minutes, or ends within ten, Loft goes back to the one before. **Settings → Updates** says why.
- **It needs** about 200 MB in the data folder, and twice the memory until the old server has finished, half an hour at most.

The container stays the same, so its tag no longer says which version runs. **Settings → Updates** does. Replace the image now and then, too: Node.js, `git`, `ssh` and what starts the servers come from it. [How old it may be](compatibility.md#what-works-together).

## Restart the server

In **Settings → Updates**, choose **Restart server** and confirm. Loft starts the same version again without a download. Agents can finish their current step and threads reconnect as they do after an update. With the built-in database, Loft is away for a few seconds.

If Kubernetes, Docker (`--restart always`) or systemd (`Restart=always`) starts Loft again when it exits, you can set `LOFT_HARD_RESTART=true` on the launcher. Then you have two choices:

- **Restart** (soft restart) does the same as **Restart server**.
- **Hard restart** stops all of Loft's server processes, even one still finishing work after an update. The launcher gives them ten seconds, forces any that remain to stop and exits with code 1. This can interrupt an agent mid-step. Loft stays offline until your service manager starts it again.

If a button is missing, start Loft with the launcher from a current image or single file. Self-updates don't replace the launcher.

**With [several servers](configuration.md#several-servers)** Loft doesn't look for versions of itself, and neither updates nor restarts itself. Stop all servers, and start the new version on each.

## Loft on your own computer

[Loft on your own computer](install.md#on-your-own-computer) updates itself in the same way. If the desktop app brings a newer version than the one that runs, it hands that over as it starts, and the version before comes back if the new one fails. An older app never replaces a newer Loft. The app itself has [an update of its own](../guide/your-computer.md#update-the-app), which doesn't wait for a minimum release age.

## Update by hand

Get the new image and replace the container:

```sh
docker pull ghcr.io/tarik02-org/loft:nightly
docker stop loft && docker rm loft
docker run …     # as in Install, with the same volumes
```

The tag `nightly` is always the newest nightly. For any other version, use the tag of that version in both commands.

[Back up](backup.md) the database first.

## Without a gap

With PostgreSQL, you can start the new server while the old one still works, on the same database. Loft does that itself when it installs an update. To do it by hand:

1. Start the new server with the same data folder and the same variables. Wait until its `/api/health` answers `200`.
2. Send new requests to the new one, and stop the old one with 31 minutes to finish: `docker stop -t 1860`.
3. The old server hands over each thread between two steps, and commands and terminals with it. It ends when it has nothing left, which mostly takes seconds. A long answer may take up to half an hour, and so may a call of an MCP server or of a plugin, which only the old server can finish. What takes longer is cut off, and the agent is told.

A proxy that watches `/api/health` does step 2 alone. It has to ask at least every few seconds, as the old server answers for only ten more. In Caddy:

```caddy
reverse_proxy loft-one:4400 loft-two:4400 {
	health_uri /api/health
	health_interval 2s
}
```

In **Kubernetes**, use one replica and this:

```yaml
strategy:
  rollingUpdate: { maxSurge: 1, maxUnavailable: 0 }
template:
  spec:
    terminationGracePeriodSeconds: 1860
    containers:
      - name: loft
        readinessProbe:
          httpGet: { path: /api/health, port: 4400 }
          periodSeconds: 2
```

Two pods must be able to use the data volume at once: `ReadWriteMany`, or `ReadWriteOnce` with both on one node.

If the servers are on two machines, both need the same `secrets.key`, `known_hosts`, `git_known_hosts` and `blobs` in their data folders. For files, an [S3 bucket](files.md) is easier.

## "Another server works on this database"

Some updates can't run beside an older server. The new one says this and doesn't start. Stop the old one, and start the new one again.

If the old server is already gone, for example after a power failure, PostgreSQL may keep its connection for up to two hours. This ends it, together with that of any other server on this database:

```sql
SELECT pg_terminate_backend(pid) FROM pg_stat_activity
WHERE datname = current_database() AND pid <> pg_backend_pid() AND query ILIKE 'LISTEN%loft_changes%';
```

## Go back

1. In **Settings → Updates**, choose **Off** or **Notify me**, or Loft installs the newer version again.
2. Start the image or file of the older version on the same data.
3. If Loft had updated itself from exactly that version, it continues with the newer one. Delete `versions/chosen.json` in the data folder, and start it again.

Between stable versions, this is only for [patches of the same minor version](compatibility.md#go-back). A nightly usually only adds to the database, so an older one can use it. If it took something away, the older one refuses to start and says so. Then [restore a copy](backup.md#restore) from before the update.
