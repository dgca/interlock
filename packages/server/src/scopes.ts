import { TRPCError } from '@trpc/server';
import type { AccessTokenScope, AuthPrincipal } from '@interlock/core';

const ALL = ['execute', 'author', 'operate', 'admin'] as const;
const EXECUTE = ['execute', 'admin'] as const;
const EXECUTE_OPERATE = ['execute', 'operate', 'admin'] as const;
const EXECUTE_AUTHOR = ['execute', 'author', 'admin'] as const;
const AUTHOR = ['author', 'admin'] as const;
const AUTHOR_OPERATE = ['author', 'operate', 'admin'] as const;
const OPERATE = ['operate', 'admin'] as const;
const ADMIN = ['admin'] as const;

/** Central procedure scope map for tRPC, HTTP API, and MCP enforcement. */
export const procedureScopes: Readonly<
  Record<string, readonly AccessTokenScope[]>
> = {
  connection: ALL,

  // Access tokens (admin only)
  'tokens.list': ADMIN,
  'tokens.create': ADMIN,
  'tokens.revoke': ADMIN,

  // Script approvals (admin only)
  'scripts.settings': ADMIN,
  'scripts.saveSettings': ADMIN,
  'scripts.approve': ADMIN,

  // Proposals
  'proposals.create': EXECUTE_AUTHOR,
  'proposals.list': AUTHOR_OPERATE,
  'proposals.status': AUTHOR_OPERATE,
  'proposals.get': AUTHOR_OPERATE,
  'proposals.decide': ADMIN,
  'proposals.settings': ADMIN,
  'proposals.saveSettings': ADMIN,

  // Prices
  'prices.read': OPERATE,
  'prices.startCost': OPERATE,
  'prices.startWarning': OPERATE,
  'prices.set': ADMIN,
  'prices.setStartWarning': ADMIN,

  // Pull launcher
  'launcher.poll': EXECUTE,
  'launcher.complete': EXECUTE,
  'launcher.fail': EXECUTE,
  'launcher.appendTranscript': EXECUTE,
  'launcher.rotateCredential': ADMIN,

  // Remote runners (admin only)
  'runners.pending': ADMIN,
  'runners.approve': ADMIN,
  'runners.deny': ADMIN,

  // Triggers
  'triggers.read': AUTHOR_OPERATE,
  'triggers.list': AUTHOR_OPERATE,
  'triggers.inspect': AUTHOR_OPERATE,
  'triggers.attention': AUTHOR_OPERATE,
  'triggers.preview': AUTHOR,
  'triggers.manage': AUTHOR,
  'triggers.access': AUTHOR,
  'triggers.approveAndEnable': ADMIN,

  // Stalls
  'stalls.configure': OPERATE,
  'stalls.inspect': OPERATE,
  'stalls.manage': OPERATE,
  'stalls.settings': OPERATE,

  // Variables & model aliases
  'variables.read': AUTHOR,
  'variables.manage': AUTHOR,
  'modelAliases.read': AUTHOR,
  'modelAliases.mutate': AUTHOR,

  // Executors
  'executors.inspect': OPERATE,
  'executors.manage': OPERATE,
  'executors.models': OPERATE,
  'executors.profiles': OPERATE,
  'executors.receipt': OPERATE,
  'executors.settings': OPERATE,
  'executors.transcript': OPERATE,

  // Testbench
  'testbench.simulation': AUTHOR,
  'testbench.suites': AUTHOR,
  'testbench.suite': AUTHOR,
  'testbench.createSuite': AUTHOR,
  'testbench.updateSuite': AUTHOR,
  'testbench.preview': AUTHOR,
  'testbench.start': AUTHOR,
  'testbench.comparisons': AUTHOR,
  'testbench.report': AUTHOR,
  'testbench.case': AUTHOR,
  'testbench.trial': AUTHOR,
  'testbench.cleanupTrial': AUTHOR,
  'testbench.cancel': AUTHOR,
  'testbench.judge': AUTHOR,
  'testbench.evaluationPlan': AUTHOR,
  'testbench.recordEvaluation': AUTHOR,
  'testbench.suiteSimulations': AUTHOR,

  // Prompts
  'prompts.list': AUTHOR,
  'prompts.catalog': AUTHOR,
  'prompts.instructions': AUTHOR,
  'prompts.get': AUTHOR,
  'prompts.create': AUTHOR,
  'prompts.update': AUTHOR,
  'prompts.delete': AUTHOR,

  // Boards & board types
  'boards.list': AUTHOR_OPERATE,
  'boards.get': AUTHOR_OPERATE,
  'boards.view': AUTHOR_OPERATE,
  'boards.save': AUTHOR,
  'boards.assign': AUTHOR,
  'boards.settings': AUTHOR_OPERATE,
  'boards.hold': OPERATE,
  'boards.release': OPERATE,
  'boardTypes.list': AUTHOR,
  'boardTypes.get': AUTHOR,
  'boardTypes.save': AUTHOR,
  'boardTypes.delete': AUTHOR,

  // Memory
  'memory.read': AUTHOR_OPERATE,
  'memory.work': EXECUTE,
  'memory.manage': ADMIN,

  // Requests
  'requests.list': OPERATE,
  'requests.get': OPERATE,
  'requests.answer': OPERATE,

  // Workflows
  'workflows.list': AUTHOR_OPERATE,
  'workflows.folders': AUTHOR_OPERATE,
  'workflows.contract': AUTHOR_OPERATE,
  'workflows.dependencies': AUTHOR_OPERATE,
  'workflows.createFolder': AUTHOR,
  'workflows.renameFolder': AUTHOR,
  'workflows.removeFolder': AUTHOR,
  'workflows.moveToFolder': AUTHOR,
  'workflows.makeReusable': AUTHOR,
  'workflows.reusePreview': AUTHOR,
  'workflows.catalog': AUTHOR_OPERATE,
  'workflows.get': AUTHOR_OPERATE,
  'workflows.versions': AUTHOR_OPERATE,
  'workflows.clone': AUTHOR,
  'workflows.create': AUTHOR,
  'workflows.createChild': AUTHOR,
  'workflows.createSummary': AUTHOR,
  'workflows.delete': AUTHOR,
  'workflows.deleteVersions': AUTHOR,
  'workflows.discoverGithub': AUTHOR,
  'workflows.edit': AUTHOR,
  'workflows.export': AUTHOR,
  'workflows.exportDraft': AUTHOR,
  'workflows.import': AUTHOR,
  'workflows.importGithub': AUTHOR,
  'workflows.importStarter': AUTHOR,
  'workflows.previewImport': AUTHOR,
  'workflows.previewOwnership': AUTHOR,
  'workflows.previewVersionDeletion': AUTHOR,
  'workflows.publish': AUTHOR,
  'workflows.publishSummary': AUTHOR,
  'workflows.restorePublished': AUTHOR,
  'workflows.saveLayout': AUTHOR,
  'workflows.setOwner': AUTHOR,
  'workflows.starters': AUTHOR_OPERATE,
  'workflows.update': AUTHOR,
  'workflows.updateSummary': AUTHOR,
  'workflows.useChildVersion': AUTHOR,
  'workflows.validate': AUTHOR,

  // Runs
  'runs.get': EXECUTE_OPERATE,
  'runs.briefing': EXECUTE_OPERATE,
  'runs.result': EXECUTE_OPERATE,
  'runs.wait': EXECUTE_OPERATE,
  'runs.contextGroup': EXECUTE_OPERATE,
  'runs.handoffContext': EXECUTE_OPERATE,
  'runs.start': OPERATE,
  'runs.startSummary': OPERATE,
  'runs.list': OPERATE,
  'runs.summaries': OPERATE,
  'runs.find': OPERATE,
  'runs.attention': OPERATE,
  'runs.retry': OPERATE,
  'runs.retrySummary': OPERATE,
  'runs.cancel': OPERATE,
  'runs.cancelSummary': OPERATE,
  'runs.cancelTree': OPERATE,
  'runs.previewCancellation': OPERATE,
  'runs.budget': OPERATE,
  'runs.setBudget': OPERATE,
  'runs.usage': OPERATE,
  'runs.versionPolicy': OPERATE,
  'runs.setVersionPolicy': OPERATE,
  'runs.previewVersionMove': OPERATE,
  'runs.applyVersionMove': OPERATE,
  'runs.folderSettings': OPERATE,
  'runs.configureFolders': OPERATE,
  'runs.retentionSettings': OPERATE,
  'runs.configureRetention': OPERATE,
  'runs.retentionStatus': OPERATE,
  'runs.previewHistoryDeletion': OPERATE,
  'runs.deleteHistory': OPERATE,
  'runs.externalInput': OPERATE,
  'runs.externalInputStatus': OPERATE,
  'runs.script': OPERATE,

  // Pauses
  'pauses.list': OPERATE,
  'pauses.pause': OPERATE,
  'pauses.resume': OPERATE,

  // Work
  'work.callTool': EXECUTE,
  'work.claim': EXECUTE,
  'work.fail': EXECUTE,
  'work.failSummary': EXECUTE,
  'work.preflight': EXECUTE,
  'work.renew': EXECUTE,
  'work.reportUsage': EXECUTE,
  'work.size': EXECUTE,
  'work.submit': EXECUTE,
  'work.submitSummary': EXECUTE,
  'work.list': EXECUTE_OPERATE,
  'work.summaries': EXECUTE_OPERATE,
  'work.hold': EXECUTE_OPERATE,
  'work.resources': EXECUTE_OPERATE,

  // Report & system
  'report.summary': AUTHOR_OPERATE,
  'report.dashboard': AUTHOR_OPERATE,
  'system.doctor': AUTHOR_OPERATE,
  'system.report': AUTHOR_OPERATE,
  'system.workflowSync': ADMIN,
};

/** Returns allowed scopes for a procedure path, defaulting unknown paths to admin-only. */
export function allowedScopesForProcedure(
  path: string,
): readonly AccessTokenScope[] {
  return procedureScopes[path] ?? ADMIN;
}

/** Whether a token scope may invoke the given router procedure path. */
export function scopeAllowsProcedure(
  scope: AccessTokenScope,
  path: string,
): boolean {
  return scope === 'admin' || allowedScopesForProcedure(path).includes(scope);
}

/** Instance-wide executor profile/settings writes require admin scope. */
export function assertExecutorManageScope(
  principal: AuthPrincipal | undefined,
  rawInput: unknown,
): void {
  if (!principal || principal.scope === 'admin') return;
  const action =
    rawInput && typeof rawInput === 'object' && 'action' in rawInput
      ? (rawInput as { action?: unknown }).action
      : undefined;
  if (action === 'save' || action === 'save_settings') {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message: `Access token scope "${principal.scope}" cannot perform executors.manage action "${action}".`,
    });
  }
}
