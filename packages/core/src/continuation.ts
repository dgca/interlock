import { resourceOwnerSchema } from './workResources.js';
import {
  executorPermissionModeSchema,
  managedWorkSummarySchema,
} from './executors.js';
import { externalTaskSchema, runTitleSchema } from './runStarts.js';
import { runTagsSchema } from './runTags.js';
import {
  continuitySchema,
  continuityGroupSchema,
} from './contextContinuity.js';
import { z } from 'zod';
import { modelTierSchema } from './modelTiers.js';
import { runChainLinkSchema } from './runChains.js';
import { runProjectionSchema } from './runProjection.js';

export const briefingQuerySchema = z.object({
  id: z
    .string()
    .min(1)
    .describe(
      'Requested run ID. Includes all descendants; detached lifecycle boundaries remain explicit.',
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .default(20)
    .describe(
      'Maximum records in each snapshot list. Totals and progress remain complete.',
    ),
});
export const waitQuerySchema = briefingQuerySchema.extend({
  cursor: z
    .string()
    .max(2048)
    .describe(
      'Opaque cursor from a briefing, wait or summary-mode mutation for this runId. Invalid or restarted cursors return reset:true.',
    ),
  timeoutMs: z
    .number()
    .int()
    .min(0)
    .max(60000)
    .default(30000)
    .describe(
      'Finite wait in milliseconds. Zero checks immediately. Configure the client request timeout above this duration.',
    ),
});
export const resultQuerySchema = z.object({
  includeHash: z
    .boolean()
    .default(false)
    .describe(
      'Opt in to sha256 of the selected value as canonical JSON (object keys sorted). Omission preserves the normal result shape.',
    ),
  id: z.string().min(1).describe('Run containing the requested data.'),
  executionId: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Execution reference from the briefing. Omit for the run input/output.',
    ),
  field: z
    .enum(['input', 'output', 'result'])
    .default('output')
    .describe(
      'input or forwarded output; result requires executionId and reads the raw node result when retained, otherwise output. Unavailable fields return an error.',
    ),
  path: z
    .string()
    .max(2048)
    .default('')
    .describe(
      'Dot-separated keys or array indices; blank selects the whole field.',
    ),
  maxBytes: z
    .number()
    .int()
    .min(1)
    .max(262144)
    .default(65536)
    .describe(
      'Maximum UTF-8 JSON bytes of the selected value. Oversized selections error; narrow the path.',
    ),
});
export type BriefingQuery = z.infer<typeof briefingQuerySchema>;
export type WaitQuery = z.infer<typeof waitQuerySchema>;
export type ResultQuery = z.input<typeof resultQuerySchema>;

export const continuationLimitSchema = briefingQuerySchema.shape.limit;
export const mutationDetailSchema = z
  .enum(['full', 'summary'])
  .default('full')
  .describe(
    'Use summary for compact continuation without definitions or execution payloads. full includes the workflow definition, execution history, and input/output payloads.',
  );
