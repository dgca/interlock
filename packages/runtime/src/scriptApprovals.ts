import { createHash, randomUUID } from 'node:crypto';
import {
  definitionScripts,
  describePolicyContent,
  InterlockError,
  parsePolicyApproval,
  policyApprovalContent,
  policyApprovalScope,
  type NodeExecution,
  type Run,
  type ScriptApprovalMode,
  type ScriptContent,
  type Workflow,
  type WorkflowDefinition,
  type WorkflowNode,
} from '@interlock/core';
import {
  scriptApprovalId,
  scriptContentHash,
  type ScriptApproval,
  type Store,
} from '@interlock/storage';

type Settings = { id: string; mode: ScriptApprovalMode };
type Effects = {
  save: (run: Run) => void;
  event: (run: Run, message: string) => void;
};
const collection = 'scriptApprovals';
/** Content a person approves: Scripts, and a permission policy, which grants an agent actions. */
const approvalContents = (definition: WorkflowDefinition) => [
  ...definitionScripts(definition),
  ...[policyApprovalContent(definition)].flatMap((policy) =>
    policy
      ? [{ ...policy, nodeId: 'permissionPolicy', label: 'Permission policy' }]
      : [],
  ),
];

/** The content a waiting (or recently approved) step asks a person to approve, in its run's version. */
export function waitingApprovalContent(
  definition: WorkflowDefinition | undefined,
  execution: {
    nodeId: string;
    scriptApproval?: { hash: string };
    approvedScriptHash?: string;
  },
) {
  const scripts = definition ? approvalContents(definition) : [];
  const hash = execution.scriptApproval?.hash ?? execution.approvedScriptHash;
  // A workspace hook or policy holds the run's entry step under its hash.
  return (
    scripts.find((s) => s.nodeId === execution.nodeId) ??
    scripts.find(
      (s) =>
        (s.nodeId.startsWith('workspace.') ||
          s.nodeId === 'permissionPolicy') &&
        scriptContentHash(s) === hash,
    )
  );
}

/** What an approval is for, in every view that names it. */
export function approvalSubject(
  content: { nodeId: string; language?: string; command?: string } | undefined,
) {
  if (content?.language === 'permission-policy') {
    const parsed = content.command
      ? parsePolicyApproval(content.command)
      : undefined;
    if (parsed?.workspace?.hooks.length)
      return 'permission policy, worktree, and hooks';
    if (parsed?.workspace) return 'permission policy and worktree';
    return 'permission policy';
  }
  return content?.nodeId.startsWith('workspace.')
    ? 'workspace hook'
    : 'imported Script';
}

/**
 * One-time approval of imported Script content. Approval is keyed by workflow
 * and content hash: content a person or agent writes has no pending record and
 * runs, and an edit of approved content is new content.
 */
export class ScriptApprovals {
  constructor(
    private store: Store,
    private effects?: Effects,
    private readonly enforced?: {
      requireAgentApproval: boolean;
      source: string;
    },
  ) {}

  settings(): {
    mode: ScriptApprovalMode;
    controlledByConfig?: boolean;
    source?: string;
  } {
    if (this.enforced?.requireAgentApproval)
      return {
        mode: 'imports_and_agents' as const,
        controlledByConfig: true as const,
        source: this.enforced.source,
      };
    const saved = this.store.get<Settings>('scriptApprovalSettings', 'library');
    return { mode: saved?.mode ?? 'imports' };
  }
  saveSettings(mode: ScriptApprovalMode) {
    if (this.enforced?.requireAgentApproval) {
      if (mode !== 'imports_and_agents')
        throw new InterlockError(
          'Script approval mode is enforced as imports_and_agents by the operator config (requireAgentScriptApproval). Change it in the config file and restart to relax it.',
        );
      return this.settings();
    }
    this.store.put<Settings>('scriptApprovalSettings', { id: 'library', mode });
    return this.settings();
  }

