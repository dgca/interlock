import { z } from 'zod';
import { describeRule, type PermissionPolicy } from './permissionPolicy.js';

/**
 * Who must approve Script content before it runs. `imports` gates content that
 * arrived in an imported workflow; `imports_and_agents` also gates content an
 * agent added over MCP; `off` runs every Script without approval.
 */
export const scriptApprovalModeSchema = z.enum([
  'imports',
  'imports_and_agents',
  'off',
]);
export type ScriptApprovalMode = z.infer<typeof scriptApprovalModeSchema>;
export const scriptApprovalSettingsSchema = z
  .object({ mode: scriptApprovalModeSchema })
  .strict();
export const scriptApprovalTargetSchema = z
  .object({
    runId: z.string().min(1),
    executionId: z.string().min(1),
    expectedHash: z.string().min(1).optional(),
  })
  .strict();

export type ScriptContent = {
  language?: 'javascript' | 'bash';
  command: string;
};
export type DefinitionScript = ScriptContent & {
  nodeId: string;
  label: string;
};
type ScriptSource = {
  nodes: readonly {
    id: string;
    kind: string;
    label: string;
    language?: 'javascript' | 'bash';
    command?: string;
    executor?: string | null;
    permissions?: 'read-only' | 'standard' | 'full-access';
    timing?: {
      kind: string;
      check?: { kind: string } & Partial<ScriptContent>;
    };
  }[];
  workspace?: {
    repository?: string;
    baseRef?: string;
    branch?: string;
    hooks?: { afterCreate?: ScriptContent; beforeRemove?: ScriptContent };
  };
  permissionPolicy?: PermissionPolicy;
  agentPermissions?: 'read-only' | 'standard' | 'full-access';
  executor?: string;
};
const hookLabels = {
  afterCreate: 'Workspace hook after create',
  beforeRemove: 'Workspace hook before remove',
};

/** Every Script a definition can run: Script nodes, polling Wait checks and workspace hooks. */
export function definitionScripts(
  definition: ScriptSource,
): DefinitionScript[] {
  const hooks = Object.entries(definition.workspace?.hooks ?? {}).flatMap(
    ([name, hook]) =>
      typeof hook?.command === 'string'
        ? [
            {
              nodeId: `workspace.${name}`,
              label: hookLabels[name as keyof typeof hookLabels] ?? name,
              ...(hook.language ? { language: hook.language } : {}),
              command: hook.command,
            },
          ]
        : [],
  );
  return definition.nodes
    .flatMap((node) => {
      const content =
        node.kind === 'script'
          ? node
          : node.kind === 'wait' &&
              node.timing?.kind === 'poll' &&
              node.timing.check?.kind === 'script'
            ? node.timing.check
            : undefined;
      return typeof content?.command === 'string'
        ? [
            {
              nodeId: node.id,
              label: node.label,
              ...(content.language ? { language: content.language } : {}),
              command: content.command,
            },
          ]
        : [];
    })
    .concat(hooks);
}

/**
 * Distinct Scripts per workflow in an import, for review before importing,
 * followed by each distinct Git worktree setting, whose repository path comes
 * from the exporting machine.
 */