export const continuationWorkSchema = z.object({
  executor: z.string().optional(),
  executorSource: z.literal('caller').optional(),
  executorModelSource: z.enum(['node', 'workflow']).optional(),
  executorEffort: z.string().nullable().optional(),
  executorEffortSource: z.enum(['node', 'workflow']).optional(),
  executorPermissions: executorPermissionModeSchema.optional(),
  executorModel: z.string().optional(),
  managedExecution: managedWorkSummarySchema.optional(),
  resources: z.array(z.string()).max(8).optional(),
  trialEnvironmentId: z.string().optional(),
  resolvedCwd: z.string().optional(),
  id: z.string(),
  runId: z.string(),
  executionId: z.string(),
  workflowId: z.string(),
  parentRunId: z.string().optional(),
  parentMode: z.literal('detached').optional(),
  rootRunId: z.string(),
  rootWorkflowId: z.string(),
  lifecycleRunId: z.string(),
  nodeId: z.string(),
  label: z.string(),
  status: z.literal('available'),
  continuity: continuitySchema.optional(),
  context: z.object({
    tier: modelTierSchema.optional(),
    continuityGroup: continuityGroupSchema.optional(),
    mode: z.enum(['current', 'fresh']),
    tools: z.array(z.string()),
    skills: z.array(z.string()),
  }),
  attempt: z.number().int().nonnegative(),
  maxAttempts: z.number().int().positive(),
  maxExecutionMs: z.number().int().positive().optional(),
  maxLeaseExpiries: z.number().int().min(1).max(10).optional(),
  failureCount: z.number().int().nonnegative().optional(),
  leaseExpiryCount: z.number().int().nonnegative().optional(),
  holdRevision: z.number().int().nonnegative().optional(),
  heldClaimCount: z.number().int().nonnegative().optional(),
  workerId: z.string().optional(),
  leaseSeconds: z
    .number()
    .int()
    .min(10)
    .max(3600)
    .optional()
    .describe(
      'Configured Agent claim duration. A claim override wins; omission here means 300 seconds.',
    ),
  leaseUntil: z.string().optional(),
  availableUntil: z.string().optional(),
});
export const heldWorkSchema = z.object({
  items: z
    .array(
      z.object({
        workId: z.string(),
        runId: z.string(),
        lifecycleRunId: z.string(),
        attempt: z.number().int(),
        holdRevision: z.number().int(),
        category: z.string(),
        heldAt: z.string(),
      }),
    )
    .max(100),
  total: z.number().int().nonnegative(),
  truncated: z.boolean(),
});
export const mutationSummarySchema = z.object({
  ...runProjectionSchema.shape,
  chain: runChainLinkSchema.optional(),
  ok: z.literal(true),
  startRequestId: z.string().optional(),
  externalTask: externalTaskSchema.optional(),
  title: runTitleSchema.optional(),
  tags: runTagsSchema.optional(),
  runId: z
    .string()
    .describe(
      'Continuation lifecycle ID. Use with the returned cursor for wait_for_run_change.',
    ),
  runStatus: z.enum([
    'queued',
    'running',
    'waiting',
    'completed',
    'failed',
    'cancelled',
  ]),
  cursor: z.string(),
  nextWork: z.object({
    items: z.array(continuationWorkSchema).max(100),
    total: z.number().int().nonnegative(),
    truncated: z.boolean(),
  }),
  next: z.enum([
    'continue_as_new',
    'claim_work',
    'adjust_budget',
    'inspect_hold',
    'inspect_resources',
    'inspect_executor',
    'inspect_requests',
    'wait_for_worker',
    'wait_for_change',
    'inspect_failure',
    'inspect_result',
  ]),
  heldWork: heldWorkSchema.optional(),
  executorAttention: z
    .object({ workId: z.string(), profileId: z.string() })
    .optional(),
  resourceBlocked: z
    .object({
      items: z
        .array(
          z.object({
            workId: z.string().optional(),
            executionId: z.string().optional(),
            runId: z.string(),
            owners: z.array(resourceOwnerSchema).max(8),
          }),
        )
        .max(100),
      total: z.number().int().nonnegative(),
      truncated: z.boolean(),
    })
    .optional(),
  uncertainClaims: z
    .object({
      items: z.array(
        z.object({
          workId: z.string(),
          runId: z.string(),
          attempt: z.number().int().positive(),
          revokedAt: z.string(),
          reason: z.string(),
        }),
      ),
      total: z.number().int().nonnegative(),
      truncated: z.boolean(),
    })
    .optional(),
  resourceReservations: z
    .object({
      items: z.array(resourceOwnerSchema).max(100),
      total: z.number().int().nonnegative(),
      truncated: z.boolean(),
    })
    .optional(),
  budgetBlocked: z
    .object({
      items: z
        .array(
          z.object({
            workId: z.string(),
            runId: z.string(),
            budgetRunIds: z.array(z.string()),
          }),
        )
        .max(100),
      total: z.number().int().nonnegative(),
      truncated: z.boolean(),
    })
    .optional(),
  nextDeadline: z
    .object({
      runId: z.string(),
      executionId: z.string().optional(),
      workId: z.string().optional(),
      kind: z.enum([
        'wait',
        'poll_check',
        'poll_timeout',
        'unclaimed',
        'claim_lease',
      ]),
      at: z.string(),
    })
    .nullable(),
});
export const submissionSummarySchema = mutationSummarySchema.extend({
  workId: z.string(),
  workRunId: z
    .string()
    .describe(
      'Run owning the submitted assignment. May differ from the continuation runId.',
    ),
});
export const failureSummarySchema = mutationSummarySchema.extend({
  workId: z.string(),
  workRunId: z
    .string()
    .describe(
      'Run owning the failed assignment. May differ from the continuation runId.',
    ),
});
const retriedStepSchema = z.object({
  runId: z.string(),
  nodeId: z.string(),
  label: z.string().optional(),
  kind: z.string().optional(),
  previousExecutionId: z.string().optional(),
});
export type RetriedStep = z.infer<typeof retriedStepSchema>;
export const retrySummarySchema = mutationSummarySchema.extend({
  retriedStep: retriedStepSchema.optional(),
});
export const chainSummarySchema = z.object({
  id: z.string(),
  latestRunId: z.string(),
  latestStatus: mutationSummarySchema.shape.runStatus,
  runCount: z.number().int().positive(),
  maxRuns: z.number().int().positive(),
  cancelledAt: z.string().optional(),
});
export const cancelSummarySchema = mutationSummarySchema.extend({
  scope: z.enum(['run', 'chain']),
  chainState: chainSummarySchema.optional(),
});

