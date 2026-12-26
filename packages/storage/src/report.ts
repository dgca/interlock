import type { DatabaseSync } from 'node:sqlite';
import {
  reportDateBoundMs,
  type ReportFilter,
  type Run,
} from '@interlock/core';
import { readRuns } from './runExecutions.js';
import { hiddenRoutine, withAttention } from './runSummaries.js';

function reportScope(filter: ReportFilter, attentionIds: string[]) {
  const conditions = ["json_extract(r.value, '$.toolCall') IS NULL"];
  const params = [JSON.stringify(attentionIds)];
  for (const [key, value] of Object.entries(filter.tags ?? {})) {
    conditions.push(
      'id IN (SELECT run_id FROM run_tags WHERE tag_key = ? AND tag_value = ?)',
    );
    params.push(key, value);
  }
  if (filter.workflowId !== undefined) {
    conditions.push('workflow_id = ?');
    params.push(filter.workflowId);
  }
  if (filter.since !== undefined) {
    conditions.push('created_at >= ?');
    params.push(new Date(reportDateBoundMs(filter.since, true)).toISOString());
  }
  if (filter.until !== undefined) {
    conditions.push('created_at <= ?');
    params.push(new Date(reportDateBoundMs(filter.until, false)).toISOString());
  }
  return {
    where: conditions.join(' AND '),
    params,
    hidden: hiddenRoutine(filter),
  };
}

export function runsForReport(
  db: DatabaseSync,
  filter: ReportFilter,
  attentionIds: string[],
): Run[] {
  const { where, params, hidden } = reportScope(filter, attentionIds);
  // Preserve document insertion order when creation timestamps tie at the limit.
  const rows = db
    .prepare(
      `
    ${withAttention}, page AS MATERIALIZED (
      SELECT r.id, r.created_at, r.position FROM run_metadata r
      WHERE ${where} AND NOT (${hidden})
      ORDER BY r.created_at DESC, r.position ASC LIMIT ?
    )
    SELECT d.value FROM page CROSS JOIN documents d
      ON d.collection = 'runs' AND d.id = page.id
    ORDER BY page.created_at DESC, page.position ASC
  `,
    )
    .all(...params, filter.limit ?? 500);
  return withToolSteps(db, readRuns<Run>(db, rows));
}

/** Append each run's tool call steps to its executions, so node stats include them. */
function withToolSteps(db: DatabaseSync, runs: Run[]) {
  if (!runs.length) return runs;
  const calls = readRuns<Run>(
    db,
    db
      .prepare(
        `SELECT d.value FROM run_metadata r
        CROSS JOIN documents d ON d.collection = 'runs' AND d.id = r.id
        WHERE r.parent_id IN (SELECT value FROM json_each(?))
        AND json_extract(r.value, '$.toolCall') IS NOT NULL ORDER BY r.position`,
      )
      .all(JSON.stringify(runs.map((run) => run.id))),
  );
  const byId = new Map(runs.map((run) => [run.id, run]));
  for (const call of calls)
    byId.get(call.parentRunId!)?.executions.push(...call.executions);
  return runs;
}

/** Exact run counts for a report window from the indexed run metadata, without the run limit. */
export function countReportRuns(
  db: DatabaseSync,
  filter: ReportFilter,
  attentionIds: string[],
) {
  const { where, params, hidden } = reportScope(filter, attentionIds);
  const row = db
    .prepare(
      `
    ${withAttention}
    SELECT count(*) AS runs,
      count(*) FILTER (WHERE status = 'completed') AS completed,
      count(*) FILTER (WHERE status = 'failed') AS failed,
      count(*) FILTER (WHERE status = 'cancelled') AS cancelled,
      count(*) FILTER (WHERE ${hidden}) AS hiddenRoutineCount
    FROM run_metadata r WHERE ${where} AND json_extract(r.value, '$.cancellationKind') IS NOT 'join'
  `,
    )
    .get(...params) as Record<
    'runs' | 'completed' | 'failed' | 'cancelled' | 'hiddenRoutineCount',
    number
  >;
  // Only completions can be hidden. Keep exact totals without a second scan.
  return {
    runs: row.runs - row.hiddenRoutineCount,
    completed: row.completed - row.hiddenRoutineCount,
    failed: row.failed,
    cancelled: row.cancelled,
    hiddenRoutineCount: row.hiddenRoutineCount,
  };
}
