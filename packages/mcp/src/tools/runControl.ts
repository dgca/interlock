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
    'Retry a failed step after inspecting side effects that would repeat. Captures and budgets persist, bindings resolve again, and successful Batch items and Parallel branches are kept. Retry Parallel from the parent run after confirming that any revoked attempts stopped. Uncertain background Scripts need manage_script reconciliation with stopped:true, and Fetch transport failures require a confirmed remote stop before resources are reused. Managed Git trials cannot retry. Ordinary children retry through terminal parents; a failed detached child retries directly; handled failures need recovery in the parent. Completed and cancelled runs cannot retry, and completed dispatch never replays. Missing definitions must be restored first. Comparison retries require capacity and keep observations. An Agent retry resets failure and expiry allowances, not usage or claim gates. Defaults to detail:"summary" with retriedStep, bounded nextWork, cursor and nextCall; detail:"full" returns full inspection.',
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
