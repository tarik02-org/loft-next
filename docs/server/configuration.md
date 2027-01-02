# Configuration

Loft reads these variables when it starts. Everything else is in Settings, in the app.

None is required. For a server, you mostly set `LOFT_ORIGIN`, and sometimes `LOFT_DATABASE_URL`. [`.env.example`](../../.env.example) is a starting point: `pnpm start` and [compose.yaml](../../compose.yaml) read a copy of it named `.env`.

## The server

| Variable                 | Default             |                                                                                                                                                       |
| ------------------------ | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `LOFT_ORIGIN`            | none                | The address you open Loft at, such as `https://loft.example.com`, without a path. Without it, Loft only answers on `localhost`. See [HTTPS](https.md) |
| `LOFT_DATABASE_URL`      | none                | PostgreSQL 18 or newer. Without it, Loft uses its built-in database in the data folder                                                                |
| `LOFT_DATA_DIR`          | `.data`             | The data folder. The image uses `/data`. See [Backup](backup.md)                                                                                      |
| `LOFT_HOST`, `LOFT_PORT` | `127.0.0.1`, `4400` | Where the server listens. The image uses `0.0.0.0`                                                                                                    |
| `LOFT_STOP_PATIENCE`     | `1 minute`          | How long a stopping server [waits for answers](install.md#stop-it)                                                                                    |
| `LOFT_HARD_RESTART`      | `false`             | Offers [Hard restart](updates.md#restart-the-server). Set to `true` only if a service manager starts Loft again when it exits                         |
| `LOFT_LOCAL_ENVIRONMENT` | `false`             | Lets agents work [on the server itself](sandboxes.md#agents-on-the-server-itself). It is on for Loft on your own computer                             |
| `LOFT_KEY_IS_LOST`       | `false`             | For one start, if [`secrets.key` is lost](backup.md#restore)                                                                                          |

## Settings for PostgreSQL

If you run PostgreSQL yourself, we recommend two settings. Loft works without them and never sets them: they are yours to choose.

- **`jit = off`**: PostgreSQL compiles a statement that it takes for a large one, and for Loft's that takes longer than the answer.
- **`random_page_cost = 1.1`**: the default of 4 is for hard disks. On an SSD it makes PostgreSQL read whole tables where an index is faster.

Set them for Loft's user or for its database, both called `loft` here. They count for new connections, so restart Loft then, and a pooler before it:

```sql
ALTER ROLE loft SET jit = off;
ALTER ROLE loft SET random_page_cost = 1.1;
-- or
ALTER DATABASE loft SET jit = off;
ALTER DATABASE loft SET random_page_cost = 1.1;
```

Or for the whole server, in `postgresql.conf` or on its command line, as [compose.yaml](../../compose.yaml) does:

```sh
postgres -c jit=off -c random_page_cost=1.1
```

On a test database with 1,150 threads and 215,000 messages and other items, 126 of Loft's reads took 380 ms together with PostgreSQL's defaults, 240 ms with `jit = off` and 200 ms with both. The one that gains most asks what all threads wait for: 110 ms with the defaults, and 6 ms with both.

A pooler such as PgBouncer has to keep a session per connection (`pool_mode = session`).

## Several servers

Each server accepts HTTP requests and runs threads. They use the same PostgreSQL database, not the same data directory. Without `LOFT_CLUSTER_PORT` Loft runs as before, including on the built-in database.

1. Back up Loft. Start one server first. Use a direct connection to PostgreSQL 18 (`LOFT_DATABASE_URL`); transaction pooling loses session locks. Finish setup and [move all files and new writes to S3](files.md) before adding another server. A file in a local folder is not available on the other hosts.
2. Give each host its own `LOFT_DATA_DIR`. Install the same build and plugins and securely copy `secrets.key` from the first host before the first start on each of the others. Never set `LOFT_KEY_IS_LOST` to make another host join. Use the same `LOFT_ORIGIN`. Leave `LOFT_LOCAL_ENVIRONMENT` off: a path or process on one host is not the same on another.
3. Set `LOFT_CLUSTER_HOST` to a private DNS name or IP that this server can bind and the others can reach directly. Set `LOFT_CLUSTER_PORT` to a free port, for example `5400`. Each pair must be unique. `LOFT_CLUSTER_CA`, `LOFT_CLUSTER_CERT` and `LOFT_CLUSTER_KEY` are paths to PEM files: a dedicated CA, this node's certificate chain valid for that host and for client and server use, and its private key. Every certificate the CA accepts grants internal access. Allow only peer nodes to reach this port.
4. Stop the ordinary server. Start the clustered servers. Effect Cluster creates runner and shard-lock tables in PostgreSQL. Put a trusted reverse proxy in front of **the HTTP ports only**. Pass the original Host, overwrite forwarding headers, allow WebSocket upgrades and long streams, and do not retry writes on broken connections.

The servers share what you set up, plugins and the [keys of your hosts](#host-keys). They don't share Bitwarden yet: a vault opens only at the server that you added or unlocked it at. A link of `reset-password` works only at the server whose data folder the command used: if Loft says that it isn't valid, try it again.

Do not mix clustered and ordinary servers. Loft doesn't update or restart itself here, and takes no build of an agent. Stop all nodes before upgrading or switching back to one ordinary server. Allow time for connections to reopen and [leases to expire](../internals/overview.md#thread-ownership). If a server crashes, another one takes its threads over, and [asks for an interrupted answer once more](install.md#stop-it).

### Without the database

If a server can't reach the database, `/api/health` answers `503`, so have the proxy ask for it every few seconds. After five seconds the server looks whether another one is ready at `LOFT_ORIGIN`. If so, it leads its open pages there, and they keep what they show. If none is ready, the pages stay where they are. What you send meanwhile waits for up to half a minute, and is there once.

### Host keys

The server that you had before brings its `known_hosts` and `git_known_hosts` into the database, whichever one starts first. From then on, a key that you trust at one server, or that Git has met there, counts at all of them, and the files are written from the database. If a host has a new key and you expected that, delete the old one there:

```sql
DELETE FROM known_hosts WHERE name = 'git_known_hosts' AND line LIKE 'git.example.com %';
```

For an environment, the name is `known_hosts`, and its line begins with `loft-` and the ID of the environment.

## Models and programs

| Variable                                        | Default              |                                                                                          |
| ----------------------------------------------- | -------------------- | ---------------------------------------------------------------------------------------- |
| `LOFT_ANTHROPIC_API_KEY`, `LOFT_OPENAI_API_KEY` | none                 | Offers the models of Anthropic or OpenAI. You can also add them in **Settings → Models** |
| `LOFT_MODELS_DEV_URL`                           | `https://models.dev` | Where sizes and prices of models come from. `off` stops asking                           |
| `LOFT_CLAUDE_PROCESSES`                         | `24`                 | How many agents can work with Claude Agent at once                                       |
| `LOFT_CLAUDE_PROGRAM`                           | none                 | The program of Claude Agent on this server, instead of a downloaded one                  |
| `LOFT_BITWARDEN_CLI`                            | none                 | Bitwarden's program on this server, instead of a downloaded one                          |

A key without `LOFT_` before its name, such as `OPENAI_API_KEY`, is never used.

Behind an HTTP proxy, set `HTTPS_PROXY` and `NO_PROXY` for Git, which reads repositories of skills.

To download programs from a mirror, set **Download from** on the page of the plugin in **Settings → Plugins**. For those from Loft's own release, see [Without the internet](install.md#without-the-internet).

## Logs, traces and metrics

What they contain is in [Logs, traces and metrics](telemetry.md).

| Variable                                                              | Default         |                                                                             |
| --------------------------------------------------------------------- | --------------- | --------------------------------------------------------------------------- |
| `LOFT_LOG_LEVEL`                                                      | `info`          | `debug`, `info`, `warn` or `error`                                          |
| `LOFT_LOG_FORMAT`                                                     | `text`          | `text` or `json`                                                            |
| `OTEL_EXPORTER_OTLP_ENDPOINT`                                         | none            | The collector, such as `http://localhost:4318`. Without it, nothing is sent |
| `OTEL_EXPORTER_OTLP_HEADERS`                                          | none            | `name=value,other=value`, percent-encoded                                   |
| `OTEL_EXPORTER_OTLP_PROTOCOL`                                         | `http/protobuf` | or `http/json`                                                              |
| `OTEL_EXPORTER_OTLP_COMPRESSION`                                      | `none`          | or `gzip`                                                                   |
| `OTEL_EXPORTER_OTLP_TIMEOUT`                                          | `10000`         | milliseconds                                                                |
| `OTEL_LOGS_EXPORTER`, `OTEL_TRACES_EXPORTER`, `OTEL_METRICS_EXPORTER` | `otlp`          | `none` leaves one out                                                       |
| `OTEL_METRIC_EXPORT_INTERVAL`                                         | `60000`         | milliseconds                                                                |
| `OTEL_SERVICE_NAME`                                                   | `loft`          | The app is the same name with `-web`                                        |
| `OTEL_RESOURCE_ATTRIBUTES`                                            | none            | Added to everything, such as `deployment.environment=home`                  |
| `OTEL_SDK_DISABLED`                                                   | `false`         | `true` turns the export off                                                 |

Each `OTEL_EXPORTER_OTLP_…` also exists for one signal, such as `OTEL_EXPORTER_OTLP_LOGS_HEADERS`. `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT` is then the full address.

If an `OTEL_…` variable is wrong, Loft starts without the export and says so in the log and in **Settings → Diagnostics**. If `LOFT_LOG_LEVEL` or `LOFT_LOG_FORMAT` is wrong, it doesn't start.

## Set by the image

You only need these if you run Loft another way.

| Variable           |                                                                                                |
| ------------------ | ---------------------------------------------------------------------------------------------- |
| `LOFT_WEB_DIR`     | The built app and documentation. Must contain `index.html`                                     |
| `LOFT_PLUGINS_DIR` | Plugins that come with Loft and can be turned on                                               |
| `LOFT_LINK_DIR`    | The programs that Loft gives to computers and sandbox servers, or a list of those it downloads |
| `LOFT_VERSION`     | The version shown in **Settings → Diagnostics**                                                |

## To try and to develop

| Variable                 | Default                 |                                                                                                       |
| ------------------------ | ----------------------- | ----------------------------------------------------------------------------------------------------- |
| `LOFT_DEMO`              | `false`                 | Adds a stand-in for a model, and environments that are only folders on the server and protect nothing |
| `LOFT_DEMO_PACE`         | `60`                    | How many tokens a second the stand-in writes                                                          |
| `LOFT_SERVER`            | `http://127.0.0.1:4400` | Where `pnpm dev:web` finds the server                                                                 |
| `LOFT_TEST_DATABASE_URL` | none                    | A PostgreSQL server for tests                                                                         |
| `LOFT_TEST_KUBERNETES`   | none                    | A Kubernetes API server [for tests](../internals/testing.md#tests-with-a-kubernetes-api-server)       |
| `LOFT_TEST_S3`           | none                    | A real bucket for tests: `"endpoint bucket id secret"`                                                |
