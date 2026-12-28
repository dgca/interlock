import { RunFolders, hasFolderGuard } from './runFolders.js';
import { AccessTokens } from './accessTokens.js';
import { EventTriggers } from './eventTriggers.js';
import { RunVersions } from './runVersions.js';
import { runDoctor } from './doctor.js';
import {
  agentScriptApprovalPolicy,
  configuredAllowedRoots,
} from './startupSettings.js';
import { generateWorkflowReport } from './report.js';
import {
  sourceQuiescence,
  scopeQuiescence,
  uncertainClaimCollection,
  type UncertainClaim,
  uncertainOperationCollection,
  type UncertainOperation,
} from './quiescence.js';
import { Stalls } from './stalls.js';
import { automationAccess } from './automationAccess.js';
import { AutomationTrust } from './automationTrust.js';
import { WorkflowTriggers } from './workflowTriggers.js';
import { PauseHolds } from './pauseHolds.js';
import { BackgroundScripts } from './backgroundScripts.js';
import { runAttention } from './runAttention.js';
import { Requests } from './requests.js';
import { WorkflowBoards } from './workflowBoards.js';
import { captureHumanInput } from './humanInput.js';
import { RunInspection } from './runInspection.js';
import { WorkflowAuthoring } from './workflowAuthoring.js';
import { WorkflowDeletion } from './workflowDeletion.js';
import { AgentExecutorSettings } from './agentExecutorSettings.js';
import { BackgroundScriptControl } from './backgroundScriptControl.js';
import { LocalOperations } from './localOperations.js';
import { WorkResources } from './workResources.js';
import { ExecutorManager } from './executors/manager.js';
export type {
  HarnessAdapter,
  HarnessRun,
  HarnessResult,
} from './executors/contracts.js';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { Store } from '@interlock/storage';
import { readBranchValue } from './nodeData.js';
export * from './nodeData.js';
import {
  agentAliasReference,
  assertContract,
  assertOwnPropertyContract,
  continuationLimitSchema,
  hasFailureRoute,
  HoldDeadlineError,
  InterlockError,
  isPollWait,
  modelReferences,
  readPath,
  resolveBindingFields,
  resolveFetch,
  resourceNamesSchema,
  ResultRejection,
  selectsPreset,
  workHoldRequestSchema,
  workResourceRequestSchema,
  type BudgetPolicy,
  type CancelRunTree,
  type ContextHandoffInput,
  type DoctorOptions,
  type DoctorReport,
  type DraftLayout,
  type Json,
  type NodeExecution,
  type ReportFilter,
  type ResultCheck,
  type Run,
  type RunCancellationPreview,
  type RunStartOptions,
  type ScriptOperation,
  type StartupSettings,
  type ToolCallInput,
  type Workflow,
  type WorkflowDefinition,
  type WorkflowNode,
  type WorkflowPositions,
  type WorkflowReport,
  type WorkHoldRequest,
  type WorkRequest,
  type WorkResourceRequest,
} from '@interlock/core';
import { ScriptApprovals } from './scriptApprovals.js';
import { RunStarts } from './runStarts.js';
import { StartCosts } from './startCosts.js';
import { automatedStarts } from './automatedStarts.js';
import { RunAdmission } from './runAdmission.js';
import { HistoryRetention } from './historyRetention.js';
import { RunHistory } from './runHistory.js';
import { TrialEnvironments } from './trialEnvironments.js';
import { ManagedWorkspaces } from './workspaces.js';
import { Continuation } from './continuation.js';
import { Prompts } from './prompts.js';
import { WorkflowMemory } from './memory.js';
import { Variables } from './variables.js';
import { ModelAliases } from './modelAliases.js';
export { ModelAliases } from './modelAliases.js';
import { VersionCleanup } from './versionCleanup.js';
import { WorkflowLibrary } from './workflowLibrary.js';
import { Ownership } from './ownership.js';
import { Testbench } from './testbench.js';
import { Simulations } from './simulation.js';
import { Usage } from './usage.js';
import { RunChains } from './runChains.js';
import { Budgets } from './budgets.js';
import { WorkHolds } from './workHolds.js';
import { ExternalInputs } from './externalInputs.js';
import { AssignmentSizes } from './assignmentSize.js';
import { ContextContinuityGroups } from './contextContinuity.js';
import { expiredClaimMessage } from './leases.js';