  /** The content hash when this Script must wait for approval. */
  required(
    workflowId: string,
    script:
      ScriptContent | NonNullable<ReturnType<typeof policyApprovalContent>>,
  ) {
    if (this.settings().mode === 'off') return undefined;
    const hash = scriptContentHash(script);
    const record = this.store.get<ScriptApproval>(
      collection,
      scriptApprovalId(workflowId, hash),
    );
    return record?.state === 'pending' ? hash : undefined;
  }

  /**
   * Hold a step whose Script needs approval. Returns undefined when it may run,
   * true when the hold starts now and false while it continues.
   */
  hold(run: Run, execution: NodeExecution, script: ScriptContent) {
    const hash = this.required(run.workflowId, script);
    const step = execution.kind === 'script';
    if (!hash) {
      if (execution.scriptApproval) {
        delete execution.scriptApproval;
        if (step) execution.status = run.status = 'running';
        this.effects?.save(run);
      }
      return undefined;
    }
    if (execution.scriptApproval?.hash === hash) return false;
    execution.scriptApproval = { hash, since: new Date().toISOString() };
    if (step) execution.status = run.status = 'waiting';
    this.effects?.save(run);
    this.effects?.event(run, `${execution.label}: waiting for Script approval`);
    return true;
  }

  /** The hash when a policy from an import or an agent waits for a person. */
  pendingPolicy(workflowId: string, definition: WorkflowDefinition) {
    const content = policyApprovalContent(definition);
    return content && this.required(workflowId, content);
  }

  /** Hold a run at its entry until imported workspace hooks or a policy are approved. */
  holdRun(
    run: Run,
    entry: WorkflowNode,
    hash: string,
    what = 'workspace hook',
  ) {
    const since = new Date().toISOString();
    run.executions.push({
      id: randomUUID(),
      version: run.version,
      nodeId: entry.id,
      kind: entry.kind,
      label: entry.label,
      input: run.value,
      status: 'waiting',
      startedAt: since,
      childRunIds: [],
      nextItem: 0,
      scriptApproval: { hash, since },
    });
    run.status = 'waiting';
    this.effects?.save(run);
    this.effects?.event(run, `Waiting for ${what} approval`);
    return true;
  }
  /**
   * Hold a new run at its entry while its permission policy waits for a person.
   * A run already past its entry keeps going; the policy does not apply to it
   * until approved. After approval, a hold moves on to pending workspace hooks.
   */
  policyGate(
    run: Run,
    definition: WorkflowDefinition,
    pendingHook: () => string | undefined,
  ): boolean | undefined {
    const hash = this.pendingPolicy(run.workflowId, definition);
    const held = run.executions.at(-1);
    if (held?.kind === 'entry' && held.scriptApproval) {
      if (hash) {
        // A hold whose hook was approved now shows the policy request instead.
        const current = this.store.get<ScriptApproval>(
          collection,
          scriptApprovalId(run.workflowId, held.scriptApproval.hash),
        );
        if (held.scriptApproval.hash !== hash && current?.state !== 'pending') {
          this.advanceRunHold(run, held, hash, 'permission policy');
        }
        return false;
      }
      const policy = policyApprovalContent(definition);
      if (!policy || held.scriptApproval.hash !== scriptContentHash(policy))
        return undefined;
      const hook = pendingHook();
      if (!hook) return this.releaseRun(run, held);
      return this.advanceRunHold(run, held, hook, 'workspace hook');
    }
    const entry = definition.nodes.find((n) => n.id === run.cursor);
    if (!hash || run.executions.length || entry?.kind !== 'entry')
      return undefined;
    return this.holdRun(run, entry, hash, 'permission policy');
  }

  /** Advance a held entry step to the next pending policy or workspace hook hash. */
  advanceRunHold(
    run: Run,
    entry: NodeExecution,
    hash: string,
    what = 'workspace hook',
  ) {
    if (entry.scriptApproval?.hash === hash) return false;
    entry.scriptApproval = { hash, since: new Date().toISOString() };
    this.effects?.save(run);
    this.effects?.event(run, `Waiting for ${what} approval`);
    return false;
  }

  releaseRun(run: Run, entry: NodeExecution) {
    if (entry.scriptApproval?.hash)
      entry.approvedScriptHash = entry.scriptApproval.hash;
    delete entry.scriptApproval;
    entry.status = run.status = 'running';
    this.effects?.save(run);
    return true;
  }

