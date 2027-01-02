import { inserted } from "@loft/database/statements";
import { now } from "@loft/database/time";
import { rows, uuid, uuids } from "@loft/database/Store";
import { Attachment, AttachmentId } from "@loft/domain/Attachment";
import { CallId } from "@loft/domain/CallId";
import { EnvironmentId } from "@loft/domain/Environment";
import { ProjectId } from "@loft/domain/Project";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { AttachmentStore, LinkCount } from "./AttachmentStore.ts";
import type { AddAttachment, Held, StoredAttachment, AttachmentCall } from "./AttachmentStore.ts";
import { StoredFileId } from "./StoredFiles.ts";

const Row = Schema.Struct({
  ...Attachment.fields,
  projectId: Schema.NullOr(ProjectId),
  seenOn: Schema.NullOr(Schema.String),
  /** Of a copy that is in the store. */
  fileId: Schema.NullOr(StoredFileId),
  // Those of a link. The environment itself may be gone.
  environmentId: Schema.NullOr(EnvironmentId),
  environment: Schema.NullOr(Schema.String),
  path: Schema.NullOr(Schema.String),
  modifiedAt: Schema.NullOr(Schema.Finite),
});

const heldBy = ({ fileId, path, environmentId, environment, modifiedAt }: typeof Row.Type): Held => {
  if (fileId !== null) {
    return { _tag: "Copy", fileId };
  }
  return path === null
    ? { _tag: "Gone" }
    : { _tag: "Link", environmentId, environment: environment ?? "", path, modifiedAt: modifiedAt ?? 0 };
};
const attachmentOf = (row: typeof Row.Type): StoredAttachment => {
  const { id, name, mimeType, size, projectId, seenOn } = row;
  return { id, name, mimeType, size, projectId, seenOn, held: heldBy(row) };
};

const NOTHING = { fileId: null, environmentId: null, environment: null, path: null, modifiedAt: null };
const columnsOf = (held: AddAttachment["held"]) => {
  switch (held._tag) {
    case "Copy":
      return { ...NOTHING, fileId: held.fileId };
    case "Link":
      return { ...NOTHING, ...held };
    case "Gone":
      return NOTHING;
  }
};

const asAttachments = rows(Row);
const asIds = rows(Schema.Struct({ id: AttachmentId }));
const asSeen = rows(Schema.Struct({ ...Attachment.fields, callId: CallId }));
const asLinkCounts = rows(LinkCount);

