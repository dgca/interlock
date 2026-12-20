import type { DatabaseSync } from 'node:sqlite';
import {
  sameWorkflowContent,
  type PromptCatalogEntry,
  type WorkflowCatalogEntry,
  type WorkflowCatalogQuery,
  type Workflow,
  type WorkflowDefinition,
} from '@interlock/core';

function draftMatchesLatest(draft?: string | null, published?: string | null) {
  if (!draft || !published) return null;
  return (
    draft === published ||
    sameWorkflowContent(
      JSON.parse(draft) as WorkflowDefinition,
      JSON.parse(published) as WorkflowDefinition,
    )
  );
}

export function workflows(db: DatabaseSync, folderId?: string | null) {
  // Children have no folder but belong to their owner, not the library root.
  const scope =
    folderId === undefined
      ? ''
      : `AND json_extract(value, '$.ownerWorkflowId') IS NULL
     AND json_extract(value, '$.folderId') IS ?`;
  const query = db.prepare(
    `SELECT value FROM documents WHERE collection = 'workflows' ${scope} ORDER BY rowid`,
  );
  const rows = folderId === undefined ? query.all() : query.all(folderId);
  return rows.map((row) => {
    const workflow = JSON.parse(row.value as string) as Workflow;
    return { ...workflow, ownerWorkflowId: workflow.ownerWorkflowId ?? null };
  });
}

export function workflowCatalog(db: DatabaseSync, query: WorkflowCatalogQuery) {
  const filters = ["collection = 'workflows'"];
  const params: string[] = [];
  if (query.id !== undefined) {
    filters.push('id = ?');
    params.push(query.id);
  }
  if (query.boardId !== undefined) {
    filters.push("json_extract(value, '$.boardId') = ?");
    params.push(query.boardId);
  }
  if (query.ownerWorkflowId !== undefined) {
    filters.push("json_extract(value, '$.ownerWorkflowId') = ?");
    params.push(query.ownerWorkflowId);
  }
  // Sort matching row IDs before projecting definitions. Otherwise ORDER BY
  // can materialize every pair of graphs in a temporary SQLite sort.
  const scope = filters.join(' AND ');
  const where = query.includeDraftState
    ? `rowid IN (SELECT rowid FROM documents WHERE ${scope})`
    : scope;
  // Only publication indicators need a lookup of the exact latest version.
  const draftState = query.includeDraftState
    ? `CASE WHEN json_extract(value, '$.latestVersion') > 0
         THEN json_extract(value, '$.draft') END AS draft,
       (SELECT json_extract(v.value, '$.definition') FROM documents AS v
        WHERE v.collection = 'versions'
          AND v.id = w.id || ':' || json_extract(w.value, '$.latestVersion')) AS published,`
    : '';
  const rows = db
    .prepare(
      `SELECT id,
      json_extract(value, '$.name') AS name,
      json_extract(value, '$.description') AS description,
      json_extract(value, '$.archived') AS archived,
      json_extract(value, '$.folderId') AS folderId,
      json_extract(value, '$.boardId') AS boardId,
      json_extract(value, '$.ownerWorkflowId') AS ownerWorkflowId,
      json_extract(value, '$.latestVersion') AS latestVersion,
      json_extract(value, '$.latestPublishedBy') AS latestPublishedBy,
      ${draftState}
      json_array_length(value, '$.draft.nodes') AS nodeCount,
      (SELECT count(*) FROM json_each(w.value, '$.draft.nodes') AS node
        WHERE json_extract(node.value, '$.kind') NOT IN ('entry', 'exit')) AS stepCount
    FROM documents AS w WHERE ${where} ORDER BY rowid`,
    )
    .iterate(...params) as unknown as Iterable<
    Omit<
      WorkflowCatalogEntry,
      'archived' | 'folderId' | 'boardId' | 'latestPublishedBy'
    > & {
      archived: number;
      folderId: string | null;
      boardId: string | null;
      latestPublishedBy: string | null;
      draft?: string | null;
      published?: string | null;
    }
  >;
  return Array.from(
    rows,
    ({
      archived,
      folderId,
      boardId,
      latestPublishedBy,
      draft,
      published,
      ...workflow
    }): WorkflowCatalogEntry => ({
      ...workflow,
      archived: Boolean(archived),
      ...(folderId === null ? {} : { folderId }),
      ...(boardId === null ? {} : { boardId }),
      ...(latestPublishedBy === null ? {} : { latestPublishedBy }),
      ...(query.includeDraftState
        ? { draftMatchesLatest: draftMatchesLatest(draft, published) }
        : {}),
    }),
  );
}

export function promptCatalog(db: DatabaseSync) {
  return db
    .prepare(
      `SELECT id,
      json_extract(value, '$.name') AS name,
      json_extract(value, '$.description') AS description,
      json_extract(value, '$.revision') AS revision,
      json_extract(value, '$.createdAt') AS createdAt,
      json_extract(value, '$.updatedAt') AS updatedAt
    FROM documents WHERE collection = 'prompts' ORDER BY rowid`,
    )
    .all() as unknown as PromptCatalogEntry[];
}

/** Newest simulation of each case in one suite; parses only those records. */
export function suiteRuns(db: DatabaseSync, suiteId: string): unknown[] {
  return db
    .prepare(
      `SELECT value FROM (
        SELECT value, ROW_NUMBER() OVER (
          PARTITION BY json_extract(value, '$.caseId')
          ORDER BY json_extract(value, '$.createdAt') DESC, rowid DESC
        ) AS n
        FROM documents WHERE collection = 'workflowSimulations'
          AND json_extract(value, '$.suiteId') = ?
      ) WHERE n = 1`,
    )
    .all(suiteId)
    .map((row) => JSON.parse(row.value as string) as unknown);
}

// Reverse references require inspecting every workflow's latest published graph.
// Probe the exact version key, and return just the matching step metadata.
export function workflowCallers(
  db: DatabaseSync,
  id: string,
  offset = 0,
  limit = -1,
) {
  return db
    .prepare(
      `
    SELECT w.id AS workflowId, json_extract(w.value, '$.name') AS name,
      json_extract(w.value, '$.latestVersion') AS version,
      json_extract(step.value, '$.id') AS stepId,
      json_extract(step.value, '$.label') AS stepName,
      json_extract(step.value, '$.version') AS pinnedVersion
    FROM documents w
    CROSS JOIN documents v
    JOIN json_each(v.value, '$.definition.nodes') step
    WHERE w.collection = 'workflows'
      AND v.collection = 'versions'
      AND v.id = w.id || ':' || json_extract(w.value, '$.latestVersion')
      AND json_extract(step.value, '$.kind') = 'workflow'
      AND json_extract(step.value, '$.workflowId') = ?
    ORDER BY w.rowid, step.key LIMIT ? OFFSET ?
  `,
    )
    .all(id, limit, offset) as unknown as {
    workflowId: string;
    name: string;
    version: number;
    stepId: string;
    stepName: string;
    pinnedVersion: number;
  }[];
}
