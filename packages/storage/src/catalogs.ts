import type { DatabaseSync } from 'node:sqlite';
import {
  sameWorkflowContent,
  type PromptCatalogEntry,
  type WorkflowCatalogEntry,
  type WorkflowCatalogQuery,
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
    Omit<WorkflowCatalogEntry, 'archived' | 'boardId' | 'latestPublishedBy'> & {
      archived: number;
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
      boardId,
      latestPublishedBy,
      draft,
      published,
      ...workflow
    }): WorkflowCatalogEntry => ({
      ...workflow,
      archived: Boolean(archived),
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
