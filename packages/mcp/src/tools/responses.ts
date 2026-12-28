import {
  executorReferenceSchema,
  executorPermissionModeSchema,
  managedWorkSummarySchema,
  resourceOwnerSchema,
  startCostProjectionSchema,
} from '@interlock/core';
import { z } from 'zod';
import {
  continuitySchema,
  continuityGroupSchema,
  resultCheckSchema,
  resultRulesSchema,
  mutationSummarySchema,
  submissionSummarySchema,
  chainSummarySchema,
  runChainLinkSchema,
  mutationDetailSchema,
  nextCallSchema,
  authoringSummarySchema,
  draftDiagnosticSchema,
  diagnosticSummarySchema,
  jsonSchema,
  contextPolicySchema,
  modelTierSchema,
  modelSelectionSchema,
  trialWorkContextSchema,
} from '@interlock/core';

export const mcpMutationDetailSchema = mutationDetailSchema
  .default('summary')
  .describe(
    'summary gives status, next work, cursor and nextCall. full includes payloads and history.',
  );

export { withNextCall } from '@interlock/core';

const runFolderField = z
  .union([
    z.object({ state: z.enum(['unavailable', 'removed']) }),
    z.object({
      state: z.literal('available'),
      scope: z.literal('engine-host'),
      path: z.string(),
      library: z.string(),
      generation: z.string(),
      runId: z.string(),
    }),
  ])
  .optional()
  .describe(
    'Folder of the owning run on the engine host. Discovery grants no access.',
  );

// SDK v1 requires an object root, so discovery describes both modes' fields.
// Required compact fields are validated by the runtime's complete summary schema.
// Legacy payloads stay open-ended and are never transformed by these schemas.
const inspectionFields = {
  currentVisit: z
    .object({ runId: z.string(), executionId: z.string().optional() })
    .optional(),
  runFolder: runFolderField,
  stalls: z
    .object({
      items: z.array(z.record(z.unknown())),
      total: z.number().int(),
      nextOffset: z.number().int().nullable(),
    })
    .optional(),
  run: z
    .object({ id: z.string(), status: mutationSummarySchema.shape.runStatus })
    .passthrough()
    .optional(),
  quiescence: z.record(z.unknown()).optional(),
  counterpartRunId: z.string().optional(),
  handledFailure: z
    .object({ runId: z.string(), executionId: z.string() })
    .optional(),
  descendants: z.array(z.record(z.unknown())).optional(),
  descendantWork: z.array(z.record(z.unknown())).optional(),
  definition: z.record(z.unknown()).nullable().optional(),
  definitionAvailable: z.boolean().optional(),
  work: z.array(z.record(z.unknown())).optional(),
  events: z.array(z.record(z.unknown())).optional(),
  children: z.array(z.record(z.unknown())).optional(),
};

const chainField = z.union([runChainLinkSchema, chainSummarySchema]).optional();

export const startResponseSchema = z
  .object({
    ...inspectionFields,
    ...mutationSummarySchema.partial().shape,
    chain: chainField,
    nextCall: nextCallSchema.optional(),
    costProjection: startCostProjectionSchema
      .optional()
      .describe(
        'Median recent run cost, when a start warning threshold is set. Information only.',
      ),
  })
  .describe(
    'summary requires ok, runId, runStatus, cursor, nextWork, next, nextDeadline and nextCall. full inspects the started run.',
  );

export const submitResponseSchema = z
  .object({
    ...inspectionFields,
    ...submissionSummarySchema.partial().shape,
    chain: chainField,
    resultCheck: resultCheckSchema.optional(),
    nextCall: nextCallSchema.optional(),
  })
  .describe(
    'Errors give isError:true and resultCheck. summary requires ok, runId, runStatus, cursor, nextWork, next, nextDeadline, nextCall, workId and workRunId. full inspects the assignment run.',
  );

