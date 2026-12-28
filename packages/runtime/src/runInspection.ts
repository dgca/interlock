import { inspectFolder } from './runFolders.js';
import {
  InterlockError,
  previewRunCancellationSchema,
  type ManagedExecution,
  type ManagedWorkspace,
  type RunCancellationPreview,
  type Run,
  type RunAncestry,
  type WorkRequest,
  type WorkflowVersion,
} from '@interlock/core';
import type { ProjectionState, Store } from '@interlock/storage';
import { assignmentInstructions } from './agentInstructions.js';
import { attemptsCollection } from './executors/supervision.js';
import type { ExecutorManager } from './executors/manager.js';
import {
  type sourceQuiescence,
  uncertainClaimCollection,
  type UncertainClaim,
  uncertainOperationCollection,
  type UncertainOperation,
} from './quiescence.js';
import { discoverRunTree } from './runHistory.js';
import type { RunChains } from './runChains.js';
import { createRunProjector } from './runProjection.js';
import type { Stalls } from './stalls.js';
import type { Testbench } from './testbench.js';
import type { WorkHolds } from './workHolds.js';
import type { WorkResources } from './workResources.js';

const terminal = (s: string) =>
  ['completed', 'failed', 'cancelled'].includes(s);

/** Read only the bound definitions needed to label undispatched Parallel paths. */
function undispatchedParallelPaths(
  store: Store,
  runs: Run[],
  root: Run,
  rootDefinition: WorkflowVersion | undefined,
) {
  const definitions = new Map<string, WorkflowVersion | undefined>([
    [`${root.workflowId}:${root.version}`, rootDefinition],
  ]);
  const paths: Record<string, { id: string; key: string }[]> = {};
  for (const run of runs) {
    for (const execution of run.executions) {
      if (execution.kind !== 'parallel') continue;
      const version = execution.version ?? run.version;
      const key = `${run.workflowId}:${version}`;
      if (!definitions.has(key))
        definitions.set(key, store.getVersion(run.workflowId, version));
      const group = definitions
        .get(key)
        ?.definition.nodes.find((node) => node.id === execution.nodeId);
      if (
        group?.kind === 'parallel' &&
        group.branches.length > execution.nextItem
      )
        paths[execution.id] = group.branches.slice(execution.nextItem);
    }
  }
  return paths;
}

