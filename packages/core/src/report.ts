import { z } from 'zod';
import { modelAliasSelectionSchema } from './modelAliases.js';
import { runTagsSchema } from './runTags.js';
import { pricingSummarySchema } from './pricing.js';

const firstReportInstant = Date.parse('0000-01-01T00:00:00.000Z');
const lastReportInstant = Date.parse('9999-12-31T23:59:59.999Z');

// Bound rounding belongs to the shared contract so validation and storage use
// the same inclusive millisecond instant, including finer input fractions.
export function reportDateBoundMs(value: string, lower: boolean): number {
  const fraction = value.match(/\.(\d+)(?:Z|[+-]\d{2}:?\d{2})$/)?.[1] ?? '';
  const roundUp = lower && /[1-9]/.test(fraction.slice(3));
  return Date.parse(value) + (roundUp ? 1 : 0);
}

function reportDateBoundSchema(lower: boolean) {
  return z
    .string()
    .datetime({ offset: true })
    .refine((value) => {
      const instant = reportDateBoundMs(value, lower);
      return (
        Number.isFinite(instant) &&
        instant >= firstReportInstant &&
        instant <= lastReportInstant
      );
    }, 'Use a valid datetime whose inclusive UTC bound is within years 0000 through 9999.')
    .describe(
      'Inclusive creation-time bound. Valid ISO offset datetime; its rounded UTC instant must remain within years 0000 through 9999.',
    );
}

export const reportFilterSchema = z
  .object({
    tags: runTagsSchema
      .optional()
      .describe(
        'Every exact case-sensitive pair must match; max 16 pairs, keys/values max 64 characters.',
      ),
    workflowId: z.string().trim().min(1).max(256).optional(),
    includeRoutine: z
      .boolean()
      .optional()
      .describe(
        'Include completed routine runs without pending attention in library reports, including their usage and spend. Workflow reports always include them.',
      ),
    since: reportDateBoundSchema(true).optional(),
    until: reportDateBoundSchema(false).optional(),
    limit: z.number().int().min(1).max(5000).default(500),
  })
  .strict();

export type ReportFilter = z.input<typeof reportFilterSchema>;
export type ResolvedReportFilter = z.infer<typeof reportFilterSchema>;

export const distributionMetricSchema = z
  .object({
    count: z.number().int().min(0),
    min: z.number().nullable(),
    median: z.number().nullable(),
    p90: z.number().nullable(),
    max: z.number().nullable(),
  })
  .strict();

export type DistributionMetric = z.infer<typeof distributionMetricSchema>;

/** Existing distribution values remain wall time; nested distributions share its observations. */
export const elapsedDistributionMetricSchema = distributionMetricSchema.extend({
  pausedMs: distributionMetricSchema.optional(),
  activeMs: distributionMetricSchema.optional(),
});
export type ElapsedDistributionMetric = z.infer<
  typeof elapsedDistributionMetricSchema
>;

export const stageDurationMetricSchema = z
  .object({
    stage: z.string(),
    durationMs: elapsedDistributionMetricSchema,
    runCount: z.number().int().min(0),
  })
  .strict();

export type StageDurationMetric = z.infer<typeof stageDurationMetricSchema>;

export const nodeDurationMetricSchema = z
  .object({
    nodeId: z.string(),
    label: z.string(),
    kind: z.string(),
    stage: z.string().nullable().optional(),
    durationMs: elapsedDistributionMetricSchema,
    executionCount: z.number().int().min(0),
  })
  .strict();

export type NodeDurationMetric = z.infer<typeof nodeDurationMetricSchema>;

export const claimWaitReportSchema = z
  .object({
    newSession: elapsedDistributionMetricSchema,
    continuingSession: elapsedDistributionMetricSchema,
    totalAttempts: z.number().int().min(0),
    leaseExpiries: z.number().int().min(0),
    failures: z.number().int().min(0),
    transientRecoveries: z.number().int().min(0),
    stalls: z.number().int().min(0),
  })
  .strict();

export type ClaimWaitReport = z.infer<typeof claimWaitReportSchema>;

export const tokenSummarySchema = z
  .object({
    inputTokens: z.number().int().min(0),
    outputTokens: z.number().int().min(0),
    cachedInputTokens: z.number().int().min(0),
    reasoningOutputTokens: z.number().int().min(0),
  })
  .strict();

export type TokenSummary = z.infer<typeof tokenSummarySchema>;

export const costAmountSchema = z
  .object({
    currency: z.string().regex(/^[A-Z]{3}$/),
    amountMicros: z.number().int().min(0),
    formatted: z.string(),
  })
  .strict();

export type CostAmount = z.infer<typeof costAmountSchema>;

export const usageCoverageReportSchema = z
  .object({
    measuredPercentage: z.number().min(0).max(100),
    unknownPercentage: z.number().min(0).max(100),
    measuredAttempts: z.number().int().min(0),
    unknownAttempts: z.number().int().min(0),
    totalAttempts: z.number().int().min(0),
  })
  .strict();

export type UsageCoverageReport = z.infer<typeof usageCoverageReportSchema>;

export const usageByRunSchema = z
  .object({
    runId: z.string(),
    workflowId: z.string(),
    inputTokens: z.number().int().min(0),
    outputTokens: z.number().int().min(0),
    costMicros: z.number().int().nullable(),
    currency: z.string().optional(),
    measured: z.boolean(),
  })
  .strict();

export type UsageByRun = z.infer<typeof usageByRunSchema>;

export const usageByNodeSchema = z
  .object({
    nodeId: z.string(),
    label: z.string(),
    inputTokens: z.number().int().min(0),
    outputTokens: z.number().int().min(0),
    costMicros: z.number().int().nullable(),
    currency: z.string().optional(),
    measuredPercentage: z.number().min(0).max(100),
    attempts: z.number().int().min(0),
  })
  .strict();