export const makeAttachmentStore = Effect.fn("makeAttachmentStore")(function* () {
  const sql = yield* SqlClient.SqlClient;

  const attachments = (condition: Statement.Fragment) =>
    sql`
      SELECT a.id::text, a.project_id::text AS "projectId", a.name, a.mime_type AS "mimeType", a.size::float8 AS size,
        a.file_id::text AS "fileId", a.environment_id::text AS "environmentId",
        coalesce(e.name, a.environment) AS environment, a.path, a.modified_at AS "modifiedAt",
        to_char(a.seen_on, 'YYYY-MM-DD') AS "seenOn"
      FROM attachments a LEFT JOIN environments e ON e.id = a.environment_id
      WHERE ${condition} ORDER BY a.created_at DESC
    `.pipe(
      asAttachments,
      Effect.map((found) => found.map(attachmentOf)),
    );

  /** Of an attachment `a`. */
  const isIn = (id: ProjectId) => sql`(
    a.project_id = ${uuid(id)} OR a.id IN (SELECT s.attachment_id FROM attachments_also_in s WHERE s.project_id = ${uuid(id)})
  )`;

  const all = attachments(sql`true`);
  const get = Effect.fn("AttachmentStore.get")((id: AttachmentId) =>
    Effect.map(attachments(sql`a.id = ${uuid(id)}`), ([attachment]) => attachment),
  );
  const some = Effect.fn("AttachmentStore.some")((ids: ReadonlyArray<AttachmentId>) =>
    attachments(sql`a.id = ANY(${uuids(ids)}::uuid[])`),
  );
  const ofProject = Effect.fn("AttachmentStore.ofProject")((id: ProjectId) => attachments(isIn(id)));

  const isInInStore = Effect.fn("AttachmentStore.isIn")((id: AttachmentId, projectId: ProjectId) =>
    Effect.map(
      sql`SELECT 1 FROM attachments a WHERE a.id = ${uuid(id)} AND ${isIn(projectId)}`,
      (found) => found.length > 0,
    ),
  );

  const share = Effect.fn("AttachmentStore.share")(function* (from: ProjectId, to: ProjectId) {
    yield* sql`
      INSERT INTO attachments_also_in (attachment_id, project_id)
      SELECT a.id, ${to}::uuid FROM attachments a WHERE ${isIn(from)} ON CONFLICT DO NOTHING
    `;
  });

  const ofCall = Effect.fn("AttachmentStore.ofCall")(({ threadId, callId }: AttachmentCall) =>
    attachments(
      sql`a.thread_id = ${uuid(threadId)} AND (a.call_id = ${callId} OR starts_with(a.call_id, ${`${callId}/`}))`,
    ),
  );

  const seenIn = Effect.fn("AttachmentStore.seenIn")(({ threadId, callId }: AttachmentCall) =>
    sql`
      SELECT a.id::text, a.name, a.mime_type AS "mimeType", a.size::float8 AS size, s.call_id AS "callId"
      FROM seen_images s JOIN attachments a ON a.id = s.attachment_id
      WHERE s.thread_id = ${uuid(threadId)}
        AND (s.call_id = ${callId} OR starts_with(s.call_id, ${`${callId}/`}))
      ORDER BY s.call_id, s.nth
    `.pipe(asSeen),
  );

  const see = Effect.fn("AttachmentStore.see")(function* (
    { threadId, callId }: AttachmentCall,
    id: AttachmentId,
    nth: number,
  ) {
    yield* sql`
      INSERT INTO seen_images (thread_id, call_id, attachment_id, nth)
      VALUES (${threadId}, ${callId}, ${id}, ${nth}) ON CONFLICT DO NOTHING
    `;
  });

  const sameIn = Effect.fn("AttachmentStore.sameIn")((id: ProjectId, fileId: StoredFileId) =>
    sql`
      SELECT a.id::text FROM attachments a WHERE ${isIn(id)} AND a.file_id = ${uuid(fileId)}
      ORDER BY a.created_at LIMIT 1
    `.pipe(
      asIds,
      Effect.map(([found]) => found?.id),
    ),
  );

  const linked = sql`
    SELECT environment_id::text AS "environmentId", count(*)::int AS count FROM attachments
    WHERE environment_id IS NOT NULL GROUP BY environment_id
  `.pipe(asLinkCounts);

  const add = Effect.fn("AttachmentStore.add")(function* (attachment: AddAttachment) {
    const { name, mimeType, size, projectId, held, by, seenOn = null } = attachment;
    const { fileId, environmentId, environment, path, modifiedAt } = columnsOf(held);
    const { id } = yield* sql`
      INSERT INTO attachments (
        project_id, name, mime_type, size, file_id, environment_id, environment, path, modified_at, thread_id, call_id,
        seen_on, created_at
      ) VALUES (
        ${projectId}, ${name}, ${mimeType}, ${size}, ${fileId}, ${environmentId}, ${environment}, ${path},
        ${modifiedAt}, ${by?.threadId ?? null}, ${by?.callId ?? null}, ${seenOn}, ${yield* now}
      ) RETURNING id::text
    `.pipe(asIds, inserted);
    return id;
  });

  const setCopied: AttachmentStore["Service"]["setCopied"] = Effect.fn("AttachmentStore.setCopied")(
    function* (id, file) {
      yield* sql`
      UPDATE attachments SET file_id = ${file.id}, size = ${file.size}, kept_at = ${yield* now},
        environment_id = NULL, environment = NULL, path = NULL, modified_at = NULL
      WHERE id = ${uuid(id)} AND path IS NOT NULL
    `;
    },
  );

  const claim = Effect.fn("AttachmentStore.claim")(function* (id: AttachmentId, projectId: ProjectId) {
    yield* sql`
      UPDATE attachments SET project_id = ${projectId}, created_at = ${yield* now}
      WHERE id = ${uuid(id)} AND project_id IS NULL
    `;
  });

  const removeOf = Effect.fn("AttachmentStore.removeOf")(function* (id: ProjectId) {
    yield* sql`DELETE FROM attachments_also_in WHERE project_id = ${uuid(id)}`;
    yield* sql`
      UPDATE attachments a SET project_id = other.project_id FROM (
        SELECT DISTINCT ON (attachment_id) attachment_id, project_id FROM attachments_also_in
        ORDER BY attachment_id, project_id
      ) AS other WHERE a.project_id = ${uuid(id)} AND other.attachment_id = a.id
    `;
    yield* sql`
      DELETE FROM attachments_also_in s USING attachments a
      WHERE a.id = s.attachment_id AND a.project_id = s.project_id
    `;
    yield* sql`DELETE FROM attachments WHERE project_id = ${uuid(id)}`;
  }, sql.withTransaction);

  const removeOne = Effect.fn("AttachmentStore.removeOne")(function* (id: AttachmentId) {
    yield* sql`DELETE FROM attachments WHERE id = ${uuid(id)} AND project_id IS NULL`;
  });

  const removeUnsent: AttachmentStore["Service"]["removeUnsent"] = Effect.fn("AttachmentStore.removeUnsent")(
    function* (after) {
      yield* sql`
      DELETE FROM attachments a
      WHERE a.project_id IS NULL
        AND a.created_at < ${yield* now} - ${Duration.toSeconds(after)}::float8 * interval '1 second'
        AND NOT EXISTS (SELECT 1 FROM views v WHERE strpos(v.value, a.id::text) > 0)
        AND NOT EXISTS (SELECT 1 FROM drafts d WHERE strpos(concat(d.value, d.others), a.id::text) > 0)
    `;
    },
  );

  const emptyOld = Effect.fn("AttachmentStore.emptyOld")(function* (days: number) {
    yield* sql`
      UPDATE attachments a SET file_id = NULL
      WHERE a.file_id IS NOT NULL
        AND coalesce(a.kept_at, a.created_at) < ${yield* now} - ${days}::int * interval '1 day'
        AND a.project_id IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM projects p WHERE p.pin IS NOT NULL AND (
            p.id = a.project_id
            OR EXISTS (SELECT 1 FROM attachments_also_in s WHERE s.attachment_id = a.id AND s.project_id = p.id)
          )
        )
    `;
  });

  return AttachmentStore.of({
    all,
    get,
    some,
    ofProject,
    isIn: isInInStore,
    share,
    ofCall,
    seenIn,
    see,
    sameIn,
    linked,
    add,
    setCopied,
    claim,
    removeOf,
    removeOne,
    removeUnsent,
    emptyOld,
  });
});

export const AttachmentStoreLive = Layer.effect(AttachmentStore, makeAttachmentStore());
