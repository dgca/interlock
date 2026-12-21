import { runSummaryQuerySchema, type RequestSummary } from '@interlock/core';
import { p } from './trpc.js';

export const runSummaries = p
  .input(runSummaryQuerySchema.default({}))
  .query(({ ctx, input }) => {
    const requests = ctx.engine.requests.byCard();
    const attention = new Map(
      ctx.engine
        .runAttention([...requests.values()].flat())
        .map((entry) => [entry.runId, entry]),
    );
    const page = ctx.engine.store.runSummaries(input, [...attention.keys()]);
    // Keep paging and tab counts run-based. Expand only the selected
    // attention page, then use requests.list for additional pages within a run.
    const previews = new Map<string, RequestSummary[]>();
    if (input.tab === 'attention') {
      for (const run of page.items) {
        const group = requests.get(run.id);
        if (group?.length) previews.set(run.id, group.slice(0, 5));
      }
    }
    const steps = ctx.engine.store.runScopes.requestSteps(
      new Set([...previews.values()].flat().map((r) => r.target.runId)),
    );
    return {
      ...page,
      scheduleAttentionCount: ctx.engine.triggers.attention(
        input.workflowId,
        0,
        1,
      ).total,
      items: ctx.engine.projectRuns(page.items).map((run) => ({
        ...run,
        attention: attention.get(run.id),
        request: requests.get(run.id)?.[0]?.target,
        requestReason: requests.get(run.id)?.[0]?.reason,
        attentionCount: requests.get(run.id)?.length,
        openRequests: previews.get(run.id)?.map((request) => {
          const step = steps.get(request.target.runId);
          return {
            ...request,
            workflowName: step?.workflowName,
            branch: step?.branch,
            step:
              step && step.executionId === request.target.executionId
                ? step.label
                : undefined,
          };
        }),
      })),
    };
  });