export type UsageByNode = z.infer<typeof usageByNodeSchema>;

export const usageByModelSchema = z
  .object({
    model: z.string(),
    provider: z.string(),
    inputTokens: z.number().int().min(0),
    outputTokens: z.number().int().min(0),
    costMicros: z.number().int().nullable(),
    currency: z.string().optional(),
    count: z.number().int().min(0),
  })
  .strict();

export type UsageByModel = z.infer<typeof usageByModelSchema>;

export const usageByProviderSchema = z
  .object({
    provider: z.string(),
    inputTokens: z.number().int().min(0),
    outputTokens: z.number().int().min(0),
    costMicros: z.number().int().nullable(),
    currency: z.string().optional(),
    count: z.number().int().min(0),
  })
  .strict();

export type UsageByProvider = z.infer<typeof usageByProviderSchema>;

export const usageByAliasSchema = usageByModelSchema.extend({
  alias: modelAliasSelectionSchema.nullable(),
  scope: z.enum(['attempt', 'run']),
});
export type UsageByAlias = z.infer<typeof usageByAliasSchema>;

export const usageCostReportSchema = z
  .object({
    tokens: tokenSummarySchema,
    costs: z.array(costAmountSchema),
    coverage: usageCoverageReportSchema,
    byRun: z.array(usageByRunSchema),
    byNode: z.array(usageByNodeSchema),
    byModel: z.array(usageByModelSchema),
    byProvider: z.array(usageByProviderSchema),
    byAlias: z.array(usageByAliasSchema).optional(),
    /** Present when any cost was derived or tokens lack a price. */
    pricing: pricingSummarySchema.optional(),
  })
  .strict();

export type UsageCostReport = z.infer<typeof usageCostReportSchema>;

export const exitNodeOutcomeSchema = z
  .object({
    nodeId: z.string(),
    label: z.string(),
    count: z.number().int().min(0),
    percentage: z.number().min(0).max(100),
  })
  .strict();

export type ExitNodeOutcome = z.infer<typeof exitNodeOutcomeSchema>;

export const terminalOutcomesReportSchema = z
  .object({
    totalRuns: z.number().int().min(0),
    completedRuns: z.number().int().min(0),
    failedRuns: z.number().int().min(0),
    cancelledRuns: z.number().int().min(0),
    activeRuns: z.number().int().min(0),
    exitNodes: z.array(exitNodeOutcomeSchema),
    unattendedCompletionRate: z.number().min(0).max(100),
    humanEscalationRate: z.number().min(0).max(100),
  })
  .strict();

export type TerminalOutcomesReport = z.infer<
  typeof terminalOutcomesReportSchema
>;

/** Managed Agent permission requests: answered by the workflow policy or by a person. */
const approvalsReportSchema = z
  .object({
    prompted: z.number().int().min(0),
    autoAllowed: z.number().int().min(0),
    byRun: z.array(
      z
        .object({
          runId: z.string(),
          workflowId: z.string(),
          prompted: z.number().int().min(0),
          autoAllowed: z.number().int().min(0),
          /** Policy rules a harness could not apply, or why none applied. */
          notApplied: z.array(z.string()).optional(),
        })
        .strict(),
    ),
  })
  .strict();
export type ApprovalsReport = z.infer<typeof approvalsReportSchema>;

export const workflowReportSummarySchema = z
  .object({
    totalRuns: z.number().int().min(0),
    durationMs: elapsedDistributionMetricSchema,
    admissionQueueWaitMs: elapsedDistributionMetricSchema,
    humanWaitMs: elapsedDistributionMetricSchema,
  })
  .strict();

export type WorkflowReportSummary = z.infer<typeof workflowReportSummarySchema>;

export const workflowReportSchema = z
  .object({
    filter: reportFilterSchema,
    generatedAt: z.string(),
    window: z
      .object({
        since: z.string().nullable(),
        until: z.string().nullable(),
      })
      .strict(),
    summary: workflowReportSummarySchema,
    stages: z.array(stageDurationMetricSchema),
    nodes: z.array(nodeDurationMetricSchema),
    claims: claimWaitReportSchema,
    usage: usageCostReportSchema,
    terminalOutcomes: terminalOutcomesReportSchema,
    approvals: approvalsReportSchema.optional(),
  })
  .strict();

export type WorkflowReport = z.infer<typeof workflowReportSchema>;

/** Helper to calculate percentiles on numeric values */
export function calculateDistribution(
  values: (number | null | undefined)[],
): DistributionMetric {
  const sorted = values
    .filter(
      (n): n is number =>
        n !== null && n !== undefined && Number.isFinite(n) && n >= 0,
    )
    .sort((a, b) => a - b);
  const n = sorted.length;
  if (n === 0) {
    return { count: 0, min: null, median: null, p90: null, max: null };
  }
  const min = sorted[0];
  const max = sorted[n - 1];

  function percentile(p: number): number {
    if (n === 1) return sorted[0];
    const index = (n - 1) * p;
    const lower = Math.floor(index);
    const upper = Math.ceil(index);
    const weight = index - lower;
    return sorted[lower] * (1 - weight) + sorted[upper] * weight;
  }

  const median = Math.round(percentile(0.5) * 100) / 100;
  const p90 = Math.round(percentile(0.9) * 100) / 100;

  return {
    count: n,
    min,
    median,
    p90,
    max,
  };
}

/** Formats integer millionths of a currency to standard decimal string */
export function formatCurrencyAmount(
  amountMicros: number,
  currency: string,
): string {
  const dollars = (amountMicros / 1_000_000).toFixed(4);
  return `${dollars} ${currency}`;
}
