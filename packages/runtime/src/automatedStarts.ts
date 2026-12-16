import type {
  BudgetPolicy,
  EventPayload,
  EventTrigger,
  Json,
  Run,
  RunStartOptions,
  ScheduleTrigger,
  Workflow,
} from '@interlock/core';
import type { Store } from '@interlock/storage';
import type { Budgets } from './budgets.js';
import type { RunStarts } from './runStarts.js';
import type { StartCosts } from './startCosts.js';

type Start = RunStartOptions & {
  workflowId: string;
  version: number;
  input: Json;
  budget?: BudgetPolicy;
  routine?: boolean;
};
/**
 * Starts made by schedules and event triggers. They use the latest published
 * version and a derived request ID, and never wait for a cost confirmation.
 */
export function automatedStarts(deps: {
  store: Store;
  starts: RunStarts;
  costs: StartCosts;
  budgets: Budgets;
  workflow: (id: string) => Workflow;
  run: (id: string) => Run;
  newRun: (q: Start, schedule?: Run['schedule'], chain?: string[]) => Run;
}) {
  const request = (
    trigger: ScheduleTrigger | EventTrigger,
    input: Json,
    requestId: string,
  ): Start => ({
    workflowId: trigger.workflowId,
    version: deps.workflow(trigger.workflowId).latestVersion,
    input,
    requestId,
    ...(trigger.budget !== undefined ? { budget: trigger.budget } : {}),
    ...(trigger.runTitle !== undefined ? { title: trigger.runTitle } : {}),
    ...(trigger.routine ? { routine: true } : {}),
    ...(trigger.tags !== undefined ? { tags: trigger.tags } : {}),
  });
  const installBudget = (
    run: Run,
    trigger: ScheduleTrigger | EventTrigger,
    q: Start,
  ) => {
    const budget =
      trigger.budget ??
      deps.store.getVersion(q.workflowId, q.version)?.definition.defaultBudget;
    if (budget)
      deps.budgets.set({ runId: run.id, expectedRevision: 0, budget });
    return run;
  };
  return {
    schedule: (trigger: ScheduleTrigger, input: Json, slot: string) => {
      const q = request(trigger, input, `schedule:${trigger.id}:${slot}`);
      const result = deps.starts.resolve(q, () => ({
        run: deps.costs.automated(
          installBudget(
            deps.newRun(q, {
              triggerId: trigger.id,
              scheduledAt: slot,
              waitForPrevious: trigger.overlapPolicy === 'queue',
              previousRunIds: deps.store
                .activeRuns()
                .filter((r) => r.schedule?.triggerId === trigger.id)
                .map((r) => r.id),
            }),
            trigger,
            q,
          ),
        ),
        reused: false,
      }));
      return deps.run(result.id);
    },
    event: (
      trigger: EventTrigger,
      payload: EventPayload,
      eventId: string,
      chain: string[],
    ) => {
      const q = request(
        trigger,
        payload as unknown as Json,
        `event:${trigger.id}:${eventId}`,
      );
      const result = deps.starts.resolve(q, () => ({
        run: deps.costs.automated(
          installBudget(deps.newRun(q, undefined, chain), trigger, q),
        ),
        reused: false,
      }));
      return deps.run(result.id);
    },
  };
}