/** Read-only run, work and history projections the Engine exposes. */
export class RunInspection {
  constructor(
    private readonly store: Store,
    private readonly run: (id: string) => Run,
    private readonly localJobs: Map<string, AbortController>,
    private readonly executors: ExecutorManager,
    private readonly resources: WorkResources,
    private readonly holds: WorkHolds,
    private readonly chains: RunChains,
    private readonly testbench: Testbench,
    private readonly stalls: Stalls,
    private readonly quiescence: (
      runId: string,
    ) => ReturnType<typeof sourceQuiescence>,
    private readonly available: (runId?: string) => WorkRequest[],
  ) {}
  overlayProjection<T extends ProjectionState>(state: T): T {
    for (const execution of state.executions)
      if (execution.kind === 'wait' && this.localJobs.has(execution.id))
        execution.pollCheckRunning = true;
    for (const work of state.work)
      if (work.executor) work.managedExecution = this.executors.describe(work);
    return state;
  }
  projectRun(
    id: string,
    override?: Run,
    onCurrent?: (runId: string, executionId?: string) => void,
  ) {
    const children = override?.executions.at(-1)?.childRunIds ?? [];
    return createRunProjector(
      this.store,
      this.overlayProjection(this.store.currentProjection([id, ...children])),
      override,
      onCurrent,
    )(id);
  }
  projectRuns<T extends { id: string }>(runs: T[]) {
    const project = createRunProjector(
      this.store,
      this.overlayProjection(
        this.store.currentProjection(runs.map((run) => run.id)),
      ),
    );
    return runs.map((run) => ({ ...run, ...project(run.id) }));
  }
  inspect(id: string, full = false) {
    const run = this.run(id);
    const handledFailure = this.handledWorkflowFailure(run);
    if (run.batchNodeId && run.parentRunId && !run.parentExecutionId) {
      const invocation = this.store
        .get<Run>('runs', run.parentRunId)
        ?.executions.find((step) => step.childRunIds.includes(run.id));
      if (invocation) {
        run.parentExecutionId = invocation.id;
        run.batchItemIndex ??= invocation.childRunIds.indexOf(run.id);
      }
    }
    const ids = new Set([id]);
    const descendants = this.store
      .runTrees(ids)
      .filter((child) => child.id !== id);
    for (const child of descendants) ids.add(child.id);
    const folders = new Map<string, ReturnType<typeof inspectFolder>>();
    const folder = (owner: string) => {
      if (!folders.has(owner))
        folders.set(owner, inspectFolder(this.store, owner));
      return folders.get(owner);
    };
    const descendantWork = this.store
      .forRuns<WorkRequest>('work', ids)
      .map((work) => {
        const { token, ...visible } = this.describeWork(work, folder);
        // Full inspectors need exact request links, never the action payload or answers.
        const managed = visible.managedExecution;
        const pending =
          full && managed?.executionId && managed.pendingRequests
            ? this.store
                .get<ManagedExecution>(attemptsCollection, managed.executionId)
                ?.requests.filter((request) => request.state === 'pending')
                .map(({ id, kind, title }) => ({ id, kind, title }))
            : undefined;
        return {
          ...visible,
          ...(pending?.length ? { pendingAgentRequests: pending } : {}),
          ...(work.holdRevision
            ? { holdHistory: this.holds.history(work.id) }
            : {}),
        };
      });
    const definition = this.store.getVersion(run.workflowId, run.version);
    const chain = this.chains.read(run);
    const workspace = this.workspace(run);
    let currentVisit: { runId: string; executionId?: string } | undefined;
    const projected = this.projectRun(id, undefined, (runId, executionId) => {
      currentVisit = { runId, executionId };
    });
    return {
      runFolder: folder(id),
      currentVisit,
      ...(full
        ? {
            undispatchedParallelPaths: undispatchedParallelPaths(
              this.store,
              [run, ...descendants],
              run,
              definition,
            ),
          }
        : {}),
      run: { ...run, ...projected },
      ...(workspace ? { workspace } : {}),
      externalInputHeldByRunId: this.store.externalInputHoldOwner(run.id),
      ...(handledFailure ? { handledFailure } : {}),
      ...(chain
        ? {
            chain: {
              ...chain,
              latestStatus: this.run(chain.latestRunId).status,
            },
          }
        : {}),
      counterpartRunId: this.testbench.counterpart(run),
      descendants: descendants.map((child) => ({
        ...child,
        ...this.projectRun(child.id),
      })),
      descendantWork,
      definition: definition?.definition ?? null,
      definitionAvailable: Boolean(definition),
      work: descendantWork.filter((work) => work.runId === id),
      stalls: this.stalls.inspect(id),
      events: this.store.events(id),
      quiescence: this.quiescence(id),
      children: descendants.filter((child) => child.parentRunId === id),
    };
  }
  /** The managed worktree this run works in: its own, or its owner's. */
  private workspace(run: Run) {
    let current: Run | undefined = run;
    for (let depth = 0; current && depth < 64; depth++) {
      const w = this.store.get<ManagedWorkspace>('workspaces', current.id);
      if (w)
        return {
          path: w.path,
          branch: w.branch,
          state: w.state,
          ...(w.error ? { error: w.error } : {}),
        };
      const next: string | undefined =
        current.chain && current.chain.rootRunId !== current.id
          ? current.chain.rootRunId
          : current.parentRunId;
      current = next ? this.store.get<Run>('runs', next) : undefined;
    }
    return undefined;
  }
  handledWorkflowFailure(run: Run) {
    if (
      run.status !== 'failed' ||
      !run.parentRunId ||
      run.parentMode === 'detached'
    )
      return undefined;
    const parent = this.run(run.parentRunId);
    const caller = parent.executions.find(
      (execution) =>
        execution.kind === 'workflow' &&
        execution.port === 'failed' &&
        execution.childRunIds.includes(run.id),
    );
    return caller ? { runId: parent.id, executionId: caller.id } : undefined;
  }
  describeWork(
    work: WorkRequest,
    folder = (owner: string) => inspectFolder(this.store, owner),
  ): WorkRequest {
    const {
      expiredClaims: _receipts,
      holdReceipt: _holdReceipt,
      ...visible
    } = work;
    work = { ...visible, runFolder: folder(work.runId) };
    const reservations = work.resources?.length
      ? this.resources.forWork(work.id)
      : [];
    const managedExecution = this.executors.describe(work);
    work = {
      ...work,
      ...(managedExecution ? { managedExecution } : {}),
      ...(reservations.length ? { resourceReservations: reservations } : {}),
    };
    const instructions = assignmentInstructions(work, {
      lifecycleRunId: this.lifecycleRunId(work.runId),
    });
    return instructions
      ? { ...work, executionInstructions: instructions }
      : work;
  }
  lifecycleRunId(id: string) {
    let run = this.run(id);
    while (run.parentRunId && run.parentMode !== 'detached')
      run = this.run(run.parentRunId);
    return run.id;
  }
  workSummaries(runId?: string) {
    const ancestry = new Map<string, RunAncestry>();
    return this.available(runId).map((work) => ({
      id: work.id,
      runId: work.runId,
      ...this.store.runAncestry(work.runId, ancestry),
      nodeId: work.nodeId,
      label: work.label,
      status: work.status,
      context: work.context,
      ...(work.executor
        ? {
            executor: work.executor,
            ...(work.executorSource
              ? { executorSource: work.executorSource }
              : {}),
            ...(work.executorModel
              ? { executorModel: work.executorModel }
              : {}),
            ...(work.executorModelSource
              ? { executorModelSource: work.executorModelSource }
              : {}),
            ...(work.executorEffort !== undefined
              ? {
                  executorEffort: work.executorEffort,
                  executorEffortSource: work.executorEffortSource,
                }
              : {}),
            ...(work.executorPermissions
              ? { executorPermissions: work.executorPermissions }
              : {}),
            managedExecution: this.executors.describe(work),
          }
        : {}),
      ...(work.trialEnvironment
        ? { trialEnvironmentId: work.trialEnvironment.id }
        : {}),
      ...(work.continuity ? { continuity: work.continuity } : {}),
      attempt: work.attempt,
      ...(work.resources ? { resources: work.resources } : {}),
      maxAttempts: work.maxAttempts,
      maxLeaseExpiries: work.maxLeaseExpiries,
      failureCount: work.failureCount,
      leaseExpiryCount: work.leaseExpiryCount,
      ...(work.holdRevision ? { holdRevision: work.holdRevision } : {}),
      ...(work.heldClaimCount ? { heldClaimCount: work.heldClaimCount } : {}),
      maxExecutionMs: work.maxExecutionMs,
      claimedAt: work.claimedAt,
      lastActivityAt: work.lastActivityAt,
      leaseSeconds: work.leaseSeconds,
      availableUntil: work.availableUntil,
    }));
  }
  cancellationSelection(id: string, includeDetached: boolean) {
    return discoverRunTree(this.store.historyRuns(id), id, includeDetached);
  }
  cancellationReference(run: ReturnType<Store['historyRuns']>[number]) {
    return {
      id: run.id,
      workflowId: run.workflowId,
      workflowName: run.workflowName,
      status: run.status,
      ...(run.parentRunId ? { parentRunId: run.parentRunId } : {}),
      ...(run.parentMode === 'detached'
        ? { parentMode: 'detached' as const }
        : {}),
    };
  }
  previewRunCancellation(input: RunCancellationPreview) {
    const query = previewRunCancellationSchema.parse(input);
    return this.store.transaction(() => {
      const active = this.cancellationSelection(
        query.id,
        query.includeDetached,
      ).filter((run) => !terminal(run.status));
      const items = active
        .slice(query.offset, query.offset + query.limit)
        .map((run) => this.cancellationReference(run));
      return {
        rootRunId: query.id,
        includeDetached: query.includeDetached,
        items,
        total: active.length,
        offset: query.offset,
        nextOffset:
          query.offset + items.length < active.length
            ? query.offset + items.length
            : null,
        truncated:
          query.offset > 0 || query.offset + items.length < active.length,
      };
    });
  }
  historyDeletionBlockers(ids: Set<string>, runs = this.store.runTrees(ids)) {
    const { store } = this;
    const blockers: string[] = [];
    if (
      this.localJobs.size > 0 &&
      runs.some((run) =>
        run.executions.some((execution) => this.localJobs.has(execution.id)),
      )
    )
      blockers.push(
        'Native operations are still closing. Retry after they stop.',
      );
    if (
      runs.some((run) =>
        run.executions.some(
          (execution) =>
            execution.background &&
            ['launching', 'running', 'uncertain'].includes(
              execution.background.state,
            ),
        ),
      )
    )
      blockers.push(
        'Background Scripts must have a verified outcome or explicit stopped reconciliation before deleting history.',
      );
    if (
      runs.some((run) =>
        run.executions.some((execution) =>
          execution.childRunIds?.some((id) => !ids.has(id)),
        ),
      )
    )
      blockers.push(
        'Incomplete descendant history must be recovered before cleanup.',
      );
    try {
      this.executors.assertDelete(ids);
    } catch (error) {
      if (!(error instanceof InterlockError)) throw error;
      blockers.push(error.message);
    }
    if (
      store.forRuns<UncertainClaim>(uncertainClaimCollection, ids).length ||
      store.forRuns<UncertainOperation>(uncertainOperationCollection, ids)
        .length
    )
      blockers.push(
        'Uncertain claims or operations must be confirmed stopped before deleting history.',
      );
    if (
      store
        .pendingEventDeliveries()
        .some((delivery) => !delivery.runId && ids.has(delivery.sourceRunId))
    )
      blockers.push(
        'Pending lifecycle deliveries retain their source tree until dispatch or suppression.',
      );
    if (
      store
        .pendingScheduleFires()
        .some((fire) => fire.runId && ids.has(fire.runId)) ||
      store
        .pendingEventDeliveries()
        .some((delivery) => delivery.runId && ids.has(delivery.runId))
    )
      blockers.push(
        'Trigger outcomes must be observed before deleting history.',
      );
    if (
      store
        .queuedRuns()
        .some((run) =>
          run.admission?.after.some(
            (dependency) => dependency.runId && ids.has(dependency.runId),
          ),
        )
    )
      blockers.push(
        'Queued admission dependencies retain this history until promotion or cancellation.',
      );
    return blockers;
  }
}
