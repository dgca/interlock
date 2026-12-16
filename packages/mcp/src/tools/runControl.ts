import {
  cancelRunSchema,
  cancelRunTreeSchema,
  continuationLimitSchema,
  previewRunCancellationSchema,
} from '@interlock/core';
import { z } from 'zod';
import type { createMcpClient } from '../client.js';
import type { createProfileServer } from './register.js';
import { mcpMutationDetailSchema, withNextCall } from './responses.js';

/** Run retry and cancellation tools. */
export function registerRunControlTools(
  tool: ReturnType<typeof createProfileServer>['tool'],
  client: ReturnType<typeof createMcpClient>,
) {
  tool(
    'retry_run',
    'Retry a failed step after inspecting repeatable side effects. Move a failed run with manage_run_version first (or enable latest-compatible) to retry on a fixed version. Captures and budgets persist, bindings re-resolve, and successful Batch items and Parallel branches stay. Retry Parallel from the parent run after revoked attempts stop. Uncertain background Scripts need manage_script stopped:true; Fetch transport failures need confirmed remote stop before reusing resources. Managed Git trials cannot retry. Ordinary children retry via terminal parents; detached children retry directly; handled failures recover in the parent. Completed/cancelled runs cannot retry; completed dispatch never replays. Restore missing definitions first. Comparison retries need capacity and keep observations. Agent retries reset failure/expiry allowances, not usage/claim gates. Defaults to detail:"summary" (retriedStep, bounded nextWork, cursor, nextCall); detail:"full" returns full inspection.',
    {
      id: z.string(),
      detail: mcpMutationDetailSchema,
      limit: continuationLimitSchema,
    },
    ({ detail, limit, id }) =>
      detail === 'summary'
        ? client.runs.retrySummary({ id, limit }).then(withNextCall)
        : client.runs.retry({ id }),
  );
  tool(
    'preview_run_cancellation',
    'Preview, read-only, which active descendants cancel_run_tree would cancel, following terminal parents and forward chains. includeDetached defaults to false; true crosses detached boundaries. Ancestors and siblings are never included. Returns compact items, total, truncated and nextOffset; limit defaults to 20 and caps at 100, offset defaults to 0. Does not advance work. cancel_run_tree recomputes membership when it runs.',
    previewRunCancellationSchema.shape,
    (input) => client.runs.previewCancellation(input),
  );
  tool(
    'cancel_run_tree',
    'Atomically cancel active descendants, following terminal parents and forward chains. includeDetached defaults to false; true crosses detached boundaries. The required reason is recorded on each cancelled run and event. Terminal outcomes stay as they are. Selected chains cannot roll over or retry. External stops follow the commit; uncertain ownership requires stop reconciliation for the exact attempt. Preview first with preview_run_cancellation. Returns cancelled:{items,total,truncated}; limit (default 20, max 100) bounds only the response.',
    cancelRunTreeSchema.shape,
    (input) => client.runs.cancelTree(input),
  );
  tool(
    'cancel_run',
    'Cancel a queued or admitted run and its ordinary active descendants. scope:"chain" cancels the latest successor from any chain member and prevents rollover and retry. Both stop at detached boundaries; use cancel_run_tree with includeDetached:true to cross them. Timers never resume. Stop background Scripts with manage_script. Revoked claims and resources require exact stopped reconciliation through manage_work_resources; a terminal run is not necessarily quiescent. Trial cleanup also requires update_workflow_comparison cleanup_trial confirmation. Defaults to detail:"summary" with runStatus, scope, optional chainState, bounded nextWork and nextCall; detail:"full" returns full inspection.',
    {
      ...cancelRunSchema.shape,
      detail: mcpMutationDetailSchema,
      limit: continuationLimitSchema,
    },
    ({ detail, limit, ...input }) =>
      detail === 'summary'
        ? client.runs.cancelSummary({ ...input, limit }).then(withNextCall)
        : client.runs.cancel(input),
  );
}