  /** Last check before a Script process starts. Relaunch monitoring is exempt. */
  assertApproved(run: Run, execution: NodeExecution, script: ScriptContent) {
    if (!execution.background && this.required(run.workflowId, script))
      throw new InterlockError(
        `${execution.label}: imported Script needs approval before it runs`,
      );
  }

  /** The stored draft and retained versions, before an import or edit replaces them. */
  definitions(workflowId: string): WorkflowDefinition[] {
    const workflow = this.store.get<Workflow>('workflows', workflowId);
    return workflow
      ? [
          workflow.draft,
          ...this.store.listVersions(workflowId).map((v) => v.definition),
        ]
      : [];
  }

  /** Record content new to this workflow as pending. Known and decided content is kept. */
  record(
    workflowId: string,
    previous: WorkflowDefinition[],
    next: WorkflowDefinition[],
    source: 'import' | 'agent' = 'import',
    policiesOnly = false,
  ) {
    const known = new Set(
      previous.flatMap((d) => approvalContents(d).map(scriptContentHash)),
    );
    const createdAt = new Date().toISOString();
    for (const script of next.flatMap(approvalContents)) {
      if (policiesOnly && script.language !== 'permission-policy') continue;
      const hash = scriptContentHash(script);
      const id = scriptApprovalId(workflowId, hash);
      if (known.has(hash) || this.store.get(collection, id)) continue;
      this.store.put<ScriptApproval>(collection, {
        id,
        workflowId,
        hash,
        state: 'pending',
        source,
        createdAt,
      });
    }
  }

  /** Capture imported workflows before an import, then record their new content. */
  importing(
    entries: {
      id: string;
      draft: WorkflowDefinition;
      versions: { definition: WorkflowDefinition }[];
    }[],
  ) {
    const previous = entries.map((entry) => this.definitions(entry.id));
    return () =>
      entries.forEach((entry, index) =>
        this.record(entry.id, previous[index], [
          entry.draft,
          ...entry.versions.map((version) => version.definition),
        ]),
      );
  }

  /** Carry unapproved content to a workflow copied from another one. */
  copyPending(fromId: string, toId: string) {
    for (const record of this.store.list<ScriptApproval>(collection))
      if (record.workflowId === fromId && record.state === 'pending')
        this.store.put<ScriptApproval>(collection, {
          ...record,
          id: scriptApprovalId(toId, record.hash),
          workflowId: toId,
        });
  }

  /**
   * Gate an agent's draft change when the library extends approval to agents.
   * A permission policy an agent writes always waits: it would grant itself actions.
   */
  recordAgentEdit(workflowId: string, previous: WorkflowDefinition[]) {
    const mode = this.settings().mode;
    if (mode === 'off') return;
    const workflow = this.store.get<Workflow>('workflows', workflowId);
    if (workflow)
      this.record(
        workflowId,
        previous,
        [workflow.draft],
        'agent',
        mode !== 'imports_and_agents',
      );
  }

  /** The Script a waiting (or approved) step runs, with its approval record. */
  step(run: Run, execution: NodeExecution) {
    // Use the execution's own version so readback survives later version moves.
    const version = this.store.getVersion(
      run.workflowId,
      execution.version ?? run.version,
    );
    const script = waitingApprovalContent(version?.definition, execution);
    if (!script) return undefined;
    const hash = scriptContentHash(script);
    return {
      ...script,
      hash,
      record: this.store.get<ScriptApproval>(
        collection,
        scriptApprovalId(run.workflowId, hash),
      ),
    };
  }

  private hookRecords(workflowId: string, definition: WorkflowDefinition) {
    const hooks = Object.values(definition.workspace?.hooks ?? {});
    return [...new Set(hooks.map(scriptContentHash))].flatMap(
      (hash) =>
        this.store.get<ScriptApproval>(
          collection,
          scriptApprovalId(workflowId, hash),
        ) ?? [],
    );
  }

