import { makeFitting, millisOf, rows, uuid, uuids } from "@loft/database/Store";
import { now, timeOf } from "@loft/database/time";
import { ProjectId } from "@loft/domain/Project";
import { Fragment } from "@loft/domain/Reference";
import { ThreadId } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { ProblemId, Report, ReportId } from "../Problem.ts";
import type { CommentId } from "../Problem.ts";
import { ProblemRow, ProblemStore, Wanted, withSeverity } from "./ProblemStore.ts";
import type { KeptProblem, NewComment, NewReport, ProblemCall } from "./ProblemStore.ts";

const asSources = rows(Schema.Struct({ id: ProblemId, last: Schema.Boolean }));
const asReportIds = rows(Schema.Struct({ id: ReportId }));
const asKept = rows(Schema.Struct({ projectId: ProjectId, zoneId: ZoneId, count: Schema.Int }));
const asCounts = rows(Schema.Struct({ count: Schema.Int }));
const asWants = rows(Wanted);
const asThreads = rows(Schema.Struct({ id: ThreadId }));

const { plugin, environments } = Report.fields;
const encodePlace = Schema.encodeSync(Schema.fromJsonString(Schema.NullOr(Fragment)));
const encodePlugin = Schema.encodeSync(Schema.fromJsonString(plugin));
const encodeEnvironments = Schema.encodeSync(Schema.fromJsonString(environments));

