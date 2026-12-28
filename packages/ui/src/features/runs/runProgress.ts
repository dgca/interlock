import {
  needsManagedAttention,
  managedAttentionLabel,
} from '../executors/managedStatus';
import {
  readPath,
  type NodeExecution,
  type Run,
  type WorkflowDefinition,
  type WorkflowNode,
  type WorkRequest,
} from '@interlock/core';
import { detachedBoundary } from './runScope';

export type ProgressState =
  | 'queued'
  | 'pending'
  | 'running'
  | 'waiting'
  | 'completed'
  | 'failed'
  | 'cancelled';
export type VisibleWork = Omit<WorkRequest, 'token'>;
export function isConnectedClaim(work: VisibleWork) {
  return (
    !work.executor && work.status === 'claimed' && work.workerId !== 'manual-ui'
  );
}
export type ItemExecution = {
  run: Run;
  execution?: NodeExecution;
  state: ProgressState;
  index: number;
};
export type NodeProgress = {
  state: ProgressState;
  label: string;
  items: ItemExecution[];
  total?: number;
  finished?: number;
};

export function graphRepresents(
  definition: WorkflowDefinition | null,
  run: Run,
  nodeId: string,
  stepOwner: Run,
) {
  const member = definition?.nodes.find((candidate) => candidate.id === nodeId);
  if (!member) return false;
  if (stepOwner.id === run.id) return true;
  if (stepOwner.workflowId !== run.workflowId) return false;
  if (stepOwner.parallelBranch)
    return (
      member.parallelId === stepOwner.parallelBranch.nodeId &&
      member.parallelBranchId === stepOwner.parallelBranch.id
    );
  if (stepOwner.batchNodeId) return member.batchId === stepOwner.batchNodeId;
  return !!stepOwner.toolCall;
}

export function findRunVisit(executionId: string, owners: Run[]) {
  for (const owner of owners) {
    const execution = owner.executions.find((step) => step.id === executionId);
    if (execution) return { owner, execution };
  }
}
const latest = (run: Run, nodeId: string) =>
  run.executions.filter((execution) => execution.nodeId === nodeId).at(-1);