export function importedScripts(
  workflows: readonly {
    id?: string;
    ownerWorkflowId?: string | null;
    name: string;
    draft?: ScriptSource;
    versions?: readonly { definition: ScriptSource }[];
  }[],
) {
  return workflows.flatMap((workflow) => {
    const seen = new Set<string>();
    return [
      ...(workflow.draft ? [workflow.draft] : []),
      ...(workflow.versions ?? []).map((version) => version.definition),
    ]
      .flatMap(definitionScripts)
      .filter((script) => {
        const key = JSON.stringify([script.language ?? 'bash', script.command]);
        return !seen.has(key) && seen.add(key);
      })
      .map((script) => ({
        workflowName: workflow.name,
        label: script.label,
        language: script.language ?? 'bash',
        command: script.command,
      }));
  });
}
function importedWorkspaces(workflows: Parameters<typeof importedScripts>[0]) {
  return workflows.flatMap((workflow) => {
    const settings = [
      workflow.draft?.workspace,
      ...(workflow.versions ?? []).map((v) => v.definition.workspace),
    ].flatMap((w) =>
      w?.repository
        ? [
            {
              workflowName: workflow.name,
              repository: w.repository,
              baseRef: w.baseRef ?? 'HEAD',
              branch: w.branch ?? 'interlock/{runId}',
            },
          ]
        : [],
    );
    return settings.filter(
      (w, i) =>
        settings.findIndex((o) => JSON.stringify(o) === JSON.stringify(w)) ===
        i,
    );
  });
}
/** Each distinct permission policy, one line per allowed action. */
function importedPolicies(workflows: Parameters<typeof importedScripts>[0]) {
  return workflows.flatMap((workflow) => {
    const seen = new Set<string>();
    return [
      workflow.draft?.permissionPolicy,
      ...(workflow.versions ?? []).map((v) => v.definition.permissionPolicy),
    ].flatMap((policy) => {
      const rules = policy?.allow.map(describeRule) ?? [];
      const key = JSON.stringify(rules);
      return rules.length && !seen.has(key) && seen.add(key)
        ? [{ workflowName: workflow.name, rules }]
        : [];
    });
  });
}
/**
 * Each distinct agent permission setting of a workflow with Agent steps: its
 * own `agentPermissions`, if any, and the harness its Agents use by default.
 * `harness` is null when no step names one, so connected agents do the work.
 * An owned helper without one uses its owner's when the bundle includes the
 * owner; `harnessOwner` then names that owner.
 */
function importedAgentPermissions(
  workflows: Parameters<typeof importedScripts>[0],
) {
  return workflows.flatMap((workflow) => {
    const seen = new Set<string>();
    const owner = workflow.ownerWorkflowId
      ? workflows.find((w) => w.id === workflow.ownerWorkflowId)
      : undefined;
    // New runs use the owner's latest published version, else its draft.
    const ownerHarness =
      owner &&
      ((owner.versions?.length
        ? owner.versions[owner.versions.length - 1].definition
        : owner.draft
      )?.executor ??
        null);
    return [
      ...(workflow.draft ? [workflow.draft] : []),
      ...(workflow.versions ?? []).map((v) => v.definition),
    ].flatMap((definition) => {
      const agents = definition.nodes.filter((n) => n.kind === 'agent');
      if (!agents.length) return [];
      const inheritingManaged = agents.filter(
        (n) => !n.permissions && n.executor !== null,
      );
      const entries: {
        workflowName: string;
        nodeLabel?: string;
        agentPermissions?: 'read-only' | 'standard' | 'full-access';
        harness: string | null;
        harnessOwner?: string;
      }[] = [];
      const add = (entry: (typeof entries)[number]) => {
        const key = JSON.stringify(entry);
        if (seen.has(key)) return;
        seen.add(key);
        entries.push(entry);
      };
      if (
        inheritingManaged.length > 0 ||
        agents.every((n) => n.executor === null)
      ) {
        const own =
          inheritingManaged.length > 0
            ? (definition.executor ??
              inheritingManaged.find((n) => typeof n.executor === 'string')
                ?.executor ??
              null)
            : null;
        const inherited =
          inheritingManaged.length > 0 && !own && !!ownerHarness;
        add({
          workflowName: workflow.name,
          ...(definition.agentPermissions
            ? { agentPermissions: definition.agentPermissions }
            : {}),
          harness: inherited ? ownerHarness : own,
          ...(inherited ? { harnessOwner: owner.name } : {}),
        });
      }
      for (const agent of agents) {
        if (!agent.permissions || agent.executor === null) continue;
        const stepOwn = agent.executor ?? definition.executor ?? null;
        const stepInherited = !stepOwn && !!ownerHarness;
        add({
          workflowName: workflow.name,
          nodeLabel: agent.label,
          agentPermissions: agent.permissions,
          harness: stepInherited ? ownerHarness : stepOwn,
          ...(stepInherited ? { harnessOwner: owner.name } : {}),
        });
      }
      return entries;
    });
  });
}
/**
 * What a person reviews before importing: Scripts, Git worktree settings,
 * permission policies and agent permission levels.
 */
export const importReview = (
  workflows: Parameters<typeof importedScripts>[0],
) => ({
  scripts: importedScripts(workflows),
  workspaces: importedWorkspaces(workflows),
  policies: importedPolicies(workflows),
  agentPermissions: importedAgentPermissions(workflows),
});