export const makeProblemStore = Effect.fn("makeProblemStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fitting = (yield* makeFitting())("plugin_problems.problems", ProblemRow);

  const problems = (condition: Statement.Fragment) =>
    sql`
      SELECT p.id::text, p.zone_id::text AS "zoneId", p.title, p.state, p.answer, p.by_agent AS "isByAgent",
        p.severity, to_json(p.links) AS links,
        coalesce((
          SELECT json_agg(json_build_object(
            'id', c.id, 'text', c.text, 'byAgent', c.by_agent, 'threadId', c.thread_id,
            'createdAt', ${millisOf(sql, "c.created_at")}, 'updatedAt', ${millisOf(sql, "c.updated_at")}
          ) ORDER BY c.created_at, c.id)
          FROM plugin_problems.comments c WHERE c.problem_id = p.id
        ), '[]') AS comments,
        CASE WHEN p.wanted_by IS NOT NULL
          THEN json_build_object('by', p.wanted_by, 'since', ${millisOf(sql, "p.wanted_at")}) END AS wanted,
        p.work_thread_id::text AS "workThreadId", ${millisOf(sql, "r.first_at")} AS "firstAt",
        ${millisOf(sql, "r.last_at")} AS "lastAt", r.reports
      FROM plugin_problems.problems p
      JOIN LATERAL (
        SELECT min(o.created_at) AS first_at, max(o.created_at) AS last_at, json_agg(json_build_object(
          'id', o.id, 'threadId', o.thread_id, 'projectId', o.project_id, 'place', nullif(o.place, 'null'), 'severity', o.severity, 'wanted', o.wanted,
          'happened', o.happened, 'instead', o.instead, 'wouldHelp', o.would_help, 'tool', o.tool,
          'plugin', nullif(o.plugin, 'null'), 'environments', o.environments, 'model', o.model, 'harness', o.harness,
          'loft', o.loft, 'at', ${millisOf(sql, "o.created_at")}, 'signature', o.signature
        ) ORDER BY o.created_at, o.id) AS reports
        FROM plugin_problems.reports o WHERE o.problem_id = p.id
      ) r ON r.reports IS NOT NULL
      WHERE ${condition} ORDER BY r.last_at DESC, p.id
    `.pipe(
      fitting,
      Effect.map((all) => all.map(withSeverity)),
    );

  const all = Effect.fn("ProblemStore.all")((zoneId?: ZoneId) =>
    problems(zoneId === undefined ? sql`true` : sql`p.zone_id = ${uuid(zoneId)}`),
  );
  const get = Effect.fn("ProblemStore.get")((id: ProblemId) =>
    Effect.map(problems(sql`p.id = ${uuid(id)}`), ([found]) => found),
  );
  const alone = Effect.asVoid(sql`LOCK TABLE plugin_problems.problems IN SHARE ROW EXCLUSIVE MODE`);

  const madeBy = Effect.fn("ProblemStore.madeBy")(({ threadId, callId }: ProblemCall) =>
    sql`
      SELECT id::text FROM plugin_problems.reports WHERE thread_id = ${uuid(threadId)} AND call_id = ${callId}
    `.pipe(
      asReportIds,
      Effect.map(([made]) => made?.id),
    ),
  );

  const countSince = Effect.fn("ProblemStore.countSince")((id: ThreadId, since: number) =>
    sql`
      SELECT count(*)::int AS count FROM plugin_problems.reports
      WHERE thread_id = ${uuid(id)} AND created_at >= ${timeOf(since)}
    `.pipe(
      asCounts,
      Effect.map(([found]) => found?.count ?? 0),
    ),
  );

  const ofProjects = Effect.fn("ProblemStore.ofProjects")((ids: ReadonlyArray<ProjectId>) =>
    sql`
      SELECT r.project_id::text AS "projectId", p.zone_id::text AS "zoneId", count(*)::int AS count
      FROM plugin_problems.reports r JOIN plugin_problems.problems p ON p.id = r.problem_id
      WHERE r.project_id = ANY(${uuids(ids)}::uuid[]) GROUP BY r.project_id, p.zone_id
    `.pipe(asKept),
  );

  const open = Effect.fn("ProblemStore.open")(function* ({
    id,
    zoneId,
    title,
  }: Pick<KeptProblem, "id" | "zoneId" | "title">) {
    yield* sql`
      INSERT INTO plugin_problems.problems (id, zone_id, title, state) VALUES (${id}, ${zoneId}, ${title}, 'open')
    `;
  });

  const add = Effect.fn("ProblemStore.add")(function* (problemId: ProblemId, report: NewReport) {
    yield* sql`
      INSERT INTO plugin_problems.reports (id, problem_id, thread_id, project_id, call_id, signature, place, severity,
        wanted, happened, instead, would_help, tool, plugin, environments, model, harness, loft, created_at)
      VALUES (${report.id}, ${problemId}, ${report.threadId}, ${report.projectId}, ${report.callId},
        ${report.signature}, ${encodePlace(report.place)}::text::jsonb, ${report.severity}, ${report.wanted},
        ${report.happened}, ${report.instead}, ${report.wouldHelp}, ${report.tool}, ${encodePlugin(report.plugin)}::text::jsonb,
        ${encodeEnvironments(report.environments)}::text::jsonb, ${report.model}, ${report.harness}, ${report.loft},
        ${yield* now})
    `;
  });

  const amend: ProblemStore["Service"]["amend"] = Effect.fn("ProblemStore.amend")(function* (
    id,
    { severity = null, instead = null, wouldHelp = null },
  ) {
    yield* sql`
      UPDATE plugin_problems.reports SET severity = coalesce(${severity}, severity),
        instead = coalesce(${instead}, instead), would_help = coalesce(${wouldHelp}, would_help)
      WHERE id = ${uuid(id)}
    `;
  });

  const update: ProblemStore["Service"]["update"] = Effect.fn("ProblemStore.update")(function* (
    id,
    { title = null, severity = null, addLink = null, removeLink = null },
  ) {
    yield* sql`
      UPDATE plugin_problems.problems SET title = coalesce(${title}, title), severity = coalesce(${severity}, severity),
        links = array_remove(CASE WHEN ${addLink}::text IS NULL OR ${addLink} = ANY(links)
          THEN links ELSE array_append(links, ${addLink}) END, ${removeLink})
      WHERE id = ${uuid(id)}
    `;
  });

  const commentInStore = Effect.fn("ProblemStore.comment")(function* (id: ProblemId, comment: NewComment) {
    const time = yield* now;
    yield* sql`
      INSERT INTO plugin_problems.comments (problem_id, id, text, by_agent, thread_id, created_at, updated_at)
      VALUES (${id}, ${comment.id}, ${comment.text}, ${comment.byAgent}, ${comment.threadId},
        ${time}, ${time})
      ON CONFLICT DO NOTHING
    `;
  });

  const editComment = Effect.fn("ProblemStore.editComment")(function* (
    id: ProblemId,
    commentId: CommentId,
    text: string,
  ) {
    yield* sql`
      UPDATE plugin_problems.comments SET text = ${text}, updated_at = ${yield* now}
      WHERE problem_id = ${uuid(id)} AND id = ${uuid(commentId)}
    `;
  });

  const deleteComment = Effect.fn("ProblemStore.deleteComment")(function* (id: ProblemId, commentId: CommentId) {
    yield* sql`DELETE FROM plugin_problems.comments WHERE problem_id = ${uuid(id)} AND id = ${uuid(commentId)}`;
  });

  const deleteReport = Effect.fn("ProblemStore.deleteReport")(function* (id: ProblemId, reportId: ReportId) {
    yield* sql`DELETE FROM plugin_problems.reports WHERE problem_id = ${uuid(id)} AND id = ${uuid(reportId)}`;
  });

  const deleteProblem = Effect.fn("ProblemStore.deleteProblem")(function* (id: ProblemId) {
    yield* sql`DELETE FROM plugin_problems.problems WHERE id = ${uuid(id)}`;
  });

  const move = Effect.fn("ProblemStore.move")(function* (id: ReportId, into: ProblemId) {
    const [from] = yield* sql`
      UPDATE plugin_problems.reports r SET problem_id = ${uuid(into)}
      FROM plugin_problems.problems p
      WHERE r.id = ${uuid(id)} AND p.id = r.problem_id AND p.id <> ${uuid(into)}
      RETURNING p.id::text, NOT EXISTS (
        SELECT 1 FROM plugin_problems.reports o WHERE o.problem_id = p.id AND o.id <> r.id
      ) AS last
    `.pipe(asSources);
    if (from?.last !== true) {
      return;
    }

    yield* sql`
      UPDATE plugin_problems.problems p SET links = p.links || ARRAY(
        SELECT link FROM unnest(source.links) link WHERE NOT link = ANY(p.links)
      ) FROM plugin_problems.problems source WHERE p.id = ${uuid(into)} AND source.id = ${uuid(from.id)}
    `;
    yield* sql`UPDATE plugin_problems.comments SET problem_id = ${uuid(into)} WHERE problem_id = ${uuid(from.id)}`;
    yield* sql`DELETE FROM plugin_problems.problems WHERE id = ${uuid(from.id)}`;
  }, sql.withTransaction);

  const answerInStore = Effect.fn("ProblemStore.answer")(function* (
    id: ProblemId,
    { state, answer, isByAgent }: Pick<KeptProblem, "state" | "answer" | "isByAgent">,
  ) {
    yield* sql`
      UPDATE plugin_problems.problems SET state = ${state}, answer = ${answer}, by_agent = ${isByAgent}
      WHERE id = ${uuid(id)}
    `;
  });

  const want = Effect.fn("ProblemStore.want")(function* (id: ProblemId, wanted: Wanted | null) {
    yield* sql`
      UPDATE plugin_problems.problems SET wanted_by = ${wanted?.by ?? null}, wanted_at = ${timeOf(wanted?.since ?? null)}
      WHERE id = ${uuid(id)}
    `;
  });

  const wantsIn = Effect.fn("ProblemStore.wantsIn")((id: ThreadId) =>
    sql`
      SELECT r.id::text AS by, ${millisOf(sql, "p.wanted_at")} AS since
      FROM plugin_problems.reports r JOIN plugin_problems.problems p ON p.id = r.problem_id AND p.wanted_by = r.id
      WHERE r.thread_id = ${uuid(id)} ORDER BY p.wanted_at
    `.pipe(asWants),
  );

  const begun = Effect.fn("ProblemStore.begun")(function* (
    id: ProblemId,
    threadId: ThreadId,
    newId: string | undefined,
  ) {
    yield* sql`
      UPDATE plugin_problems.problems SET work_thread_id = ${threadId}, begun_as = ${newId ?? null}
      WHERE id = ${uuid(id)}
    `;
  });

  const begunBy = Effect.fn("ProblemStore.begunBy")((newId: string) =>
    sql`
      SELECT work_thread_id::text AS id FROM plugin_problems.problems
      WHERE begun_as = ${uuid(newId)} AND work_thread_id IS NOT NULL
    `.pipe(
      asThreads,
      Effect.map(([found]) => found?.id),
    ),
  );

  return ProblemStore.of({
    all,
    get,
    alone,
    madeBy,
    countSince,
    ofProjects,
    open,
    add,
    amend,
    update,
    comment: commentInStore,
    editComment,
    deleteComment,
    deleteReport,
    deleteProblem,
    move,
    answer: answerInStore,
    want,
    wantsIn,
    begun,
    begunBy,
  });
});

export const ProblemStoreLive = Layer.effect(ProblemStore, makeProblemStore());