const labels: Record<ProgressState, string> = {
  queued: 'Queued',
  pending: 'Not started',
  running: 'Running',
  waiting: 'Waiting',
  completed: 'Finished',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

/** Presentation of persisted executions; never guesses an agent's internal progress. */
/** Progress labels that repeat a status the inspector already shows. */
export const statusLabels = new Set([
  'queued',
  'not started',
  'running',
  'waiting',
  'finished',
  'completed',
  'failed',
  'cancelled',
]);

export function runProgress(
  run: Run,
  definition: WorkflowDefinition | null,
  descendants: Run[],
  work: VisibleWork[],
  parallelVisit?: NodeExecution,
  visit?: { owner: Run; execution: NodeExecution },
) {
  const runs = new Map([run, ...descendants].map((value) => [value.id, value]));
  // Scope progress to the selected visit and each actual enclosing execution.
  const ancestry = new Map<string, NodeExecution>();
  if (visit) {
    let owner: Run | undefined = visit.owner;
    let execution: NodeExecution | undefined = visit.execution;
    while (owner && execution && !ancestry.has(owner.id)) {
      ancestry.set(owner.id, execution);
      const child: Run = owner;
      owner = child.parentRunId ? runs.get(child.parentRunId) : undefined;
      execution = owner?.executions.find(
        (e) =>
          e.id === child.parentExecutionId || e.childRunIds.includes(child.id),
      );
    }
  }
  function scoped(owner: Run, id: string) {
    const pinned = ancestry.get(owner.id);
    return pinned?.nodeId === id ? pinned : latest(owner, id);
  }
  const stateOf = (owner: Run, execution?: NodeExecution): ProgressState => {
    if (!execution)
      return owner.status === 'cancelled' ? 'cancelled' : 'pending';
    if (
      execution.resourceBlocked &&
      ['running', 'waiting'].includes(execution.status)
    )
      return 'waiting';
    if (execution.status !== 'waiting') return execution.status;
    if (execution.kind === 'agent')
      return work.some(
        (assignment) =>
          assignment.executionId === execution.id &&
          assignment.status === 'claimed' &&
          !needsManagedAttention(assignment),
      )
        ? 'running'
        : 'waiting';
    const states = execution.childRunIds.flatMap((id) => {
      const child = runs.get(id);
      return child && ['queued', 'running', 'waiting'].includes(child.status)
        ? [stateOf(child, child.executions.at(-1))]
        : [];
    });
    return states.includes('running') ? 'running' : 'waiting';
  };
  const aggregate = (states: ProgressState[]): ProgressState => {
    for (const state of [
      'running',
      'waiting',
      'failed',
      'cancelled',
      'pending',
    ] as const)
      if (states.includes(state)) return state;
    return states.length ? 'completed' : 'pending';
  };
  const counts = (states: ProgressState[]) =>
    (
      [
        'running',
        'waiting',
        'completed',
        'failed',
        'cancelled',
        'pending',
      ] as const
    )
      .flatMap((state) => {
        const count = states.filter((value) => value === state).length;
        return count
          ? [
              `${count} ${state === 'completed' ? 'finished' : state === 'pending' ? 'queued' : state}`,
            ]
          : [];
      })
      .join(' · ');
  const scopeCache = new Map<string, Run[]>();
  const parallelExecution = (nodeId: string) =>
    parallelVisit?.nodeId === nodeId ? parallelVisit : scoped(run, nodeId);
  const toolTargets = new Set(
    definition?.edges.flatMap((e) => (e.kind === 'tool' ? [e.target] : [])),
  );
  const scopes = (node: WorkflowNode): Run[] => {
    // A tool step runs once per call, each in its own child run of this run.
    if (toolTargets.has(node.id))
      return [...runs.values()].filter((r) => {
        if (!r.toolCall || r.cursor !== node.id || !r.parentRunId) return false;
        const caller = ancestry.get(r.parentRunId);
        return caller?.kind === 'agent'
          ? caller.childRunIds.includes(r.id)
          : r.parentRunId === run.id;
      });
    if (node.parallelId) {
      const matches = (candidate: Run) =>
        candidate.parallelBranch?.nodeId === node.parallelId &&
        candidate.parallelBranch?.id === node.parallelBranchId;
      if (matches(run)) return [run];
      return (parallelExecution(node.parallelId)?.childRunIds ?? []).flatMap(
        (id) => {
          const child = runs.get(id);
          return child && matches(child) ? [child] : [];
        },
      );
    }
    if (run.parallelBranch) return [];
    if (node.batchId === run.batchNodeId) return [run];
    if (!node.batchId) return [];
    if (scopeCache.has(node.batchId)) return scopeCache.get(node.batchId)!;
    const parent = definition?.nodes.find((value) => value.id === node.batchId);
    const owners = parent ? scopes(parent) : [];
    const children = owners.flatMap((owner) =>
      (scoped(owner, node.batchId!)?.childRunIds ?? []).flatMap((id) => {
        const child = runs.get(id);
        return child && child.batchNodeId === node.batchId ? [child] : [];
      }),
    );
    scopeCache.set(node.batchId, children);
    return children;
  };
  const nodes: Record<string, NodeProgress> = {};
  for (const node of definition?.nodes ?? []) {
    const items = scopes(node).map((owner, index) => {
      const execution =
        node.kind === 'parallel' && owner.id === run.id
          ? parallelExecution(node.id)
          : scoped(owner, node.id);
      return {
        run: owner,
        execution,
        state: stateOf(owner, execution),
        index: owner.batchItemIndex ?? index,
      };
    });
    const states = items.map((item) => item.state);
    const state = aggregate(states);
    let label =
      node.batchId || toolTargets.has(node.id)
        ? counts(states) || 'Not started'
        : labels[state];
    let total: number | undefined, finished: number | undefined;
    if (node.kind === 'agent' && !node.batchId && state === 'running')
      label = 'Agent working';
    if (node.kind === 'agent' && state === 'waiting')
      label = node.batchId
        ? label
        : work.some(
              (assignment) =>
                assignment.executionId === items[0]?.execution?.id &&
                assignment.status === 'held',
            )
          ? 'Held for external blocker'
          : work.some(
                (w) =>
                  w.executionId === items[0]?.execution?.id &&
                  w.resourceBlocked,
              )
            ? 'Waiting for a resource'
            : 'Waiting for an agent';
    if (node.kind === 'agent' && !node.batchId) {
      const assignment = work.find(
        (w) => w.executionId === items[0]?.execution?.id,
      );
      if (assignment && needsManagedAttention(assignment))
        label = managedAttentionLabel(assignment);
      else if (
        assignment?.executor &&
        assignment.status === 'available' &&
        !assignment.resourceBlocked &&
        !assignment.budgetBlocked
      )
        label = 'Queued for automatic execution';
    }
    if (node.kind === 'wait' && state === 'waiting' && !node.batchId)
      label = 'Waiting for timer';
    if (node.kind === 'input' && state === 'waiting' && !node.batchId)
      label = node.humanInput
        ? 'Human input needed'
        : 'Waiting for external input';
    if (
      node.kind === 'agent' &&
      state === 'completed' &&
      !node.batchId &&
      items[0]?.execution?.port === 'timeout'
    )
      label = 'Timed out';
    if (
      (node.kind === 'batch' || node.kind === 'parallel') &&
      items.some((item) => item.execution)
    ) {
      const childStates: ProgressState[] = [];
      total = 0;
      let validInput = false;
      for (const item of items) {
        if (!item.execution) continue;
        let size: number;
        if (node.kind === 'parallel')
          size =
            item.execution.status === 'completed'
              ? item.execution.childRunIds.length
              : node.branches.length;
        else {
          let selected;
          try {
            selected = readPath(item.execution.input, node.itemsPath);
          } catch {
            continue;
          }
          if (!Array.isArray(selected)) continue;
          size = selected.length;
        }
        validInput = true;
        total += size;
        for (const id of item.execution.childRunIds) {
          const child = runs.get(id);
          if (child)
            childStates.push(
              child.status === 'running' || child.status === 'waiting'
                ? stateOf(child, child.executions.at(-1))
                : child.status,
            );
        }
      }
      finished = childStates.filter((value) => value === 'completed').length;
      const queued = Math.max(0, total - childStates.length);
      // Unscheduled items remain unstarted after a failure/cancellation, not active work.
      const remainder = queued
        ? `${queued} ${state === 'failed' || state === 'cancelled' ? 'not started' : 'queued'}`
        : '';
      if (validInput)
        label = [
          `${finished} of ${total} finished`,
          counts(childStates.filter((value) => value !== 'completed')),
          remainder,
        ]
          .filter(Boolean)
          .join(' · ');
    }
    if (
      !node.batchId &&
      items[0]?.execution?.resourceBlocked &&
      state === 'waiting'
    )
      label = 'Waiting for a resource';
    nodes[node.id] = { state, label, items, total, finished };
  }
  const current = run.executions.at(-1);
  const currentProgress = current && nodes[current.nodeId];
  let title =
    run.status === 'queued'
      ? 'Queued'
      : run.status === 'completed'
        ? 'Completed'
        : run.status === 'failed'
          ? 'Failed'
          : run.status === 'cancelled'
            ? 'Cancelled'
            : currentProgress?.state === 'running'
              ? current?.kind === 'agent'
                ? 'Agent working'
                : 'Running'
              : 'Waiting';
  const activeAssignments = work.filter(
    (assignment) =>
      assignment.status === 'available' &&
      !detachedBoundary(assignment.runId, run.id, runs) &&
      ['queued', 'running', 'waiting'].includes(
        runs.get(assignment.runId)?.status ?? '',
      ),
  );
  if (title === 'Waiting' && activeAssignments.length)
    title = activeAssignments.some(
      (w) => !w.budgetBlocked && !w.resourceBlocked,
    )
      ? 'Waiting for an agent'
      : activeAssignments.some((w) => !w.budgetBlocked && w.resourceBlocked)
        ? 'Waiting for a resource'
        : 'Budget blocked';
  if (
    title === 'Waiting' &&
    work.some(
      (assignment) =>
        assignment.status === 'held' &&
        !detachedBoundary(assignment.runId, run.id, runs),
    )
  )
    title = 'Held for external blocker';
  if (title === 'Waiting' && current?.resourceBlocked)
    title = 'Waiting for a resource';
  const attention = work.find(
    (w) => needsManagedAttention(w) && !detachedBoundary(w.runId, run.id, runs),
  );
  if (attention && ['queued', 'running', 'waiting'].includes(run.status))
    title = managedAttentionLabel(attention);
  const status = title;
  const nodeLabel =
    !['completed', 'cancelled'].includes(run.status) && current
      ? attention && ['queued', 'running', 'waiting'].includes(run.status)
        ? attention.label
        : current.label
      : undefined;
  if (nodeLabel !== undefined) title += ` · ${nodeLabel}`;
  return {
    nodes,
    runStates: Object.fromEntries(
      [...runs.values()].map((owner) => [
        owner.id,
        ['queued', 'running', 'waiting'].includes(owner.status)
          ? stateOf(owner, owner.executions.at(-1))
          : owner.status,
      ]),
    ),
    title,
    status,
    nodeLabel,
    detail:
      run.status === 'failed'
        ? run.error?.split('\n', 1)[0]?.slice(0, 240)
        : current?.kind === 'batch' || current?.kind === 'parallel'
          ? currentProgress?.label
          : current?.kind === 'wait' &&
              current.status === 'waiting' &&
              current.resumeAt
            ? `${current.nextCheckAt ? 'Checks again at' : 'Resumes at'} ${new Date(current.resumeAt).toLocaleString()}`
            : undefined,
  };
}
