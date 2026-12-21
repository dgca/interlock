import { z } from 'zod';

/**
 * Programs that run other programs or change how later words are read. A rule
 * naming one would allow anything, so no rule may start with one.
 */
export const unsafeCommandHeads = new Set([
  'sh',
  'bash',
  'zsh',
  'dash',
  'ksh',
  'fish',
  'csh',
  'tcsh',
  'env',
  'sudo',
  'doas',
  'su',
  'eval',
  'exec',
  'source',
  '.',
  'command',
  'builtin',
  'xargs',
  'nohup',
  'time',
  'timeout',
  'nice',
  'watch',
  'cd',
  'pushd',
  'popd',
  'export',
  'alias',
  'set',
]);
const patternWord = /^[A-Za-z0-9_@%+=:,./^-]+$/;

/** Problem with a command pattern, or undefined when it is usable. */
export function commandPatternError(pattern: string) {
  const words = pattern.trim().split(/\s+/);
  if (!words[0] || words[0] === '*' || words[0].includes('='))
    return 'Start with a program name';
  if (unsafeCommandHeads.has(words[0].split('/').at(-1)!))
    return `A rule cannot start with ${words[0]}: it can run any command`;
  const bad = words.find(
    (word, index) =>
      !(word === '*' && index === words.length - 1) && !patternWord.test(word),
  );
  return bad
    ? `Use plain words, with * only as the last word, not ${bad}`
    : undefined;
}

const permissionRuleSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('read') }).strict(),
  z.object({ kind: z.literal('edit') }).strict(),
  z
    .object({
      kind: z.literal('command'),
      pattern: z
        .string()
        .trim()
        .min(1)
        .max(300)
        .superRefine((pattern, context) => {
          const message = commandPatternError(pattern);
          if (message) context.addIssue({ code: 'custom', message });
        }),
    })
    .strict(),
  z
    .object({
      kind: z.literal('tool'),
      name: z
        .string()
        .trim()
        .min(1)
        .max(200)
        .regex(/^[A-Za-z0-9_.:-]+$/, 'Use the harness tool name'),
    })
    .strict(),
]);
export type PermissionRule = z.infer<typeof permissionRuleSchema>;

export const permissionPolicySchema = z
  .object({ allow: z.array(permissionRuleSchema).max(200) })
  .strict()
  .describe(
    'Managed Agent actions to allow without asking, inside the run workspace only. Other actions still ask.',
  );
export type PermissionPolicy = z.infer<typeof permissionPolicySchema>;

/** What a harness asks permission for, described the same way for every harness. */
export type PermissionAction =
  | { kind: 'read'; paths: string[] }
  | { kind: 'edit'; paths: string[] }
  | { kind: 'command'; command: string; cwd: string }
  | { kind: 'tool'; name: string };

/** The settings that decide where a policy applies, approved with it. */
type PolicyScope = {
  permissionPolicy?: PermissionPolicy;
  workspace?: {
    repository: string;
    baseRef: string;
    branch: string;
    hooks?: object;
  };
};
/** Exact review scope, including worktree hooks even without any allow rules. */
export function policyApprovalScope(definition: PolicyScope) {
  const { permissionPolicy: policy, workspace } = definition;
  return {
    ...(policy ?? { allow: [] }),
    ...(workspace
      ? {
          workspace: {
            repository: workspace.repository,
            baseRef: workspace.baseRef,
            branch: workspace.branch,
            ...(workspace.hooks ? { hooks: workspace.hooks } : {}),
          },
        }
      : {}),
  };
}

/** Only an actual policy has a policy approval record. Preserve its stored format. */
export function policyApprovalContent(definition: PolicyScope) {
  return definition.permissionPolicy?.allow.length
    ? {
        language: 'permission-policy' as const,
        command: JSON.stringify(policyApprovalScope(definition), null, 2),
      }
    : undefined;
}

interface PolicyApprovalHook {
  name: 'afterCreate' | 'beforeRemove';
  label: string;
  language: 'bash' | 'javascript';
  command: string;
}

export interface PolicyApprovalDetails {
  rules: string[];
  workspace?: {
    repository: string;
    baseRef: string;
    branch: string;
    hooks: PolicyApprovalHook[];
  };
}

const hookLabels: Record<PolicyApprovalHook['name'], string> = {
  afterCreate: 'After create hook',
  beforeRemove: 'Before remove hook',
};

/** Parse stored permission-policy approval JSON into structured sections. */
export function parsePolicyApproval(
  command: string,
): PolicyApprovalDetails | undefined {
  try {
    const content = JSON.parse(command) as PolicyScope['permissionPolicy'] & {
      workspace?: {
        repository: string;
        baseRef: string;
        branch: string;
        hooks?: Record<string, { language?: string; command?: string }>;
      };
    };
    const rules = permissionPolicySchema
      .parse({ allow: content.allow })
      .allow.map(describeRule);
    const ws = content.workspace;
    if (!ws) return { rules };
    const hooks: PolicyApprovalHook[] = [];
    for (const name of ['afterCreate', 'beforeRemove'] as const) {
      const hook = ws.hooks?.[name];
      if (hook && typeof hook.command === 'string' && hook.command.length > 0) {
        hooks.push({
          name,
          label: hookLabels[name],
          language: hook.language === 'javascript' ? 'javascript' : 'bash',
          command: hook.command,
        });
      }
    }
    return {
      rules,
      workspace: {
        repository: ws.repository,
        baseRef: ws.baseRef,
        branch: ws.branch,
        hooks,
      },
    };
  } catch {
    return undefined;
  }
}

/** Readable lines for approval content: rules, worktree, and hook commands. */
export function describePolicyContent(command: string) {
  const details = parsePolicyApproval(command);
  if (!details) return command;
  const lines = [...details.rules];
  if (!details.workspace) {
    lines.push(
      'No worktree configured here. Rules can still apply in a caller’s managed worktree.',
    );
    return lines.join('\n');
  }
  lines.push(
    `Only in a worktree of ${details.workspace.repository} from ${details.workspace.baseRef} on branch ${details.workspace.branch}`,
  );
  for (const hook of details.workspace.hooks) {
    lines.push(`${hook.label} (${hook.language}):`);
    lines.push(hook.command);
  }
  return lines.join('\n');
}

/** One line per rule, as people read it in previews and approval requests. */
export function describeRule(rule: PermissionRule) {
  if (rule.kind === 'read') return 'Read files in the workspace';
  if (rule.kind === 'edit') return 'Create and edit files in the workspace';
  if (rule.kind === 'command') return `Run: ${rule.pattern}`;
  return `Use tool: ${rule.name}`;
}