export const nextCallSchema = z
  .discriminatedUnion('tool', [
    z.object({
      tool: z.literal('workflow_requests'),
      arguments: z.object({
        request: z.object({ action: z.literal('list'), runId: z.string() }),
      }),
    }),
    z.object({
      tool: z.literal('manage_executors'),
      arguments: z.object({
        request: z.object({ action: z.literal('inspect'), workId: z.string() }),
      }),
    }),
    z.object({
      tool: z.literal('get_run_result'),
      arguments: resultQuerySchema.pick({ id: true }),
    }),
    z.object({
      tool: z.literal('get_run_briefing'),
      arguments: briefingQuerySchema.pick({ id: true }),
    }),
    z.object({
      tool: z.literal('wait_for_run_change'),
      arguments: waitQuerySchema.pick({ id: true, cursor: true }),
    }),
  ])
  .nullable()
  .describe(
    'Suggested read-only call, not an executed action. null when next is claim_work: choose from nextWork and claim with your own workerId and actual capabilities. A completed run can still have independent detached work. Result reads use the default byte limit; select a narrower path if the value exceeds it.',
  );

export function withNextCall<T extends z.infer<typeof mutationSummarySchema>>(
  summary: T,
): T & { nextCall: z.infer<typeof nextCallSchema> } {
  const id = summary.runId;
  let nextCall: z.infer<typeof nextCallSchema> = null;
  switch (summary.next) {
    case 'inspect_requests':
      nextCall = {
        tool: 'workflow_requests',
        arguments: { request: { action: 'list', runId: id } },
      };
      break;
    case 'inspect_executor':
      nextCall = {
        tool: 'manage_executors',
        arguments: {
          request: {
            action: 'inspect',
            workId: summary.executorAttention!.workId,
          },
        },
      };
      break;
    case 'continue_as_new':
      nextCall = {
        tool: 'get_run_briefing',
        arguments: { id: summary.chain!.nextRunId! },
      };
      break;
    case 'inspect_result':
      nextCall = {
        tool:
          summary.runStatus === 'completed'
            ? 'get_run_result'
            : 'get_run_briefing',
        arguments: { id },
      };
      break;
    case 'inspect_resources':
    case 'inspect_hold':
    case 'adjust_budget':
    case 'inspect_failure':
      nextCall = { tool: 'get_run_briefing', arguments: { id } };
      break;
    case 'wait_for_worker':
    case 'wait_for_change':
      nextCall = {
        tool: 'wait_for_run_change',
        arguments: { id, cursor: summary.cursor },
      };
      break;
  }
  return { ...summary, nextCall };
}
