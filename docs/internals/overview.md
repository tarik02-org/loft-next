# How Loft is put together

For everybody who changes Loft: its parts, how a message travels through them, and which package holds what.

[CONTEXT.md](../../CONTEXT.md) has the names of things. The [guide](../README.md#using-loft) says what they do for a person.

```mermaid
flowchart TB
  app["App: browser, phone, desktop shell"]
  outside["Chats and webhooks"]
  mcp["Apps over MCP"]
  subgraph server["Server"]
    rpc["Requests"]
    threads["Threads, projects, access"]
    history["History"]
    harness["Harness: Pi, Claude Agent, …"]
    tools["Tools"]
    plugins["Plugins"]
  end
  db[("PostgreSQL or PGlite")]
  env["Environments: servers, computers, sandboxes"]
  models["Providers of models"]
  app --> rpc --> threads --> history --> db
  outside --> plugins --> threads
  mcp --> threads
  threads --> harness --> models
  harness --> tools --> env
  tools --> plugins
  harness --> history
  db -- "tells of changes" --> rpc
```

Three decisions explain most of the rest:

- **Agents don't run where they work.** They run in the server, or in a program that the person signed in to on a server of theirs. An environment only gets a small daemon for files, commands and terminals. So no key for a model ever leaves the server, and an environment can disappear without taking a thread along.
- **What was said belongs to Loft, not to the harness.** A thread can move to another harness, and it survives one that is turned off. See [History](history.md).
- **The database is the only truth.** Everything important is written before it is done. A server can be killed at any moment, and the next one continues. Two servers can work on one database at the same time, as they do during an update.

## A message on its way

```mermaid
sequenceDiagram
  participant A as App
  participant S as Server
  participant D as Database
  participant H as Harness
  participant M as Model
  A->>S: threads.send, with an ID the app made
  S->>D: message in the inbox, thread is running
  S-->>A: accepted
  S->>H: submit
  H->>M: request
  M-->>H: answer, with a tool call
  H->>D: record the call
  H->>S: run the tool
  S->>S: Access: allowed, or ask the person
  S-->>H: result
  H->>D: record result and answer
  D-->>S: something changed
  S-->>A: new items
```

If the connection breaks before "accepted", the app sends the message again, and the ID makes it count once. If the server dies after it, the next one finds the message in the inbox.

## Packages

| Package        | Holds                                                                 |
| -------------- | --------------------------------------------------------------------- |
| `domain`       | schemas and all requests, shared by server and app                    |
| `server`       | the server                                                            |
| `client`       | what the app knows and does, without a page                           |
| `web`          | the app: what is drawn, and what only a browser has                   |
| `ui`           | components that know nothing of the app                               |
| `docs`         | makes the pages of the documentation, for a Loft or any other host    |
| `desktop`      | the shell for the app on Macs, Windows and Linux                      |
| `engine`       | the contract of harnesses, with its tests                             |
| `plugin`       | the contract of plugins                                               |
| `plugin-build` | builds, packs and signs plugins                                       |
| `database`     | what stores and migrations share                                      |
| `mcp`          | the client for MCP servers, and Loft as one                           |
| `utils`        | small things without a home                                           |
| `lint`         | our own lint rules                                                    |
| `ci`           | what CI and releases run                                              |
| `pictures`     | takes the [pictures of the README](../../packages/pictures/README.md) |

`plugins/` has the plugins that come with Loft, and `crates/` the programs in Rust: `loft` with Loft Link, and Loft Microsandbox.

`client` has no page, so a native app can use it, too. The compiler holds that: it is built without the types of a browser.

## Where to go from here

- [Development](development.md) to run, check and build it, and [Writing tests](testing.md)
- [Database](database.md) before you add a table or a store
- [The web app](web-app.md) and [How the app behaves](interface.md) before you change a page
- [How plugins work](../plugins/how-it-works.md), as most features are plugins

## Thread ownership

In [cluster mode](../server/configuration.md#several-servers) every node runs the server. Effect Cluster uses PostgreSQL shard locks and mutually authenticated TLS. `cluster/threads.ts` routes a wake by thread ID **after** the inbox write. The entity that receives it asks the local runner to work. A session can outlive a shard assignment: if another server holds the thread lease, it gets the wake instead. Stop goes through `thread_orders`. A missed hint can delay work, but the inbox, orders, waits and unfinished calls remain in PostgreSQL. The five-second scan checks idle leases on this node too. It passes over failed threads: whoever asked was told of the failure, and a later answer would reach nobody. A new inbox sequence number enables another attempt even in the same epoch.

A shard is not permission to write. A lease identifies the holder and epoch. Guarded writes lock that row in their transaction and check its expiry against database time. A paused process cannot renew an expired lease. After a takeover the old epoch cannot commit a guarded write. This cannot recall a tool call or a provider request already sent. Do not retry an uncertain external action without checking what happened.

`ThreadEventsLive` reads committed history locally and follows database changes. Live text and tool output travel separately through an entity stream. The latest frame is kept in memory, not replayed as work. A shard move or disconnect can lose partial output. [Provider failures](models.md) and probe reservations live in PostgreSQL.

Loft Link and Microsandbox connections enter through either HTTP server. Each service has a separate entity that pairs programs and owns the active links. Threads on other nodes use sequenced RPCs for commands, port data and program output. Moving those shards cancels open pairing invitations and can interrupt connections; the programs reconnect. Contacts uses a singleton for periodic lookups. The chat receivers, automation and notification senders keep their existing database claims.

### What a request leaves for the next one

The next request may come to another server. So nothing that it needs is in memory: a sign-in that has begun, a challenge, a program that waits to be let in, attempts, a rest of a code host or an upload. What a process does keep is for itself, and a miss only asks again:

- lists that a person was just shown, such as the skills found in a repository. Another server says that the list has expired.
- how far an update, a clone or a plugin's download is, and when a service answered last.
- permissions for one thread that were given a moment ago.

`known_hosts` and `git_known_hosts` are files, as `ssh` reads them. In a cluster the table `known_hosts` has their lines, and `credentials/KnownHostFilesLive.ts` writes the files before they are used and after each change.

Builds of plugins are in the database. Each server loads the newest that fits it, and takes an update once **its own** agents have nothing to lose.

Loft doesn't start another version of itself in a cluster. The launcher starts that beside the old one, and both would answer at the same address of the cluster, as processes of one launcher share their ports.

### Choosing how servers coordinate

Use Effect Cluster to find the running code. Use PostgreSQL to decide which changes can commit. A feature can need both.

| If you need…                                     | Use…                                                               | Example                                                                                                       |
| ------------------------------------------------ | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| One background loop for all of Loft              | An Effect Cluster singleton                                        | Periodic contact lookups                                                                                      |
| A long-lived owner for each independent resource | An entity keyed by the resource that must move together            | Loft Link keeps pairing and active links together because a computer's identity isn't known when it connects. |
| Access to a live resource on another server      | Entity RPC, with a stream for ongoing output                       | A command on a connected Microsandbox server                                                                  |
| Several workers sharing independent jobs         | PostgreSQL row claims, e.g. `FOR UPDATE SKIP LOCKED`               | Push notifications and due automations                                                                        |
| Changes that must succeed or fail together       | One database transaction                                           | Reset a provider and clear the corresponding waits.                                                           |
| Protection against a previous owner resuming     | Check the lease holder, epoch and expiry in the write transaction. | Settle a question and store the subagent's answer.                                                            |

A plugin tool that only needs the calling thread's services can run on that thread's server. It doesn't need its own entity. Keep a database claim when it protects a durable outcome, even if a singleton decides when to look for work.

For an external action, use a stable operation ID and the recipient's idempotency support where available. Otherwise record the claim before sending and reconcile an uncertain result rather than blindly repeating it. For example, `launch_claimed` guards a kept command's launch, not its stdin. A lost acknowledgement does not tell us whether the process received the bytes.

### When a runner goes away

Only the inbox and other Loft records are durable. Effect Cluster stores shard ownership in PostgreSQL, but not a second copy of the requests. Its socket reconnects independently of calls. `cluster/transport.ts` lets Sharding try up to three remote sends, 750 ms apart, if the destination rejected the request before dispatch. The log says once that a neighbor can't be reached, and once that it is back. After a lost reply only listed reads, a thread wake and the session operations below can be sent again. Never repeat a launch or restart a partially delivered RPC stream. Watches start fresh subscriptions from a snapshot.

For Loft Link and Microsandbox, losing a runner connection need not break a live session. Each direction has its own sequence of batches, with one request outstanding. The owner keeps the last result, including a failure. If a reply is lost, the same request joins the work in progress or gets that result again. Asking for the next batch acknowledges the last one. A gap, a stale sequence or a missing session fails the request.

A quiet read returns an empty batch after five seconds without cancelling the underlying read. A heartbeat can keep a backpressured or half-closed session alive without consuming output. The owner checks for abandoned sessions every 30 seconds and closes those with no activity since the previous check.

Loft Link and Microsandbox share a limit of 256 opening or active relay sessions per owner process. Their relay queues, writes in progress and output kept for retry share 128 MiB of payload space. A write entering a queue can count against both reservations until the handoff finishes. This is not a cap on process memory: it excludes RPC encoding, socket buffers and the program’s own credit window.

A full queue makes an asynchronous writer wait. A synchronous writer cannot wait, and waiting on a shared budget could keep two channels waiting on each other. When a reservation fails, Loft refuses the open or fails the affected transfer rather than dropping a frame. Heartbeats, acknowledgements and close need no payload space. Closing or expiring a session returns its reservations.

This works across a brief interruption **between runners**, not a change of owner or loss of the program itself. An acknowledgement means the relay accepted the bytes, not that the process acted on them. Neither the command nor an uncertain write to an external socket is replayed.

A program request normally has 15 seconds, including routing and backoff. The same limit applies to a stream’s first frame, not to an idle terminal. Long operations such as creating a sandbox set their own deadline. A route failure is logged with the operation and reason, never the payload. If the local interface cannot express unavailability, the request fails rather than reporting a false success. Callers with an error channel get their domain error.

Relays apply backpressure where a producer can wait. A synchronous Loft Link callback cannot wait: when 256 frames are pending it fails the channel rather than dropping bytes or growing the queue. A file sender waits for space. These limits are per channel, not a byte quota for a whole server.