  private publishedPolicy(workflowId: string) {
    const workflow = this.store.get<Workflow>('workflows', workflowId);
    if (!workflow) throw new InterlockError('Workflow not found');
    const version = this.store.getVersion(workflowId, workflow.latestVersion);
    if (!version) throw new InterlockError('Workflow has no published version');
    const scope = policyApprovalScope(version.definition);
    // The review hash pins this publication. Persisted approvals still use the
    // original per-workflow content hashes shared with the execution gates.
    const hash = createHash('sha256')
      .update(JSON.stringify({ workflowId, version: version.version, scope }))
      .digest('hex');
    const records = this.hookRecords(workflowId, version.definition);
    const policy = policyApprovalContent(version.definition);
    if (policy) {
      const record = this.store.get<ScriptApproval>(
        collection,
        scriptApprovalId(workflowId, scriptContentHash(policy)),
      );
      if (record) records.unshift(record);
    }
    // A previously approved policy must not hide a hook awaiting review.
    const current =
      records.find((record) => record.state === 'pending') ??
      records.sort((a, b) =>
        (b.approvedAt ?? '').localeCompare(a.approvedAt ?? ''),
      )[0];
    return { version, scope, hash, records, current };
  }

  inspectPolicy(workflowId: string) {
    const { version, scope, hash, current } = this.publishedPolicy(workflowId);
    return {
      workflowId,
      version: version.version,
      hash,
      state:
        this.settings().mode === 'off'
          ? 'disabled'
          : (current?.state ?? 'not_required'),
      source: current?.source,
      approvedAt: current?.approvedAt,
      workflowPermissions: version.definition.agentPermissions ?? 'inherited',
      permissionsNote:
        'Permission rules apply only under Standard permissions. Check inherited settings and Agent overrides. Full access skips Agent prompts but hooks may still require approval.',
      description: [
        ...(!scope.allow.length ? ['No permission rules.'] : []),
        describePolicyContent(JSON.stringify(scope)),
        ...(!Object.keys(scope.workspace?.hooks ?? {}).length
          ? ['No workspace hooks.']
          : []),
      ].join('\n'),
      scope,
    };
  }

  approvePolicy(target: {
    workflowId: string;
    expectedVersion: number;
    expectedHash: string;
  }) {
    return this.store.transaction(() => {
      const { version, hash, records, current } = this.publishedPolicy(
        target.workflowId,
      );
      if (
        version.version !== target.expectedVersion ||
        hash !== target.expectedHash
      )
        throw new InterlockError(
          'Published version or policy hash changed. Inspect the policy again before approving.',
        );
      if (!current || this.settings().mode === 'off')
        throw new InterlockError(
          'This workflow setup does not require approval',
        );
      const approvedAt =
        current.state === 'approved'
          ? current.approvedAt
          : this.approvePending(records);
      return {
        workflowId: target.workflowId,
        version: version.version,
        hash,
        state: 'approved' as const,
        approvedAt,
      };
    });
  }

  approve(target: { runId: string; executionId: string }) {
    const run = this.store.get<Run>('runs', target.runId);
    const execution = run?.executions.find((e) => e.id === target.executionId);
    const script = run && execution && this.step(run, execution);
    if (!run || !execution || !script?.record)
      throw new InterlockError('Script approval request not found');
    const record = script.record;
    if (record.state === 'approved') return record;
    return this.store.transaction(() => {
      const definition =
        script.language === 'permission-policy'
          ? this.store.getVersion(
              run.workflowId,
              execution.version ?? run.version,
            )?.definition
          : undefined;
      const hooks = definition
        ? this.hookRecords(run.workflowId, definition)
        : [];
      const approvedAt = this.approvePending([record, ...hooks]);
      this.store.touchRun(target.runId);
      return { ...record, state: 'approved' as const, approvedAt };
    });
  }

  private approvePending(records: ScriptApproval[]) {
    const approvedAt = new Date().toISOString();
    for (const record of records) {
      if (record.state === 'pending') {
        this.store.put<ScriptApproval>(collection, {
          ...record,
          state: 'approved',
          approvedAt,
        });
      }
    }
    return approvedAt;
  }
}
