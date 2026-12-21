import {
  agentAliasReference,
  describeRule,
  eligiblePresetChoices,
  harnessPermissions,
  InterlockError,
  policyApprovalContent,
  presetPermissions,
  selectsPreset,
  type ExecutorPermissionMode,
  type ExecutorProfile,
  type PermissionSource,
  type PolicyApprovalDetails,
  type Workflow,
  type WorkflowDefinition,
  type WorkflowNode,
} from '@interlock/core';
import { scriptContentHash } from '@interlock/storage';
import type { Engine } from './index.js';
import { fingerprint } from './versionIdentity.js';

type Host = Pick<
  Engine,
  'store' | 'executors' | 'modelAliases' | 'scriptApprovals'
>;
type AgentAccess = {
  nodeId: string;
  label: string;
  executor?: string;
  harness?: ExecutorProfile['harness'];
  profileName?: string;
  permissions?: ExecutorPermissionMode;
  source?: PermissionSource;
  issue?: string;
  rules: string[];
};
type WorkflowAccess = PolicyApprovalDetails & {
  workflowId: string;
  name: string;
  version: number;
  workspaceFrom?: string;
  agents: AgentAccess[];
  warnings: string[];
};
type AccessContent = {
  workflowId: string;
  hash: string;
  kind: 'policy' | 'hook';
  label: string;
};
export type AutomationAccess = {
  workflowId: string;
  required: boolean;
  hasFullAccess: boolean;
  fingerprint: string;
  workflows: WorkflowAccess[];
  contents: AccessContent[];
  pending: AccessContent[];
};

function workspaceDetails(
  workspace: WorkflowDefinition['workspace'],
): PolicyApprovalDetails['workspace'] {
  if (!workspace) return;
  const { repository, baseRef, branch, hooks } = workspace;
  return {
    repository,
    baseRef,
    branch,
    hooks: (['afterCreate', 'beforeRemove'] as const).flatMap((name) => {
      const hook = hooks?.[name];
      return hook
        ? [
            {
              name,
              label:
                name === 'afterCreate'
                  ? 'After create hook'
                  : 'Before remove hook',
              language: hook.language ?? 'bash',
              command: hook.command,
            },
          ]
        : [];
    }),
  };
}

/**
 * Resolve the access of a new scheduled or event-triggered run without starting
 * it, probing harnesses or recording approvals. Only the root follows latest.
 * Descendants run the exact versions pinned when their parent was published.
 */
