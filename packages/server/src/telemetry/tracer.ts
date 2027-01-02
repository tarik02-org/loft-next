import * as Context from "effect/Context";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import * as OtlpTracer from "effect/observability/OtlpTracer";
import * as Tracer from "effect/Tracer";

import { sayable } from "./spans.ts";

const STATEMENTS = new Set([
  "SELECT",
  "INSERT",
  "UPDATE",
  "DELETE",
  "WITH",
  "BEGIN",
  "COMMIT",
  "ROLLBACK",
  "SAVEPOINT",
]);

const statementTime = Metric.histogram("loft.db.query.duration", {
  description: "How long statements of the database took",
  attributes: { unit: "ms" },
  boundaries: [1, 2, 5, 10, 25, 50, 100, 250, 500, 1000, 5000],
});

const askedTime = Metric.histogram("loft.db.asked.duration", {
  description: "How long statements of the database took, by what asked for them",
  attributes: { unit: "ms" },
  boundaries: [10, 100, 1000],
});
/** Such as `Catalog.zones`. Other names may have a value in them. */
const ASKS = /^[A-Z]\w*\.\w+$/;
/** Loft has fewer. This is for a plugin that makes names up. */
const MOST_NAMES = 1000;

/** The first word of a statement: what follows may have values in it. */
const verbOf = ({ attributes }: Tracer.Span): string | undefined => {
  const statement = attributes.get("db.query.text") ?? attributes.get("db.operation.name");
  if (typeof statement !== "string") {
    return undefined;
  }
  const verb = /^\s*(\w+)/.exec(statement)?.[1]?.toUpperCase() ?? "";
  return STATEMENTS.has(verb) ? verb : "other";
};

/** The span, and those around it as far as they are of this server. */
const upFrom = (span: Tracer.Span): ReadonlyArray<Tracer.Span> => {
  const above = Option.getOrUndefined(span.parent);
  return above?._tag === "Span" ? [span, ...upFrom(above)] : [span];
};

export const hasEnded = (span: Tracer.AnySpan): boolean => span._tag === "Span" && span.status._tag === "Ended";

/**
 * Makes the spans that are sent, and counts the statements among them.
 *
 * - Whoever works in the background was started by something that has ended since, and would go on with its trace for as
 *   long as the server runs. So each piece of such work is a trace of its own, with a link to that.
 * - How many statements all that is within a piece of work has made, and how long they took, stands at its first span.
 * - A transaction that belongs to nothing, as those that keep an agent's progress many times a second, is only counted.
 */
export const makeTracer = (options: {
  readonly metrics: Metric.MetricRegistry;
  readonly send: (span: OtlpTracer.OtlpSpan) => void;
  /** Hides secrets in what is sent. */
  readonly hide: (text: string) => string;
}): Tracer.Tracer => {
  const counted = Context.make(Metric.MetricRegistry, options.metrics);
  const names = new Set<string>();
  const nameOf = (line: ReadonlyArray<Tracer.Span>) => {
    // The first one is the statement, which is called as the database is.
    const name = line.slice(1).find((one) => ASKS.test(one.name))?.name;
    if (name === undefined || (names.size >= MOST_NAMES && !names.has(name))) {
      return "other";
    }
    names.add(name);
    return name;
  };
  const spent = new WeakMap<Tracer.Span, { readonly statements: number; readonly time: number }>();
  const tracer = OtlpTracer.makeWith({
    onEnd: (span) => {
      const told = sayable(span, options.hide);
      if (told !== undefined) {
        options.send(told);
      }
    },
  });
  return Tracer.make({
    span: (asked) => {
      const before = Option.getOrUndefined(asked.parent);
      const isLate = before !== undefined && hasEnded(before);
      const parent = isLate ? Option.none() : asked.parent;
      const isAlone = asked.name === "sql.transaction" && Option.isNone(parent);
      const span = tracer.span({
        ...asked,
        parent,
        links: isLate ? [...asked.links, { span: before, attributes: {} }] : asked.links,
        sampled: asked.sampled && !isAlone,
      });
      const end = span.end.bind(span);
      span.end = (endTime, exit) => {
        const verb = verbOf(span);
        if (verb !== undefined) {
          const time = Number(endTime - span.status.startTime) / 1e6;
          const line = upFrom(span);
          const first = line.at(-1) ?? span;
          const sum = spent.get(first) ?? { statements: 0, time: 0 };
          spent.set(first, { statements: sum.statements + 1, time: sum.time + time });
          statementTime.pipe(Metric.withAttributes({ statement: verb })).updateUnsafe(time, counted);
          askedTime.pipe(Metric.withAttributes({ asked_by: nameOf(line) })).updateUnsafe(time, counted);
        }
        const within = spent.get(span);
        if (within !== undefined) {
          span.attribute("loft.db.statements", within.statements);
          span.attribute("loft.db.time", Math.round(within.time));
        }
        end(endTime, exit);
      };
      return span;
    },
  });
};