export const workListResponseSchema = z
  .object({
    items: z.array(
      z
        .object({
          id: z.string(),
          executor: executorReferenceSchema.optional(),
          executorSource: z.literal('caller').optional(),
          executorModelSource: z.enum(['node', 'workflow']).optional(),
          executorEffort: z.string().nullable().optional(),
          executorEffortSource: z.enum(['node', 'workflow']).optional(),
          executorPermissions: executorPermissionModeSchema.optional(),
          executorModel: z.string().optional(),
          managedExecution: managedWorkSummarySchema.optional(),
          trialEnvironmentId: z.string().optional(),
          runId: z.string(),
          runFolder: runFolderField,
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
            instructions: z.string().optional(),
          }),
          attempt: z.number().int().nonnegative(),
          maxExecutionMs: z.number().int().positive().optional(),
          maxAttempts: z.number().int().positive(),
          maxLeaseExpiries: z.number().int().min(1).max(10).optional(),
          failureCount: z.number().int().nonnegative().optional(),
          leaseExpiryCount: z.number().int().nonnegative().optional(),
          holdRevision: z.number().int().nonnegative().optional(),
          heldClaimCount: z.number().int().nonnegative().optional(),
          leaseSeconds: z
            .number()
            .int()
            .min(10)
            .max(3600)
            .optional()
            .describe(
              'Configured Agent claim duration. A claim override wins; omission here means 300 seconds.',
            ),
          availableUntil: z.string().optional(),
        })
        .passthrough(),
    ),
  })
  .describe(
    'items wraps the JSON text array. full adds the composed prompt, captured prompts, input and output contract.',
  );

export const authoringDetailSchema = z
  .enum(['full', 'summary'])
  .default('full')
  .describe(
    'summary returns id, draftRevision, latestVersion, draftMatchesLatest and archived. full (default) includes the draft.',
  );
export const authoringResponseSchema = z
  .object({
    ...authoringSummarySchema.omit({ ok: true, draftMatchesLatest: true })
      .shape,
    ok: z.literal(true).optional(),
    draftMatchesLatest: z.boolean().nullable().optional(),
    draft: z.record(z.unknown()).optional(),
  })
  .passthrough()
  .describe(
    'Summary requires ok and draftMatchesLatest; full includes draft and workflow metadata.',
  );
const changeIds = z.object({
  added: z.array(z.string()),
  updated: z.array(z.string()),
  removed: z.array(z.string()),
});
export const editResponseSchema = z.object({
  applied: z.boolean(),
  draftRevision: z.number().int().positive(),
  changes: z.object({
    nodes: changeIds,
    edges: changeIds,
    settings: z.array(z.string()),
  }),
  diagnostics: z.array(draftDiagnosticSchema),
  diagnosticSummary: diagnosticSummarySchema.optional(),
});
export const claimResponseSchema = z
  .object({
    resources: z.array(z.string()).max(8).optional(),
    resourceReservations: z.array(resourceOwnerSchema).max(8).optional(),
    trialEnvironment: trialWorkContextSchema.optional(),
    id: z.string(),
    runId: z.string(),
    runFolder: runFolderField,
    executionId: z.string(),
    nodeId: z.string(),
    label: z.string(),
    status: z.literal('claimed'),
    token: z.string(),
    workerId: z.string(),
    leaseUntil: z.string(),
    maxExecutionMs: z.number().int().positive().optional(),
    claimedAt: z.string().optional(),
    lastActivityAt: z.string().optional(),
    claimLeaseSeconds: z.number().int().min(10).max(3600),
    leaseSeconds: z.number().int().min(10).max(3600).optional(),
    attempt: z.number().int().positive(),
    maxAttempts: z.number().int().positive(),
    maxLeaseExpiries: z.number().int().min(1).max(10).optional(),
    failureCount: z.number().int().nonnegative().optional(),
    leaseExpiryCount: z.number().int().nonnegative().optional(),
    holdRevision: z.number().int().nonnegative().optional(),
    heldClaimCount: z.number().int().nonnegative().optional(),
    prompt: z.string(),
    input: jsonSchema,
    outputSchema: z.record(z.unknown()),
    resultRules: resultRulesSchema.optional(),
    context: contextPolicySchema,
    modelSelection: modelSelectionSchema.optional(),
    continuity: continuitySchema.optional(),
    executionInstructions: z.string().optional(),
  })
  .passthrough();

export const renewResponseSchema = claimResponseSchema
  .pick({ id: true, runId: true, leaseUntil: true, runFolder: true })
  .passthrough();