export function automationAccess(
  engine: Host,
  workflowId: string,
): AutomationAccess {
  const { store, executors, modelAliases, scriptApprovals } = engine;
  const workflows: WorkflowAccess[] = [];
  const seen = new Set<string>();
  const profiles = new Map(
    executors.profiles().map((profile) => [profile.id, profile]),
  );
  const { defaultPermissions } = executors.settings();
  const configuration: unknown[] = [];
  const contents: AccessContent[] = [];
  const pending: AccessContent[] = [];
  const contentKeys = new Set<string>();

  function reviewContent(
    workflow: WorkflowAccess,
    kind: AccessContent['kind'],
    label: string,
    content: Parameters<typeof scriptContentHash>[0],
  ) {
    const hash = scriptContentHash(content);
    const key = JSON.stringify([workflow.workflowId, hash]);
    if (contentKeys.has(key)) return;
    contentKeys.add(key);
    const item = { workflowId: workflow.workflowId, kind, label, hash };
    contents.push(item);
    if (!scriptApprovals.required(workflow.workflowId, content)) return;
    // The approval ledger is keyed by workflow and content, not by node.
    // Never grant a Script or polling check along with a matching hook.
    if (
      content.language !== 'permission-policy' &&
      store.sharesScriptContent(workflow.workflowId, content)
    ) {
      workflow.warnings.push(
        `${label} shares its content with a Script or polling check. Review it separately when the run requests approval.`,
      );
      return;
    }
    pending.push(item);
  }

  function agentsFor(
    definition: WorkflowDefinition,
    node: Extract<WorkflowNode, { kind: 'agent' }>,
    callerExecutor: string | undefined,
    hasWorkspace: boolean,
  ): AgentAccess[] {
    const base = { nodeId: node.id, label: node.label };
    if (node.executor === null) return [{ ...base, rules: [] }];
    const own = node.executor ?? definition.executor;
    const configured = node.permissions ?? definition.agentPermissions;
    const configuredSource = node.permissions ? 'node' : 'workflow';
    const ref = agentAliasReference(node, definition);
    const alias = ref ? modelAliases.get(ref) : undefined;
    if (alias)
      configuration.push([
        alias.id,
        alias.revision,
        alias.permissions,
        alias.candidates,
      ]);
    const preset =
      selectsPreset(node, definition) || alias?.permissions !== undefined;
    const override = presetPermissions(alias?.permissions, configured);

    function access(executor?: string): AgentAccess {
      if (!executor) return { ...base, rules: [] };
      const profile = profiles.get(executor);
      if (!profile)
        return {
          ...base,
          executor,
          rules: [],
          issue: 'Harness profile is missing.',
        };
      configuration.push(profile);
      const inherited = harnessPermissions(profile, defaultPermissions);
      const permissions = override ?? inherited.permissions;
      const source = !override
        ? inherited.source
        : override === configured
          ? configuredSource
          : 'preset';
      const issue = !profile.enabled
        ? 'Automatic execution is disabled for this profile.'
        : profile.harness === 'custom'
          ? 'Custom integrations enforce their own permissions.'
          : undefined;
      // Match the worktree and harness constraints in policyRequests.
      const rules =
        hasWorkspace && permissions === 'standard' && !issue
          ? (definition.permissionPolicy?.allow ?? [])
              .filter(
                (rule) => rule.kind !== 'tool' || profile.harness !== 'codex',
              )
              .map(describeRule)
          : [];
      return {
        ...base,
        executor,
        harness: profile.harness,
        profileName: profile.name,
        permissions,
        source,
        issue,
        rules,
      };
    }

    // Runtime availability and continuity bindings can select any eligible
    // preset fallback. Show every distinct harness, including higher privilege
    // fallbacks, rather than pinning a prediction of which will be ready.
    if (preset) {
      const choices = eligiblePresetChoices(
        alias?.candidates ?? [],
        own,
        (id) => executors.configuredPresetProfile(profiles.get(id)),
        override,
      );
      const ids = new Set(Array.from(choices, (choice) => choice.executor));
      return ids.size
        ? Array.from(ids, access)
        : [
            {
              ...base,
              rules: [],
              issue: 'No eligible harness for this preset.',
            },
          ];
    }
    const legacy =
      node.executorMode === undefined ? alias?.candidates : undefined;
    const choice =
      legacy?.find(
        (candidate) =>
          !candidate.profileId || profiles.get(candidate.profileId)?.enabled,
      ) ?? legacy?.[0];
    return [access(choice?.profileId ?? own ?? callerExecutor)];
  }

  function visit(
    id: string,
    pinned?: number,
    parent?: {
      id: string;
      executor?: string;
      workspace?: string;
      detached: boolean;
    },
  ) {
    const workflow = store.get<Workflow>('workflows', id);
    if (!workflow) throw new InterlockError('Workflow not found');
    const version = pinned ?? workflow.latestVersion;
    const definition = store.getVersion(id, version)?.definition;
    if (!definition)
      throw new InterlockError(
        `Publish ${workflow.name} before enabling its automation.`,
      );
    // Owned helpers inherit only their waiting caller's workflow harness.
    // Independent and detached children still share the nearest worktree.
    const caller =
      parent &&
      !parent.detached &&
      workflow.ownerWorkflowId === parent.id &&
      !definition.executor
        ? parent.executor
        : undefined;
    const workspace = workspaceDetails(definition.workspace);
    const workspaceFrom = workspace ? undefined : parent?.workspace;
    const key = JSON.stringify([id, version, caller, workspaceFrom]);
    if (seen.has(key)) return;
    seen.add(key);
    configuration.push([key, definition]);
    const access: WorkflowAccess = {
      workflowId: id,
      name: workflow.name,
      version,
      workspace,
      workspaceFrom,
      agents: definition.nodes.flatMap((node) =>
        node.kind === 'agent'
          ? agentsFor(definition, node, caller, !!workspace || !!workspaceFrom)
          : [],
      ),
      rules: (definition.permissionPolicy?.allow ?? []).map(describeRule),
      warnings: [],
    };
    workflows.push(access);
    // Bind the resolved mode and source. A global default overridden by the
    // node, workflow, preset or harness cannot change this assignment.
    configuration.push(
      access.agents.map(({ nodeId, executor, permissions, source }) => ({
        nodeId,
        executor,
        permissions,
        source,
      })),
    );
    const policy = policyApprovalContent(definition);
    if (policy) reviewContent(access, 'policy', 'Permission policy', policy);
    for (const hook of workspace?.hooks ?? [])
      reviewContent(access, 'hook', hook.label, hook);
    for (const node of definition.nodes) {
      if (node.kind !== 'workflow') continue;
      if (node.version === null)
        throw new InterlockError(
          `Publish the workflow referenced by ${node.label} first.`,
        );
      visit(node.workflowId, node.version, {
        id,
        executor: definition.executor ?? caller,
        workspace: workspace ? workflow.name : workspaceFrom,
        detached: node.mode === 'detached',
      });
    }
  }

  visit(workflowId);
  const hasFullAccess = workflows.some((workflow) =>
    workflow.agents.some((agent) => agent.permissions === 'full-access'),
  );
  return {
    workflowId,
    workflows,
    contents,
    pending,
    hasFullAccess,
    required: hasFullAccess || contents.length > 0,
    fingerprint: fingerprint([configuration, contents]),
  };
}
