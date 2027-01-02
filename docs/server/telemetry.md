# Logs, traces and metrics

Loft writes its log to its output. If you set the address of an OpenTelemetry collector, it also sends logs, traces and metrics there. Without one, nothing leaves the server.

For a quick look, **Settings → Diagnostics** lists the last 200 different warnings and errors of the server and the app. A restart clears the list.

## Logs

```text
2026-12-25T06:21:19.301Z INFO  A run ended  threadId=585da185-… runId=b982855876447c2e
2026-12-25T06:21:24.198Z WARN  An environment cannot be reached  environment=nimbus reason=Unreachable
```

To follow something, search for its ID: `threadId`, `runId`, `environmentId`, `automationId`. A `runId` is also the ID of the span of that run.

`LOFT_LOG_FORMAT=json` writes each entry as one JSON object. `LOFT_LOG_LEVEL=debug` also shows requests that were refused because they were wrong.

### What logs contain

Loft replaces the secrets it knows by stars, together with cookies, tokens and passwords in headers and addresses. It doesn't log messages, prompts, or what goes in and out of tools.

But an error message can repeat a piece of any of these, and names of files, hosts and people appear in logs. So only send logs where somebody may see that. The link that sets the password is in the server's own output, and is never sent.

## Send them to a collector

```sh
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318
OTEL_EXPORTER_OTLP_HEADERS="Authorization=Basic%20bG9mdDpzZWNyZXQ="   # if it needs a login
```

Loft sends OTLP over HTTP. There is no gRPC. This configuration for the OpenTelemetry Collector takes all three signals and prints them:

```yaml
receivers:
  otlp:
    protocols:
      http:
        endpoint: 127.0.0.1:4318
processors:
  batch:
exporters:
  debug:
    verbosity: detailed
service:
  pipelines:
    logs: { receivers: [otlp], processors: [batch], exporters: [debug] }
    traces: { receivers: [otlp], processors: [batch], exporters: [debug] }
    metrics: { receivers: [otlp], processors: [batch], exporters: [debug] }
```

**Settings → Diagnostics** says whether the export works. If the collector is away, Loft continues without it, and tries again after a minute. It keeps up to 2,048 logs and as many spans meanwhile.

Servers are told apart by `service.instance.id`, a random UUID that each process makes as it starts, as two run side by side during [an update](updates.md). One that you set in `OTEL_RESOURCE_ATTRIBUTES` is replaced: name a pod or a host with `k8s.pod.name` or `host.name`.

All variables are in [Configuration](configuration.md#logs-traces-and-metrics).

## Traces

- **`agent run`** is everything an agent does after it was woken, with a span `chat <model>` for each model call and `execute_tool <tool>` for each tool.
- **Requests** begin in the app, as spans of `loft-web`, and continue in the server.
- **SSH, programs and database transactions** have spans of their own.

The first span of each piece of work in the server, such as a request or a run, says how many statements the database got for it (`loft.db.statements`) and how many milliseconds these took together (`loft.db.time`). In Tempo, `{ span.loft.db.statements > 100 }` finds what asks too often. Loft never sends the statements themselves.

## Metrics

| Name                                                       | What it says                                              | Labels                                                          |
| ---------------------------------------------------------- | --------------------------------------------------------- | --------------------------------------------------------------- |
| `loft.runs.active`                                         | threads whose agent works on this server now, each once   |                                                                 |
| `loft.model.call.duration`                                 | how long calls of models took                             | `model`, `outcome`                                              |
| `loft.model.tokens`                                        | tokens that models took and gave                          | `model`, `type`: `input`, `output`, `cache_read`, `cache_write` |
| `loft.tool.calls`                                          | calls of tools by agents                                  | `tool`, `outcome`: `done`, `failed`, `faulted`, `aborted`       |
| `loft.apps.connected`                                      | apps that are connected now                               |                                                                 |
| `loft.db.query.duration`                                   | how long statements took                                  | `statement`: its first word                                     |
| `loft.db.asked.duration`                                   | the same by what asked, in coarse steps                   | `asked_by`: such as `Waiting.all`, or `other`                   |
| `loft.environment.reconnects`                              | connections to environments that were lost and made again |                                                                 |
| `loft.deliveries`                                          | messages that threads got without a person, or didn't get | `kind`: `event`, `automation`; `outcome`                        |
| `loft.web.load.duration`, `loft.web.thread_open.duration`  | how long the page took to load, and a thread to show      |                                                                 |
| `loft.web.long_task.duration`, `loft.web.offline.duration` | how long the page didn't react, and had no connection     |                                                                 |

Durations are histograms in milliseconds. Those that start with `loft.web` belong to the service `loft-web`.

## A dashboard for Grafana

[grafana-dashboard.json](grafana-dashboard.json) shows what agents and models do, what fails, and the log. It needs Prometheus and Loki, and for the runs of agents Tempo.

1. In Grafana, choose **Dashboards → New → Import** and upload the file.
2. At the top of the dashboard, choose your data sources and enter the address of Loft, for links to threads.

Logs are found by `service_name="loft"`. Loki sets this label by itself for logs that come over OpenTelemetry, and for others that have a label `app="loft"`. Prometheus names the metrics as it does by default, such as `loft_model_tokens_total`.
