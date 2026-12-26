import { calculateDistribution, type WorkflowReport } from '@interlock/core';

export function report(totalRuns = 4): WorkflowReport {
  const empty = calculateDistribution([]);
  return {
    filter: { limit: 1000 },
    generatedAt: '2026-11-07T00:00:00.000Z',
    window: { since: null, until: null },
    summary: {
      totalRuns,
      durationMs: empty,
      admissionQueueWaitMs: empty,
      humanWaitMs: empty,
    },
    stages: [],
    nodes: [],
    claims: {
      newSession: empty,
      continuingSession: empty,
      totalAttempts: 0,
      leaseExpiries: 0,
      failures: 0,
      transientRecoveries: 0,
      stalls: 0,
    },
    usage: {
      tokens: {
        inputTokens: 0,
        outputTokens: 0,
        cachedInputTokens: 0,
        reasoningOutputTokens: 0,
      },
      costs: [
        {
          currency: 'USD',
          amountMicros: totalRuns * 1_000_000,
          formatted: `${totalRuns}.0000 USD`,
        },
      ],
      coverage: {
        measuredPercentage: 100,
        unknownPercentage: 0,
        measuredAttempts: totalRuns,
        unknownAttempts: 0,
        totalAttempts: totalRuns,
      },
      byRun: [],
      byNode: [],
      byModel: [],
      byProvider: [],
    },
    terminalOutcomes: {
      totalRuns,
      completedRuns: totalRuns,
      failedRuns: 0,
      cancelledRuns: 0,
      activeRuns: 0,
      exitNodes: [],
      unattendedCompletionRate: 100,
      humanEscalationRate: 0,
    },
  };
}

export const activeRun = (
  title: string,
  hoursWaiting: number,
  projection: Record<string, unknown>,
) => {
  const since = new Date(Date.now() - hoursWaiting * 3_600_000).toISOString();
  return {
    id: title,
    workflowId: 'w1',
    workflowName: 'Tagged work',
    title,
    version: 1,
    status: 'waiting',
    createdAt: since,
    updatedAt: since,
    executionCount: 1,
    stage: null,
    actor: 'agent',
    waiting: null,
    ...projection,
  };
};
export const wait = (kind: string, hoursWaiting: number) => ({
  kind,
  detail: { runId: 'r', nodeId: 'n' },
  since: new Date(Date.now() - hoursWaiting * 3_600_000).toISOString(),
});

export function dashboard(report: WorkflowReport) {
  const { totalRuns, completedRuns, failedRuns, cancelledRuns } =
    report.terminalOutcomes;
  return {
    report,
    previous: null,
    trend: [],
    spendByStage: [],
    counts: {
      current: {
        hiddenRoutineCount: 0,
        runs: totalRuns,
        completed: completedRuns,
        failed: failedRuns,
        cancelled: cancelledRuns,
      },
      previous: null,
    },
    limited: false,
  };
}

export function pendingReport() {
  let resolve!: (value: WorkflowReport) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<WorkflowReport>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
