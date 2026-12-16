import {
  agentAliasReference,
  eligiblePresetChoices,
  harnessPermissions,
  inheritsWorkflowHarnessSettings,
  InterlockError,
  presetPermissions,
  type Run,
  selectsPreset,
  usesDirectHarness,
  type WorkflowDefinition,
  type WorkRequest,
} from '@interlock/core';
import type { ContextContinuityGroups } from './contextContinuity.js';
import type { ExecutorManager } from './executors/manager.js';
import type { ModelAliases } from './modelAliases.js';

/** Resolves the harness, model, effort and permissions for an Agent assignment. */
export class AgentExecutorSettings {
  constructor(
    private readonly modelAliases: ModelAliases,
    private readonly executors: ExecutorManager,
    private readonly contextGroups: ContextContinuityGroups,
    private readonly options: { substituteOperation?: unknown },
  ) {}
  resolve(
    run: Run,
    definition: WorkflowDefinition,
    node: Extract<WorkflowDefinition['nodes'][number], { kind: 'agent' }>,
  ): Partial<WorkRequest> | undefined {
    if (node.executor === null) return {};
    const captures = run.modelAliasCaptures;
    const legacy = node.executorMode === undefined;
    const direct = usesDirectHarness(node, definition);
    const target = node.model ?? definition.agentModel;
    const aliasRef = agentAliasReference(node, definition);
    const alias = aliasRef
      ? captures
        ? this.modelAliases.capturedAlias(captures, aliasRef)
        : this.modelAliases.get(aliasRef)
      : undefined;
    const workflowRef = definition.agentModel;
    const workflowHasPreset =
      definition.agentModelMode === 'preset' ||
      (definition.agentModelMode !== 'literal' &&
        !!workflowRef &&
        (run.ignoredWorkflowModelAlias === workflowRef ||
          !!(captures
            ? this.modelAliases.capturedAlias(captures, workflowRef)
            : this.modelAliases.get(workflowRef))));
    const preset =
      !this.options.substituteOperation &&
      (selectsPreset(node, definition) ||
        (captures !== undefined && alias?.permissions !== undefined));
    const profiles = this.executors.profiles();
    const own = node.executor ?? definition.executor;
    // An owned helper without its own harness uses its caller's; presets keep their own choice.
    let fromCaller = !own && !!run.callerExecutor;
    let executor = own ?? run.callerExecutor;
    let model = target;
    let effort =
      node.effort !== undefined ? node.effort : definition.agentEffort;
    let effortSource: WorkRequest['executorEffortSource'] =
      node.effort === undefined ? 'workflow' : 'node';
    const configuredPermissions =
      node.permissions ?? definition.agentPermissions;
    const configuredPermissionSource: 'node' | 'workflow' = node.permissions
      ? 'node'
      : 'workflow';
    let permissions = configuredPermissions;
    let permissionSource: WorkRequest['executorPermissionsSource'] = direct
      ? permissions
        ? configuredPermissionSource
        : 'harness'
      : node.permissions
        ? 'node'
        : undefined;
    let selection: WorkRequest['modelAliasSelection'];

    if (direct && node.executor) {
      if (
        !inheritsWorkflowHarnessSettings(
          node.executor,
          definition.executor,
          workflowHasPreset,
        )
      ) {
        model = node.model;
        effort = node.effort;
      }
    } else if (aliasRef) {
      const candidates = this.modelAliases.expandCandidates(captures, aliasRef);
      if (preset) {
        const override = presetPermissions(
          alias?.permissions,
          configuredPermissions,
        );
        const binding = node.context.continuityGroup
          ? this.contextGroups.describe(run.id, node.context.continuityGroup)
              .session
          : undefined;
        const choices = alias && [
          ...eligiblePresetChoices(
            candidates,
            own,
            (id) =>
              !binding || binding.executorId === id
                ? this.executors.configuredPresetProfile(
                    profiles.find((profile) => profile.id === id),
                  )
                : undefined,
            override,
          ),
        ];
        // Probe in parallel but never select a fallback before its predecessors resolve.
        const readiness =
          choices &&
          choices.map((choice) =>
            this.executors.presetProfileReady(choice.profile),
          );
        const first =
          readiness && readiness.findIndex((ready) => ready !== false);
        if (
          typeof first === 'number' &&
          first >= 0 &&
          readiness &&
          readiness[first] === undefined
        )
          return undefined;
        const choice =
          choices && typeof first === 'number' && first >= 0
            ? choices[first]
            : undefined;
        if (!choice)
          throw new InterlockError(
            `Agent preset "${aliasRef}" has no eligible harness for ${node.label}.`,
          );
        executor = choice.executor;
        fromCaller = false;
        model = choice.candidate.model;
        selection = choice.candidate.modelAliasSelection;
        const inherited = harnessPermissions(
          choice.profile,
          this.executors.settings().defaultPermissions,
        );
        permissions = override ?? inherited.permissions;
        permissionSource = !override
          ? inherited.source
          : override === configuredPermissions
            ? configuredPermissionSource
            : 'preset';
        if (node.effort === undefined) {
          const inheritEffort =
            node.model === undefined ||
            inheritsWorkflowHarnessSettings(
              choice.executor,
              definition.executor,
              workflowHasPreset,
            );
          effort =
            choice.candidate.effort !== undefined
              ? choice.candidate.effort
              : inheritEffort
                ? definition.agentEffort
                : undefined;
          effortSource =
            choice.candidate.effort !== undefined && node.model
              ? 'node'
              : 'workflow';
        }
      } else if (legacy) {
        // Existing definitions keep alias-first routing, including the stored fallback
        // to the first candidate when a profile is disabled after run start.
        const candidate =
          candidates.find(
            (candidate) =>
              !candidate.profileId ||
              profiles.some(
                (profile) =>
                  profile.id === candidate.profileId && profile.enabled,
              ),
          ) ?? candidates[0];
        executor = candidate?.profileId ?? executor;
        if (candidate?.profileId) fromCaller = false;
        model = candidate?.model ?? model;
        selection = candidate?.modelAliasSelection;
        if (candidate?.effort !== undefined) {
          effort = candidate.effort;
          effortSource = 'node';
        }
      }
    }

    return {
      ...(selection ? { modelAliasSelection: selection } : {}),
      ...(model
        ? {
            executorModel: model,
            executorModelSource: node.model ? 'node' : 'workflow',
          }
        : {}),
      ...(executor
        ? {
            executor,
            ...(fromCaller ? { executorSource: 'caller' as const } : {}),
            ...(effort !== undefined
              ? { executorEffort: effort, executorEffortSource: effortSource }
              : {}),
            ...(permissions ? { executorPermissions: permissions } : {}),
            ...(permissionSource
              ? { executorPermissionsSource: permissionSource }
              : {}),
          }
        : {}),
    };
  }
}
