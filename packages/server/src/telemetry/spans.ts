import type { AppSpan } from "@loft/domain/Diagnostics";
import type { OtlpSpan } from "effect/observability/OtlpTracer";
import * as OtlpResource from "effect/observability/OtlpResource";

/**
 * The attributes a span may have. Effect's modules add others by themselves: whole addresses with their queries, who
 * asks and with what browser, statements of SQL. Those are left out, as is whatever else is not here.
 */
const ATTRIBUTES = new Set([
  "http.request.method",
  "http.route",
  "http.response.status_code",
  "server.address",
  "rpc.system.name",
  "rpc.method",
  "db.system.name",
  "error.type",
  "effect.fiber.interrupted",
  "gen_ai.operation.name",
  "gen_ai.provider.name",
  "gen_ai.request.model",
  "gen_ai.response.finish_reasons",
  "gen_ai.usage.input_tokens",
  "gen_ai.usage.output_tokens",
  "gen_ai.usage.cache_read.input_tokens",
  "gen_ai.tool.name",
  "gen_ai.tool.call.id",
  "loft.thread.id",
  "loft.run.id",
  "loft.project.id",
  "loft.environment",
  "loft.plugin",
  "loft.outcome",
  "loft.db.statements",
  "loft.db.time",
]);

const textOf = ({ attributes }: OtlpSpan, key: string): string | undefined =>
  attributes.find((attribute) => attribute.key === key)?.value.stringValue ?? undefined;

/** As OpenTelemetry names these; what comes after the first word is known only at the end. */
const nameOf = (span: OtlpSpan): string => {
  const more = textOf(span, "http.route") ?? textOf(span, "gen_ai.tool.name");
  return more === undefined ? span.name : `${span.name} ${more}`;
};

type Hide = (text: string) => string;
const hiddenIn = (hide: Hide, attributes: OtlpSpan["attributes"]): OtlpSpan["attributes"] =>
  attributes.map(({ key, value }) => ({
    key,
    value: typeof value.stringValue === "string" ? { stringValue: hide(value.stringValue) } : value,
  }));

/** What is told of a span; nothing of single statements: a transaction can have hundreds, which are counted instead. */
export const sayable = (span: OtlpSpan, hide: Hide): OtlpSpan | undefined => {
  if (span.attributes.some(({ key }) => key === "db.query.text" || key === "db.operation.name")) {
    return undefined;
  }
  // What a tool fails with is its answer to the agent, and so an output: the call only says that it failed.
  const isCall = textOf(span, "gen_ai.tool.name") !== undefined;
  return {
    ...span,
    name: nameOf(span).slice(0, 100),
    attributes: hiddenIn(
      hide,
      span.attributes.filter(({ key }) => ATTRIBUTES.has(key)),
    ),
    events: isCall ? [] : span.events.map((event) => ({ ...event, attributes: hiddenIn(hide, event.attributes) })),
    links: span.links.map((link) => ({ ...link, attributes: [] })),
    status: {
      code: span.status.code,
      ...(isCall || span.status.message === undefined ? {} : { message: hide(span.status.message) }),
    },
  };
};

const CLIENT = 3;
const FAILED = 2;

/** The app's half of a request. */
export const spanOfApp = (
  { traceId, spanId, request, milliseconds, failed }: AppSpan,
  at: number,
  session: string,
): OtlpSpan => ({
  traceId,
  spanId,
  parentSpanId: undefined,
  name: request,
  kind: CLIENT,
  startTimeUnixNano: String(BigInt(Math.round(at)) * 1_000_000n),
  endTimeUnixNano: String(BigInt(Math.round(at + milliseconds)) * 1_000_000n),
  attributes: OtlpResource.entriesToAttributes([
    ["rpc.system.name", "effect_rpc"],
    ["rpc.method", request],
    ["session.id", session],
  ]),
  droppedAttributesCount: 0,
  events: [],
  droppedEventsCount: 0,
  status: { code: failed ? FAILED : 0 },
  links: [],
  droppedLinksCount: 0,
});