import { now, terminal, message } from './engineHelpers.js';
export type { Worker } from './engineTypes.js';
import { type Worker } from './engineTypes.js';
import { ToolCalls } from './toolCalls.js';
import { StepCompletion } from './stepCompletion.js';
import { RunCreation } from './runCreation.js';
import { RunCancellation } from './runCancellation.js';
import { RunRetry } from './runRetry.js';
import { WorkClaims } from './workClaims.js';
import { OperationJobs } from './operationJobs.js';
import { ChildRuns } from './childRuns.js';
import { AgentWork } from './agentWork.js';
import { recoverInterruptedOperations } from './interruptedOperations.js';
export class Engine {
  readonly tokens: AccessTokens;
  readonly stalls: Stalls;
  readonly triggers: WorkflowTriggers;
  readonly history: RunHistory;
  readonly folders: RunFolders;
  readonly retention: HistoryRetention;
  readonly executors: ExecutorManager;
  readonly continuation: Continuation;
  readonly toolCalls: ToolCalls;
  readonly prompts: Prompts;
  readonly memory: WorkflowMemory;
  readonly variables: Variables;
  readonly modelAliases: ModelAliases;
  readonly versions: VersionCleanup;
  readonly library: WorkflowLibrary;
  readonly ownership: Ownership;
  readonly testbench: Testbench;
  readonly simulations: Simulations;
  readonly usage: Usage;
  private readonly chains: RunChains;
  readonly runVersions: RunVersions;
  readonly budgets: Budgets;
  readonly assignmentSizes: AssignmentSizes;
  readonly pauses: PauseHolds;
  readonly holds: WorkHolds;
  readonly externalInputs: ExternalInputs;
  readonly requests: Requests;
  readonly scriptApprovals: ScriptApprovals;
  readonly boards: WorkflowBoards;
  private readonly resources: WorkResources;
  readonly contextGroups: ContextContinuityGroups;
  private readonly starts: RunStarts;
  readonly startCosts: StartCosts;
  private readonly trials: TrialEnvironments;
  readonly workspaces: ManagedWorkspaces;
  private readonly inspection: RunInspection;
  private readonly authoring: WorkflowAuthoring;
  private readonly deletion: WorkflowDeletion;
  private readonly agentSettings: AgentExecutorSettings;
  private readonly operations: LocalOperations;
  private readonly scriptControl: BackgroundScriptControl;
  private readonly completion: StepCompletion;
  private readonly creation: RunCreation;
  readonly cancellation: RunCancellation;
  readonly retries: RunRetry;
  readonly claims: WorkClaims;
  private readonly operationJobs: OperationJobs;
  private readonly childRuns: ChildRuns;
  private readonly agentWork: AgentWork;
  private localJobs = new Map<string, AbortController>();
  private backgroundScripts: BackgroundScripts;
  private stopped = false;
  private listeners = new Set<() => void>();
  constructor(
    readonly store: Store,
    private cwd: string,
    private options: {
      trialRoot?: string;
      workspaceRoot?: string;
      allowedRoots?: string[];
      startupSettings?: StartupSettings;
      clock?: { now: () => number };
      substituteWorkflow?: (
        node: Extract<WorkflowNode, { kind: 'workflow' }>,
        execution: NodeExecution,
      ) => Promise<Json> | undefined;
      substituteOperation?: (
        node:
          | Extract<WorkflowNode, { kind: 'script' | 'fetch' }>
          | { kind: 'script' | 'fetch' },
        execution: NodeExecution,
      ) => Promise<Json>;
    } = {},
  ) {
    this.tokens = new AccessTokens(store, options.clock?.now);
    this.stalls = new Stalls(store, (run, type, message) =>
      this.event(run, type, message),
    );
    this.pauses = new PauseHolds(store, (run, hold) =>
      this.event(
        run,
        hold.releasedAt ? 'execution.pause_released' : 'execution.paused',
        `${hold.actor}: ${hold.releasedAt ? 'released pause' : 'paused'} ${hold.id}`,
      ),
    );
    this.backgroundScripts = new BackgroundScripts(store);
    this.scriptApprovals = new ScriptApprovals(
      store,
      {
        save: (run) => this.save(run),
        event: (run, message) => this.event(run, 'node.waiting', message),
      },
      agentScriptApprovalPolicy(options.startupSettings),
    );
    this.executors = new ExecutorManager(this, cwd);
    this.simulations = new Simulations(store, cwd);
    this.chains = new RunChains(store);
    this.toolCalls = new ToolCalls(store, {
      engine: this,
      definition: (run) => this.definition(run),
      save: (run) => this.save(run),
      event: (run, type, text) => this.event(run, type, text),
      fail: (run, execution, error) => this.fail(run, execution, error),
      withClaim: (id, token, action) => this.withClaim(id, token, action),
      cancel: (run, reason) =>
        this.cancellation.cancelOne(run, undefined, reason),
      paused: (run) => this.pauses.applicable(run.workflowId).length > 0,
    });
    this.continuation = new Continuation(
      store,
      (id) => this.inspection.overlayProjection(this.store.continuation(id)),
      (id) => this.quiescence(id),
    );
    this.externalInputs = new ExternalInputs(store, {
      run: (id) => this.run(id),
      node: (run, execution) => {
        const node = this.definition({
          ...run,
          version: execution.version ?? run.version,
        }).nodes.find((node) => node.id === execution.nodeId);
        if (node?.kind !== 'input')
          throw new InterlockError('External-input node definition not found');
        return node;
      },
      complete: (run, execution, node, value) =>
        this.finish(run, execution, node, value),
      save: (run) => this.save(run),
      event: (run, type, message) => this.event(run, type, message),
      pump: () => this.pump(),
      assertUnpaused: (run) => this.pauses.assert(run),
      paused: (run) => this.pauses.applicable(run.workflowId).length > 0,
    });
    this.requests = new Requests(store, this.externalInputs, (id) =>
      this.projectRun(id),
    );
    this.boards = new WorkflowBoards(store, this.requests, this, () =>
      this.notify(),
    );
    this.holds = new WorkHolds(
      store,
      (work, outcome) => this.usage.ended(work, outcome),
      (work) => {
        const node = this.definition(this.run(work.runId)).nodes.find(
          (n) => n.id === work.nodeId,
        );
        return node?.kind === 'agent' ? node.unclaimedTimeoutMs : undefined;
      },
      (runId, type, message) => this.event(this.run(runId), type, message),
    );
    this.prompts = new Prompts(store);
    this.memory = new WorkflowMemory(store, this);
    this.variables = new Variables(store);
    this.authoring = new WorkflowAuthoring(
      store,
      this.variables,
      this.prompts,
      this.scriptApprovals,
    );
    this.modelAliases = new ModelAliases(store, (id) =>
      this.executors.configuredPresetProfile(
        this.executors.profiles().find((profile) => profile.id === id),
      ),
    );
    this.assignmentSizes = new AssignmentSizes(store, this.prompts, (work) =>
      this.inspection.describeWork(work),
    );
    this.versions = new VersionCleanup(store);
    this.runVersions = new RunVersions(store, {
      input: (run, definition, value) => {
        const node = definition.nodes.find((node) => node.id === run.cursor)!;
        return node.inputBindings
          ? resolveBindingFields(
              node.inputBindings,
              this.bindingSource(run, value),
            )
          : value;
      },
      prompts: (definition, pins) => this.prompts.capture(definition, pins),
      validateCaptures: (run, definition) => {
        this.variables.capture(definition, run.variableCaptures ?? []);
        const explicitPresets = new Set(
          definition.nodes.flatMap((node) => {
            if (node.kind !== 'agent' || !selectsPreset(node, definition))
              return [];
            const ref = agentAliasReference(node, definition);
            return ref ? [ref] : [];
          }),
        );
        for (const ref of modelReferences(definition)) {
          const inherited = this.modelAliases.capturedAlias(
            run.modelAliasCaptures ?? [],
            ref,
          );
          if (inherited) continue;
          const originalLiteral =
            run.modelAliasCaptures !== undefined &&
            modelReferences(this.definition(run)).includes(ref) &&
            run.ignoredWorkflowModelAlias !== ref;
          if (
            explicitPresets.has(ref) ||
            (!originalLiteral &&
              this.modelAliases.requirement(ref) &&
              (run.ignoredWorkflowModelAlias !== ref ||
                this.modelAliases.usesReference(definition, ref)))
          )
            throw new InterlockError(
              `Model alias capture ${ref} is missing. Start a new run to capture it.`,
            );
        }
      },
      save: (run) => this.save(run),
      event: (run, type, message) => this.event(run, type, message),
      assertRunnable: (run) => this.versions.assertRunnable(run, true),
      handledWorkflowFailure: (run) =>
        Boolean(this.inspection.handledWorkflowFailure(run)),
    });
    this.ownership = new Ownership(store);
    this.library = new WorkflowLibrary(
      store,
      this.ownership,
      (id) =>
        this.executors.profiles().find((profile) => profile.id === id)?.name ??
        id,
    );
    this.usage = new Usage(store, (runId) => {
      this.budgets.refresh();
      this.resources.refresh();
      this.event(
        this.run(runId),
        'work.usage_reported',
        'Reported usage updated',
      );
    });
    this.budgets = new Budgets(store, this.usage, (runId, blocked) =>
      this.event(
        this.run(runId),
        'run.budget_updated',
        blocked
          ? 'Agent claims blocked by budget'
          : 'Budget updated; claim eligibility rechecked',
      ),
    );
    this.contextGroups = new ContextContinuityGroups(store, (runId) =>
      this.event(
        this.run(runId),
        'context.updated',
        'Context continuity binding updated',
      ),
    );
    this.resources = new WorkResources(store, (id, message) => {
      if (store.get('runs', id))
        this.event(this.run(id), 'work.resources', message);
    });
    this.starts = new RunStarts(store);
    this.startCosts = new StartCosts(store, this.usage, (run, text) =>
      this.event(run, 'run.cost_warning', text),
    );
    const automated = automatedStarts({
      store,
      starts: this.starts,
      costs: this.startCosts,
      budgets: this.budgets,
      workflow: (id) => this.workflow(id),
      run: (id) => this.run(id),
      newRun: (q, schedule, chain) =>
        this.newRun(
          q.workflowId,
          q.version,
          q.input,
          undefined,
          undefined,
          undefined,
          undefined,
          q,
          schedule,
          chain,
        ),
    });
    const trust = new AutomationTrust(store, (id) =>
      automationAccess(this, id),
    );
    this.triggers = new WorkflowTriggers(
      store,
      automated.schedule,
      new EventTriggers(store, automated.event, trust, (runId) =>
        this.quiescence(runId),
      ),
      trust,
    );
    this.history = new RunHistory(
      store,
      (ids) => this.starts.deleted(ids),
      (ids) => this.inspection.historyDeletionBlockers(ids),
      () =>
        queueMicrotask(() => this.listeners.forEach((listener) => listener())),
    );
    this.folders = new RunFolders(
      store,
      () => this.nowMs(),
      (id) => {
        const runs = store.sourceRunTree(id);
        return (
          scopeQuiescence(store, runs, id, new Set(this.localJobs.keys()))
            .quiescent &&
          !this.inspection.historyDeletionBlockers(
            new Set(runs.map((run) => run.id)),
            runs,
          ).length
        );
      },
      (run) => this.save(run),
      (run, error) => this.event(run, 'run.failed', error),
    );
    this.retention = new HistoryRetention(store, this.history);
    this.trials = new TrialEnvironments(store, options.trialRoot, () =>
      this.pump(),
    );
    this.workspaces = new ManagedWorkspaces(this, this.trials, options);
    this.testbench = new Testbench(
      store,
      {
        create: (workflowId, version, input, comparison, budget) => {
          const run = this.newRun(
            workflowId,
            version,
            input,
            undefined,
            undefined,
            comparison,
          );
          if (budget)
            this.budgets.set({ runId: run.id, expectedRevision: 0, budget });
          return this.run(run.id);
        },
        cancel: (id) => this.cancelTree(id),
      },
      this.usage,
      this.trials,
      this.modelAliases,
    );
    this.inspection = new RunInspection(
      store,
      (id) => this.run(id),
      this.localJobs,
      this.executors,
      this.resources,
      this.holds,
      this.chains,
      this.testbench,
      this.stalls,
      (id) => this.quiescence(id),
      (runId) => this.available(runId),
    );
    this.agentSettings = new AgentExecutorSettings(
      this.modelAliases,
      this.executors,
      this.contextGroups,
      options,
    );
    this.operations = new LocalOperations(
      store,
      (id) => this.run(id),
      (run) => this.save(run),
      (run, type, text) => this.event(run, type, text),
      (run) => this.definition(run),
      (run, input) => this.bindingSource(run, input),
      () => this.getAllowedRoots(),
      cwd,
      this.scriptApprovals,
      this.trials,
      this.workspaces,
      this.variables,
      this.backgroundScripts,
      () => this.stopped,
      () => this.executors,
      options.startupSettings,
    );
    this.scriptControl = new BackgroundScriptControl(
      store,
      (id) => this.run(id),
      (run) => this.save(run),
      (run, type, text) => this.event(run, type, text),
      (run) => this.definition(run),
      (run, execution, error) => this.fail(run, execution, error),
      (id) => this.cancelTree(id),
      this.variables,
      this.backgroundScripts,
      this.resources,
    );
    this.deletion = new WorkflowDeletion(
      store,
      (id) => this.workflow(id),
      this.testbench,
      this.simulations,
      this.executors,
      this.usage,
      this.chains,
      this.holds,
      this.budgets,
      this.contextGroups,
      this.resources,
      this.starts,
      this.retention,
      this.listeners,
    );
    this.creation = new RunCreation(
      store,
      options,
      (id) => this.workflow(id),
      (id) => this.run(id),
      (run) => this.save(run),
      (run, type, text) => this.event(run, type, text),
      (run) => this.definition(run),
      (id, afterCommit) => this.cancelTree(id, afterCommit),
      () => this.pump(),
      this.starts,
      this.versions,
      this.budgets,
      this.chains,
      this.testbench,
      this.prompts,
      this.variables,
      this.memory,
      this.modelAliases,
      this.usage,
    );
    this.cancellation = new RunCancellation(
      store,
      (id) => this.run(id),
      (run) => this.save(run),
      (run, type, text) => this.event(run, type, text),
      () => this.pump(),
      (id) => this.inspect(id),
      this.localJobs,
      this.backgroundScripts,
      this.resources,
      this.usage,
      this.holds,
      this.chains,
      this.inspection,
      this.continuation,
    );
    this.retries = new RunRetry(
      store,
      (id) => this.run(id),
      (run) => this.save(run),
      (run, type, text) => this.event(run, type, text),
      () => this.pump(),
      (id) => this.inspect(id),
      this.chains,
      this.inspection,
      this.versions,
      this.testbench,
      this.continuation,
    );
    this.claims = new WorkClaims(
      store,
      () => this.nowMs(),
      (id) => this.run(id),
      (run, type, text) => this.event(run, type, text),
      (run) => this.definition(run),
      () => this.pump(),
      (id) => this.inspect(id),
      (...args) => this.prepareResult(...args),
      (run, execution, error) => this.fail(run, execution, error),
      (id) => this.cancelTree(id),
      this.pauses,
      this.executors,
      this.trials,
      this.budgets,
      this.contextGroups,
      this.resources,
      this.usage,
      this.stalls,
      this.inspection,
      this.continuation,
    );
    this.operationJobs = new OperationJobs(
      store,
      options,
      () => this.stopped,
      () => this.nowMs(),
      () => this.now(),
      (id) => this.run(id),
      (run) => this.save(run),
      (run, type, text) => this.event(run, type, text),
      (run) => this.definition(run),
      () => this.pump(),
      (...args) => this.finish(...args),
      (...args) => this.fail(...args),
      (...args) => this.failOperation(...args),
      this.localJobs,
      this.listeners,
      this.operations,
      this.scriptApprovals,
      this.backgroundScripts,
      this.variables,
      this.trials,
      this.pauses,
      this.resources,
    );
    this.childRuns = new ChildRuns(
      store,
      (id) => this.run(id),
      (run) => this.save(run),
      (run) => this.definition(run),
      (...args) => this.newRun(...args),
      (...args) => this.finish(...args),
      (...args) => this.failWorkflow(...args),
      (...args) => this.cancelTree(...args),
      (run) => this.retries.resumeStep(run),
    );
    this.agentWork = new AgentWork(
      store,
      () => this.nowMs(),
      (run) => this.save(run),
      (run, type, text) => this.event(run, type, text),
      (run) => this.definition(run),
      (...args) => this.bindingSource(...args),
      (...args) => this.finish(...args),
      this.trials,
      this.workspaces,
      this.agentSettings,
      this.memory,
      this.contextGroups,
      this.budgets,
      this.resources,
    );
    this.completion = new StepCompletion(
      store,
      (id) => this.run(id),
      (run) => this.save(run),
      (run, type, text) => this.event(run, type, text),
      (run) => this.definition(run),
      (id) => this.cancelTree(id),
      (...args) => this.newRun(...args),
      this.chains,
      this.executors,
      this.resources,
    );
    for (const id of this.trials.recover()) this.cancelTree(id);
    // Deterministic ownership survives a lost process outcome. Background supervisors
    // keep their reservation while authenticated recovery establishes their result.
    for (const run of store.runScopes.withActiveResources()) {
      let changed = false;
      for (const execution of run.executions) {
        if (!execution.resourceActive) continue;
        if (
          run.status === 'running' &&
          execution.background &&
          ['launching', 'running', 'completed'].includes(
            execution.background.state,
          )
        )
          continue;
        // A committed retry backoff has no live process to protect.
        const backoff = execution.scriptRetry?.retryAt;
        this.resources.endExecution(run.id, execution, !backoff);
        changed = true;
      }
      if (changed) this.save(run);
    }
    recoverInterruptedOperations(store, this.resources, {
      save: (run) => this.save(run),
      fail: (run, execution, error) => this.fail(run, execution, error),
    });
  }
  nowMs(): number {
    return this.options.clock ? this.options.clock.now() : Date.now();
  }
  now(): string {
    return new Date(this.nowMs()).toISOString();
  }
  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  private notify() {
    queueMicrotask(() => this.listeners.forEach((listener) => listener()));
  }
  event(run: Run, type: string, text: string, boardColumnId?: string) {
    if (type === 'external_input.held' || type === 'external_input.released')
      this.stalls.hold(
        `input:${run.id}`,
        run.id,
        type === 'external_input.held',
      );
    const event = {
      id: randomUUID(),
      runId: run.id,
      type,
      message: text,
      ...(boardColumnId ? { boardColumnId } : {}),
      at: now(),
      ...this.projectRun(run.id, run),
    };
    this.store.put('events', event);
    this.triggers?.events.capture(run, event);
    this.notify();
  }
  private save(run: Run) {
    run.updatedAt = now();
    this.folders.track(run);
    this.store.put('runs', run);
  }
  get startupSettings() {
    return this.options.startupSettings;
  }
  getAllowedRoots(): string[] {
    return configuredAllowedRoots(this.store, this.options);
  }
  workflow(id: string) {
    return this.authoring.workflow(id);
  }
  describeWorkflow(workflow: Workflow) {
    return this.authoring.describeWorkflow(workflow);
  }
  saveLayout(input: {
    id: string;
    expectedRevision: number;
    positions: WorkflowPositions;
  }) {
    return this.authoring.saveLayout(input);
  }
  authoringSummary(workflow: Workflow) {
    return this.authoring.authoringSummary(workflow);
  }
  run(id: string) {
    const run = this.store.get<Run>('runs', id);
    if (!run) throw new InterlockError('Run not found');
    return run;
  }
  doctor(options?: DoctorOptions): Promise<DoctorReport> {
    return runDoctor(this, options);
  }
  report(filter: ReportFilter): WorkflowReport {
    return generateWorkflowReport(this.store, this, filter);
  }
  create(...args: Parameters<WorkflowAuthoring['create']>): Workflow {
    return this.authoring.create(...args);
  }
  update(id: string, patch: Parameters<WorkflowAuthoring['update']>[1]) {
    return this.authoring.update(id, patch);
  }
  restorePublished(
    input: Parameters<WorkflowAuthoring['restorePublished']>[0],
  ) {
    return this.authoring.restorePublished(input);
  }
  validateDraft(id: string, candidate?: unknown) {
    return this.authoring.validateDraft(id, candidate);
  }
  editDraft(
    id: string,
    draftRevision: number,
    edits: unknown,
    diagnosticsMode: 'all' | 'summary' = 'all',
    layout?: DraftLayout,
  ) {
    return this.authoring.editDraft(
      id,
      draftRevision,
      edits,
      diagnosticsMode,
      layout,
    );
  }
  createChild(input: Parameters<WorkflowAuthoring['createChild']>[0]) {
    return this.authoring.createChild(input);
  }
  useChildVersion(input: Parameters<WorkflowAuthoring['useChildVersion']>[0]) {
    return this.authoring.useChildVersion(input);
  }
  deleteWorkflow(id: string) {
    return this.deletion.deleteWorkflow(id);
  }
  clone(id: string, draftRevision?: number) {
    return this.authoring.clone(id, draftRevision);
  }
  publish(id: string | string[], cascade = false, publishedBy?: string) {
    return this.authoring.publish(id, cascade, publishedBy);
  }
  private newRun(...args: Parameters<RunCreation['newRun']>) {
    return this.creation.newRun(...args);
  }
  start(
    workflowId: string,
    input: Json,
    version?: number,
    budget?: BudgetPolicy,
    options?: RunStartOptions & { startedBy?: string },
  ) {
    return this.startCosts.attach(
      workflowId,
      this.inspect(this.startRun(workflowId, input, version, budget, options)),
    );
  }
  startSummary(
    workflowId: string,
    input: Json,
    version?: number,
    limit = 20,
    budget?: BudgetPolicy,
    options?: RunStartOptions & { startedBy?: string },
  ) {
    const bounded = continuationLimitSchema.parse(limit);
    return this.startCosts.attach(
      workflowId,
      this.continuation.summary(
        this.startRun(workflowId, input, version, budget, options),
        bounded,
      ),
    );
  }
  private startRun(...args: Parameters<RunCreation['startRun']>) {
    return this.creation.startRun(...args);
  }
  runAttention(requests = this.requests.current()) {
    return runAttention(requests);
  }
  projectRun(id: string, override?: Run) {
    return this.inspection.projectRun(id, override);
  }
  projectRuns<T extends { id: string }>(runs: T[]) {
    return this.inspection.projectRuns(runs);
  }
  inspect(id: string, includePendingRequests = false) {
    return this.inspection.inspect(id, includePendingRequests);
  }
  private definition(
    run: Pick<Run, 'workflowId' | 'version'>,
  ): WorkflowDefinition {
    const snapshot = this.store.getVersion(run.workflowId, run.version);
    if (!snapshot)
      throw new InterlockError('Published workflow version not found');
    return snapshot.definition;
  }
  private fail(...args: Parameters<StepCompletion['fail']>) {
    return this.completion.fail(...args);
  }
  private failOperation(...args: Parameters<StepCompletion['failOperation']>) {
    return this.completion.failOperation(...args);
  }
  private failWorkflow(...args: Parameters<StepCompletion['failWorkflow']>) {
    return this.completion.failWorkflow(...args);
  }
  private bindingSource(...args: Parameters<StepCompletion['bindingSource']>) {
    return this.completion.bindingSource(...args);
  }
  private prepareResult(...args: Parameters<StepCompletion['prepareResult']>) {
    return this.completion.prepareResult(...args);
  }
  private finish(...args: Parameters<StepCompletion['finish']>) {
    return this.completion.finish(...args);
  }
  private advance(run: Run): boolean {
    if (run.status === 'queued' || terminal(run.status)) return false;
    if (this.pauses.applicable(run.workflowId).length) {
      const pending = run.executions.at(-1);
      if (pending?.resourceBlocked) this.admitOperation(run, pending, false);
      return false;
    }
    const pending = run.executions.at(-1);
    if (!pending || terminal(pending.status)) this.runVersions.advance(run);
    const definition = this.definition(run),
      node = definition.nodes.find((n) => n.id === run.cursor)!;
    const workspace = this.workspaces.gate(run, definition);
    if (typeof workspace === 'boolean') return workspace;
    if (workspace && pending && !terminal(pending.status)) {
      this.fail(run, pending, workspace);
      return true;
    }
    let execution = run.executions.at(-1);
    const starting = !execution || terminal(execution.status);
    if (!execution || terminal(execution.status)) {
      const attempt = run.nextScriptAttempt;
      delete run.nextScriptAttempt;
      execution = {
        id: randomUUID(),
        version: run.version,
        nodeId: node.id,
        kind: node.kind,
        label: node.label,
        input: run.value,
        status: 'running',
        startedAt: now(),
        childRunIds: [],
        nextItem: 0,
        ...(attempt === undefined ? {} : { attempt }),
      };
      run.executions.push(execution);
      try {
        if (workspace) throw new InterlockError(workspace);
        if (!run.toolCall && node.batchId !== run.batchNodeId)
          throw new InterlockError('Execution cannot cross Batch groups');
        if (
          !run.toolCall &&
          (node.parallelId !== run.parallelBranch?.nodeId ||
            node.parallelBranchId !== run.parallelBranch?.id)
        )
          throw new InterlockError('Execution cannot cross Parallel branches');
        this.chargeStep(run, node, definition.maxSteps);
        const stageId = node.stageId ?? node.boardColumnId;
        const mapped = stageId
          ? this.store.workflowBoardStageColumn(run.workflowId, stageId)
          : undefined;
        const column =
          mapped === undefined && !node.stageId ? node.boardColumnId : mapped;
        this.event(run, 'node.started', node.label, column ?? undefined);
        if (node.inputBindings) {
          execution.originalInput = run.value;
          execution.input = resolveBindingFields(
            node.inputBindings,
            this.bindingSource(run, run.value),
          );
        }
        if (node.kind === 'entry')
          assertContract(definition.inputSchema, run.input, 'Workflow input');
        const assertInput =
          node.kind === 'parallel' ? assertOwnPropertyContract : assertContract;
        assertInput(node.inputSchema, execution.input, `${node.label} input`);
        if (
          (node.kind === 'script' ||
            node.kind === 'fetch' ||
            isPollWait(node)) &&
          node.resources?.length
        )
          execution.resources = resourceNamesSchema
            .parse(
              Object.values(
                resolveBindingFields(
                  Object.fromEntries(
                    node.resources.map((binding, i) => [String(i), binding]),
                  ),
                  this.bindingSource(run, execution.input),
                ),
              ),
            )
            .sort();
      } catch (error) {
        this.fail(run, execution, message(error));
        return true;
      }
    }
    try {
      if (node.kind === 'input') {
        if (execution.status === 'waiting') return false;
        if (node.humanInput)
          execution.humanInput = captureHumanInput(
            node.humanInput,
            execution.input,
          );
        execution.status = 'waiting';
        execution.externalInput = { revision: 0 };
        run.status = 'waiting';
        this.save(run);
        this.event(
          run,
          'node.waiting',
          `${node.label}: waiting for ${node.humanInput ? 'human' : 'external'} input`,
        );
        return true;
      }
      if (node.kind === 'agent')
        return this.agentWork.advanceAgent(run, execution, node, starting);
      if (isPollWait(node)) {
        if (!execution.nextCheckAt) {
          const started = this.nowMs();
          execution.nextCheckAt = new Date(started).toISOString();
          execution.resumeAt = execution.nextCheckAt;
          if (node.timing.timeoutMs !== undefined)
            execution.timeoutAt = new Date(
              started + node.timing.timeoutMs,
            ).toISOString();
          execution.status = 'waiting';
          run.status = 'waiting';
          this.save(run);
          this.event(
            run,
            'node.waiting',
            `${node.label}: checking every ${Math.round(node.timing.everyMs / 1000)}s${execution.timeoutAt ? ` until ${execution.timeoutAt}` : ''}`,
          );
        }
        if (
          !execution.resourceBlocked &&
          this.finishPollTimeout(run, execution, node)
        )
          return true;
        if (Date.parse(execution.nextCheckAt!) <= this.nowMs())
          this.admitOperation(run, execution);
        return false;
      }
      if (node.kind === 'wait') {
        if (!execution.resumeAt) {
          if (node.timing.kind === 'duration') {
            execution.resumeAt = new Date(
              this.nowMs() + node.timing.ms,
            ).toISOString();
          } else {
            const value = readPath(execution.input, node.timing.path);
            if (
              typeof value !== 'string' ||
              !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(
                value,
              ) ||
              !Number.isFinite(Date.parse(value)) ||
              new Date(value.slice(0, 10) + 'T00:00:00Z')
                .toISOString()
                .slice(0, 10) !== value.slice(0, 10)
            )
              throw new InterlockError(
                'Wait requires an ISO timestamp with a timezone, such as 2026-09-10T12:00:00Z',
              );
            execution.resumeAt = new Date(value).toISOString();
          }
          execution.status = 'waiting';
          run.status = 'waiting';
          this.save(run);
          this.event(
            run,
            'node.waiting',
            `${node.label}: waiting until ${execution.resumeAt}`,
          );
        }
        if (Date.parse(execution.resumeAt) > this.nowMs()) return false;
        this.finish(run, execution, node, execution.input);
        return true;
      }
      if (node.kind === 'script' || node.kind === 'fetch') {
        const held =
          node.kind === 'script'
            ? this.scriptApprovals.hold(run, execution, node)
            : undefined;
        if (held !== undefined) return held;
        let changed = starting;
        if (node.kind === 'fetch' && !execution.request) {
          execution.request = resolveFetch(node, execution.input);
          changed = true;
        }
        if (changed) this.save(run);
        this.admitOperation(run, execution);
        return false;
      }
      if (node.kind === 'workflow' && node.mode === 'detached')
        return this.childRuns.advanceDetached(run, execution, node);
      if (
        node.kind === 'workflow' &&
        this.options.substituteWorkflow &&
        execution
      ) {
        if (starting) this.save(run);
        const stepExecution = execution;
        const executionId = stepExecution.id;
        if (
          !stepExecution.childRunIds.length &&
          !this.localJobs.has(executionId)
        ) {
          const substituted = this.options.substituteWorkflow(
            node,
            stepExecution,
          );
          if (substituted) {
            const controller = new AbortController();
            this.localJobs.set(executionId, controller);
            void substituted
              .then(
                (output) => {
                  if (this.stopped) return;
                  this.store.transaction(() => {
                    const latest = this.run(run.id);
                    if (
                      latest.status !== 'running' ||
                      latest.executions.at(-1)?.id !== executionId
                    )
                      return;
                    const current = latest.executions.at(-1)!;
                    if (hasFailureRoute(node)) current.output = output;
                    try {
                      assertContract(
                        node.outputSchema,
                        output,
                        `${node.label}: workflow output`,
                      );
                      this.finish(latest, current, node, output);
                    } catch (error) {
                      if (hasFailureRoute(node)) {
                        this.failOperation(
                          latest,
                          current,
                          node,
                          message(error),
                          'output',
                        );
                      } else {
                        this.fail(latest, current, message(error));
                      }
                    }
                  });
                },
                (error) => {
                  if (this.stopped) return;
                  this.store.transaction(() => {
                    const latest = this.run(run.id);
                    if (
                      latest.status !== 'running' ||
                      latest.executions.at(-1)?.id !== executionId
                    )
                      return;
                    const current = latest.executions.at(-1)!;
                    if (hasFailureRoute(node)) {
                      this.failOperation(
                        latest,
                        current,
                        node,
                        message(error),
                        'child',
                      );
                    } else {
                      this.fail(latest, current, message(error));
                    }
                  });
                },
              )
              .finally(() => {
                this.localJobs.delete(executionId);
                this.pump();
              });
            return true;
          }
        } else if (this.localJobs.has(executionId)) {
          return false;
        }
      }
      if (node.kind === 'parallel')
        return this.advanceParallel(run, execution, node, starting);
      if (node.kind === 'workflow' || node.kind === 'batch')
        return this.childRuns.advanceWorkflowOrBatch(
          run,
          execution,
          node,
          starting,
          // advance's catch must fail the execution that dispatch put in place.
          (next) => (execution = next),
        );
      if (node.kind === 'switch') {
        const value = readBranchValue(run, execution, node.path);
        const port =
          node.cases.find((entry) => isDeepStrictEqual(value, entry.equals))
            ?.port ?? node.default;
        if (port === undefined)
          throw new InterlockError(
            `${node.label}: no case matched ${JSON.stringify(value)} ${node.path ? `at input field "${node.path}"` : 'for the whole input'}`,
          );
        this.finish(run, execution, node, execution.input, port);
        return true;
      }
      if (
        node.kind !== 'entry' &&
        node.kind !== 'exit' &&
        node.kind !== 'condition'
      )
        throw new InterlockError('Unsupported node type in published workflow');
      this.finish(
        run,
        execution,
        node,
        execution.input,
        node.kind === 'condition'
          ? isDeepStrictEqual(
              readBranchValue(run, execution, node.path),
              node.equals,
            )
            ? 'true'
            : 'false'
          : 'default',
      );
      return true;
    } catch (error) {
      this.fail(run, execution, message(error));
      return true;
    }
  }
  private chargeStep(run: Run, node: WorkflowNode, limit: number) {
    const owner = run.parallelBranch ? this.run(run.parentRunId!) : run;
    const branchSteps =
      (owner.parallelSteps ?? 0) + (run.parallelBranch ? 1 : 0);
    if (owner.executions.length + branchSteps > limit)
      throw new InterlockError(
        `Workflow step limit exceeded (${limit} steps); could not start ${node.label}`,
      );
    if (run.parallelBranch) {
      const group = owner.executions.at(-1);
      if (
        terminal(owner.status) ||
        group?.kind !== 'parallel' ||
        group.id !== run.parentExecutionId
      )
        throw new InterlockError(
          'Parallel branch no longer belongs to the active invocation',
        );
      owner.parallelSteps = branchSteps;
      // advance runs within the pump transaction, together with the branch execution.
      this.save(owner);
    }
  }
  private advanceParallel(...args: Parameters<ChildRuns['advanceParallel']>) {
    return this.childRuns.advanceParallel(...args);
  }
  restartBlockers() {
    const status = this.store.restartBlockers();
    return {
      ...status,
      busy:
        status.busy ||
        this.localJobs.size > 0 ||
        this.workspaces.busy ||
        this.trials.busy,
    };
  }
  stop() {
    if (this.stopped) return;
    void this.executors.stop();
    this.trials.stop();
    this.workspaces.stop();
    this.simulations.stop();
    this.continuation.stop();
    this.stopped = true;
    this.store.transaction(() => {
      for (const run of this.store.activeRuns()) {
        const execution = run.executions.at(-1);
        if (execution?.resourceActive && !execution.background) {
          this.resources.endExecution(run.id, execution, true);
          this.save(run);
        }
      }
    });
    for (const controller of this.localJobs.values()) controller.abort();
  }
  private admitOperation(...args: Parameters<OperationJobs['admitOperation']>) {
    return this.operationJobs.admitOperation(...args);
  }
  pump() {
    if (this.stopped) return;
    let rounds = 0;
    const continuedChains = new Set<string>();
    do {
      this.store.transaction(() => {
        this.refreshTerminalScripts();
        this.triggers.tick();
        this.pauses.refresh();
        this.budgets.refresh();
        this.resources.refresh();
        this.claims.expireDue();
        this.toolCalls.tick();
        let changed = true;
        while (changed && rounds++ < 2000) {
          this.pauses.refresh();
          this.budgets.refresh();
          this.resources.refresh();
          changed = this.testbench.advance();
          if (
            new RunAdmission(this.store).promote((run) =>
              this.event(run, 'run.admitted', 'Start admitted'),
            )
          )
            changed = true;
          const due = this.store.dueAgentExecutions(
            new Date(this.nowMs()).toISOString(),
          );
          // Earlier advances can cancel or resume descendants in this same pass.
          for (const { run, execution } of this.store.activeRunState()) {
            if (run.status === 'queued' || this.folders.pending(run.id))
              continue;
            if (
              execution?.status === 'waiting' &&
              execution.nodeId === run.cursor &&
              !execution.resourceBlocked &&
              (execution.kind === 'input' ||
                (execution.kind === 'agent' && !due.has(execution.id)) ||
                (execution.kind === 'wait' &&
                  execution.resumeAt &&
                  Date.parse(execution.resumeAt) > this.nowMs() &&
                  (!execution.timeoutAt ||
                    Date.parse(execution.timeoutAt) > this.nowMs())))
            )
              continue;
            const candidate = this.run(run.id);
            if (
              candidate.chain &&
              continuedChains.has(candidate.chain.rootRunId)
            )
              continue;
            const before = this.chains.read(candidate)?.latestRunId;
            if (this.advance(candidate)) changed = true;
            if (
              candidate.chain &&
              this.chains.read(candidate)?.latestRunId !== before
            )
              continuedChains.add(candidate.chain.rootRunId);
          }
        }
        this.resources.refresh();
      });
    } while (this.folders.prepare() && rounds < 2000);
    this.operationJobs.startDue();
    this.store.transaction(() => {
      this.stalls.tick();
      const attentionList = this.runAttention();
      const attention = new Set(attentionList.map((item) => item.runId));
      for (const item of attentionList) {
        if (!this.store.get('eventAttentionStates', item.runId)) {
          this.store.put('eventAttentionStates', {
            id: item.runId,
            runId: item.runId,
          });
          const run = this.run(item.runId);
          this.event(run, 'needs_attention', 'Run needs attention');
        }
      }
      for (const state of this.store.list<{ id: string }>(
        'eventAttentionStates',
      ))
        if (!attention.has(state.id))
          this.store.remove('eventAttentionStates', state.id);
      this.triggers.events.tick();
    });
    this.folders.tick();
    this.retention.tick();
    this.trials.pump(new Set(this.localJobs.keys()));
    this.workspaces.pump(new Set(this.localJobs.keys()));
  }
  quiescence(runId: string) {
    return sourceQuiescence(this.store, runId, new Set(this.localJobs.keys()));
  }
  private refreshTerminalScripts(
    ...args: Parameters<OperationJobs['refreshTerminalScripts']>
  ) {
    return this.operationJobs.refreshTerminalScripts(...args);
  }
  private finishPollTimeout(
    ...args: Parameters<OperationJobs['finishPollTimeout']>
  ) {
    return this.operationJobs.finishPollTimeout(...args);
  }
  available(runId?: string, options: { advance?: boolean } = {}) {
    if (options.advance !== false) this.pump();
    const within = (id: string): boolean => {
      if (!runId || id === runId) return true;
      const parent = this.run(id).parentRunId;
      return parent ? within(parent) : false;
    };
    return this.store
      .work('available')
      .filter(
        (w) =>
          !w.pauseBlocked &&
          !w.budgetBlocked &&
          !w.resourceBlocked &&
          !w.cwdBlocked &&
          within(w.runId),
      )
      .map((work) => this.inspection.describeWork(work));
  }
  workSummaries(runId?: string) {
    return this.inspection.workSummaries(runId);
  }
  manageWorkHold(input: WorkHoldRequest) {
    const q = workHoldRequestSchema.parse(input);
    if (q.action === 'history')
      return this.holds.history(q.workId, q.offset, q.limit);
    if (q.action === 'resume') this.executors.assertResume(q.workId);
    this.pump();
    try {
      return this.store.transaction(() => {
        const before = this.store.get<WorkRequest>('work', q.workId);
        const result = this.holds.change(q);
        if (
          result.applied &&
          q.action === 'hold' &&
          before?.status === 'claimed'
        )
          this.resources.end(before, 'held');
        if (result.applied && q.action === 'resume')
          this.executors.onWorkHoldResumed(q.workId, before);
        this.pauses.refresh();
        this.budgets.refresh();
        this.resources.refresh();
        return result;
      });
    } catch (error) {
      if (error instanceof HoldDeadlineError) {
        this.pump();
        throw new InterlockError(error.message);
      }
      throw error;
    }
  }
  manageWorkResources(input: WorkResourceRequest) {
    const q = workResourceRequestSchema.parse(input);
    if (q.action === 'inspect')
      return 'workId' in q
        ? {
            workId: q.workId,
            reservations: this.resources.forWork(q.workId),
            uncertainClaims: this.store
              .forWork<UncertainClaim>(uncertainClaimCollection, q.workId)
              .map(({ id: _id, ...claim }) => claim),
          }
        : {
            runId: q.runId,
            executionId: q.executionId,
            reservations: this.resources.forExecution(q.runId, q.executionId),
            uncertainOperations: this.store
              .forRuns<UncertainOperation>(
                uncertainOperationCollection,
                new Set([q.runId]),
              )
              .filter((operation) => operation.executionId === q.executionId)
              .map(({ id: _id, ...operation }) => operation),
          };
    this.pump();
    if (
      'executionId' in q &&
      this.localJobs.has(q.executionId) &&
      hasFolderGuard(this.store, q.runId, q.executionId)
    )
      throw new InterlockError(
        'Operation is active or still stopping. Wait for it to settle.',
      );
    const result = this.store.transaction(() =>
      'workId' in q
        ? this.resources.release(q.workId, q.expectedAttempt, q.actor)
        : this.resources.releaseExecution(
            q.runId,
            q.executionId,
            q.expectedAttempt,
            q.actor,
          ),
    );
    this.pump();
    return result;
  }
  handoffContext(input: ContextHandoffInput) {
    this.pump();
    return this.contextGroups.handoff(input);
  }
  claim(workId: string, worker: Worker, leaseSeconds?: number) {
    return this.claims.claim(workId, worker, leaseSeconds);
  }
  private withClaim<T>(
    id: string,
    token: string,
    action: (work: WorkRequest) => T,
  ): T {
    return this.claims.withClaim(id, token, action);
  }
  /** Run one Agent tool call under the caller's active claim and wait for its result. */
  callTool(input: ToolCallInput, signal?: AbortSignal) {
    return this.toolCalls.call(input, signal);
  }
  renew(id: string, token: string, leaseSeconds?: number) {
    return this.claims.renew(id, token, leaseSeconds);
  }
  preflightResult(id: string, token: string, output: Json): ResultCheck {
    return this.claims.preflightResult(id, token, output);
  }
  submit(id: string, token: string, output: Json) {
    return this.inspect(this.submitWork(id, token, output));
  }
  submitSummary(id: string, token: string, output: Json, limit = 20) {
    const bounded = continuationLimitSchema.parse(limit);
    const workRunId = this.submitWork(id, token, output);
    return {
      ...this.continuation.summary(
        this.inspection.lifecycleRunId(workRunId),
        bounded,
      ),
      workId: id,
      workRunId,
    };
  }
  private resultRejection(id: string, token: string, check: ResultCheck) {
    const work = this.store.get<WorkRequest>('work', id);
    return new ResultRejection(
      check,
      (work && expiredClaimMessage(work, token, this.run(work.runId).status)) ||
        '',
    );
  }
  private submitWork(id: string, token: string, output: Json) {
    this.pump();
    let runId: string;
    try {
      runId = this.store.transaction(() => {
        const check = this.preflightResult(id, token, output);
        if (!check.canSubmit) throw this.resultRejection(id, token, check);
        const work = this.store.get<WorkRequest>('work', id)!;
        if (work.status === 'completed') return work.runId;
        const run = this.run(work.runId),
          execution = run.executions.find((e) => e.id === work.executionId)!;
        const node = this.definition(run).nodes.find(
          (n) => n.id === work.nodeId,
        )!;
        this.toolCalls.settle(work, 'calling Agent submitted its result');
        this.finish(run, execution, node, output);
        this.usage.ended(work, 'completed');
        this.resources.end(work, 'completed');
        work.status = 'completed';
        work.output = output;
        this.store.put('work', work);
        return run.id;
      });
    } catch (error) {
      if (
        error instanceof ResultRejection &&
        error.resultCheck.code === 'expired'
      ) {
        // The lease can cross its deadline after the initial pump. Recover outside rollback.
        this.pump();
        throw this.resultRejection(
          id,
          token,
          this.preflightResult(id, token, output),
        );
      }
      throw error;
    }
    this.pump();
    return runId;
  }
  reportFailure(id: string, token: string, error: string) {
    return this.claims.reportFailure(id, token, error);
  }
  manageScript(request: ScriptOperation): {
    runId: string;
    executionId: string;
    status: NodeExecution['status'];
    background: NonNullable<NodeExecution['background']>;
  } {
    return this.scriptControl.manageScript(request);
  }
  private cancelTree(...args: Parameters<RunCancellation['cancelTree']>) {
    return this.cancellation.cancelTree(...args);
  }
  previewRunCancellation(input: RunCancellationPreview) {
    return this.inspection.previewRunCancellation(input);
  }
  cancelRunTree(input: CancelRunTree) {
    return this.cancellation.cancelRunTree(input);
  }
  cancel(id: string, scope: 'run' | 'chain' = 'run') {
    return this.cancellation.cancel(id, scope);
  }
  retry(id: string) {
    return this.retries.retry(id);
  }
}

export { runDoctor } from './doctor.js';
export { generateWorkflowReport } from './report.js';
