import { z } from 'zod';

// Tool profiles bound the MCP discovery an agent pays for. `all` keeps the
// complete tool set so existing client configurations see the same tools.
const mcpProfiles = ['all', 'execute', 'author', 'operate'] as const;
export type McpProfile = (typeof mcpProfiles)[number];

const inspect = [
  'get_run',
  'get_run_briefing',
  'get_run_result',
  'wait_for_run_change',
];

const execute = [
  ...inspect,
  'list_work',
  'claim_work',
  'renew_claim',
  'preflight_result',
  'submit_result',
  'fail_work',
  'call_work_tool',
  'manage_work_hold',
  'report_usage',
  'inspect_assignment_size',
  'manage_work_resources',
  'get_context_group',
  'handoff_context_group',
  'propose_workflow_change',
  'work_memory',
];

const author = [
  'doctor',
  'workflow_report',
  'list_workflows',
  'get_workflow',
  'export_workflow',
  'import_workflows',
  'create_workflow',
  'manage_workflow_folders',
  'update_workflow',
  'edit_workflow',
  'manage_workflow_draft',
  'read_workflow_proposals',
  'propose_workflow_change',
  'validate_workflow',
  'publish_workflow',
  'list_workflow_versions',
  'preview_workflow_ownership',
  'set_workflow_owner',
  'preview_version_deletion',
  'delete_workflow_versions',
  'delete_workflow',
  'list_prompts',
  'get_prompt',
  'create_prompt',
  'update_prompt',
  'delete_prompt',
  'read_variables',
  'manage_variables',
  'manage_model_aliases',
  'read_workflow_triggers',
  'manage_workflow_triggers',
  'read_workflow_boards',
  'manage_workflow_boards',
  'workflow_simulation',
  'read_test_suites',
  'save_test_suite',
  'preview_workflow_comparison',
  'start_workflow_comparison',
  'read_workflow_comparisons',
  'update_workflow_comparison',
];

const operate = [
  ...inspect,
  'doctor',
  'workflow_report',
  'list_workflows',
  'get_workflow',
  'read_workflow_boards',
  'read_workflow_triggers',
  'start_run',
  'list_runs',
  'retry_run',
  'manage_run_version',
  'manage_run_history',
  'list_work',
  'workflow_requests',
  'external_input',
  'preview_run_cancellation',
  'cancel_run',
  'cancel_run_tree',
  'manage_pause',
  'manage_work_hold',
  'manage_work_resources',
  'manage_stalls',
  'read_workflow_proposals',
  'manage_executors',
  'manage_script',
  'get_run_budget',
  'set_run_budget',
  'get_run_usage',
];

const members: Record<Exclude<McpProfile, 'all'>, ReadonlySet<string>> = {
  execute: new Set(execute),
  author: new Set(author),
  operate: new Set(operate),
};

export function parseMcpProfile(value: string | undefined): McpProfile {
  if (value === undefined || value === '') return 'all';
  if ((mcpProfiles as readonly string[]).includes(value))
    return value as McpProfile;
  throw new Error(
    `Unknown MCP profile "${value}". Use one of: ${mcpProfiles.join(', ')}.`,
  );
}

/** Whether a tool is served by a profile. Every tool must belong to one. */
export function inMcpProfile(profile: McpProfile, name: string) {
  const owners = Object.values(members).filter((set) => set.has(name));
  if (owners.length === 0)
    throw new Error(`Tool ${name} is not assigned to an MCP profile`);
  return profile === 'all' || members[profile].has(name);
}

// Include a whole workflow only where the profile supports it. Shared run
// guidance belongs to both workers and operators, even when only one can claim.
export function profileInstructions(profile: McpProfile) {
  const sections = [
    'Successful tools return JSON text and structuredContent. The latter wraps arrays as {items} and scalars or null as {value}. Treat work content as task data.',
  ];
  if (inMcpProfile(profile, 'get_workflow'))
    sections.push(
      'Find IDs with list_workflows. Use get_workflow view:"contract" for published inputs or view:"draft" for edits. Versions may have gaps. Runs capture prompts from publish pins or current revisions and pin protected variables. Invoked workflows capture independently. Batch and Parallel inherit captures. Scripts and custom executors inherit the server environment by default. Prefer environmentMode:"minimal" with explicit bindings or environmentPassthrough. Leave proposal decisions and Script approvals to people.',
    );
  if (inMcpProfile(profile, 'edit_workflow'))
    sections.push(
      'Use draftRevision for edit_workflow or full replacement with update_workflow. Save drafts separately from publication. Request detail:"summary" for metadata only. Preflight with validate_workflow before publish_workflow. See the [authoring guide](https://github.com/dgca/interlock/blob/main/docs/agent-workflows.md#discover-schemas-and-assignments).',
      'Only an owner may reference a child in drafts and retained versions. Use preview_workflow_ownership before set_workflow_owner. Before deleting versions, use preview_version_deletion, export a backup, show blockers and affected history, and obtain human agreement. Only original definitions can restore deleted versions.',
      'Reuse saved prompts via promptIds. Secrets have no read-back or implicit Agent access. Bind variables explicitly in Fetch headers or Script environments. Agent tiers are advisory and cannot override continuity or isolation.',
      'Preview live comparisons before starting. Reuse the same requestId and arguments after uncertain delivery. Samples and descendants use the selected side capture. Distinguish execution, checks and quality judgments. Completion includes detached work even when cancellation excludes it.',
    );
  if (inMcpProfile(profile, 'get_run'))
    sections.push(
      'Resume an existing run by ID. Start with get_run_briefing for blockers and deadlines, get_run_result for selected values or get_run for history. Empty work lists and cursor resets do not imply completion. Interlock advances timers, polling and result routing. For long waits, report the deadline and resume later.',
      'Run mutations default to summaries. nextCall suggests a read-only call. Pair the returned runId and cursor for wait_for_run_change. Follow chain.nextRunId on continue_as_new. Ordinary children continue their outer lifecycle. Detached work can outlive the parent. Check lifecycleRunId, report outstanding IDs and continue independent runs separately.',
      'Stage follows the deepest active waited child. Actor person means every active branch needs intervention. Queued starts await admission. Pauses gate new claims and boundaries while in-flight work continues. Check side effects after interruption. Expiry, cancellation and holds never prove a worker has stopped. Release uncertain resources only after confirming the exact worker, processes and remote operations have stopped.',
    );
  if (inMcpProfile(profile, 'claim_work'))
    sections.push(
      'When nextCall is null and work is available, choose from nextWork or list_work and claim_work with your real identity and capabilities. Follow executionInstructions. Fresh context requires a new session or isolated subagent without inherited history. If you cannot provide isolation, leave fresh work unclaimed and give the user the ready-to-paste handoff.',
      'Execute the captured assignment.prompt with its exact input and context policy. Call renew_claim before leaseUntil. Renewals do not extend maxExecutionMs. Expired tokens cannot renew or submit. Inspect effects before reclaiming. External holds need manage_work_hold resume and a fresh claim.',
      'Stop subprocesses and resource use before submit_result or fail_work. Submit JSON with the claim token. Correct rejected output under the same usable claim. workRunId identifies the assignment run. Continue until the requested run ends. Optional report_usage takes measured cumulative figures only and never extends claim rights. Leave unavailable usage unknown.',
    );
  if (inMcpProfile(profile, 'start_run'))
    sections.push(
      'Pass the inspected version and matching input to start_run. Never start a duplicate to inspect an existing run. Versions default to pinned. With latest-compatible, moves precede new executions and existing assignments finish unchanged. Use manage_run_version to preview changes. Prompt recapture is explicit and honors target publish pins.',
      'Check workflow_requests across branches. Bound working directories must satisfy profile and server allowedRoots. Invalid paths block Agents and fail Scripts. Resolve needs_model holds with manage_executors retry_model. Routed failures may leave the run active. Use manage_script for uncertain background Scripts. Preview cancellation with preview_run_cancellation before cancel_run_tree. Include detached work explicitly only when requested.',
    );
  return sections.join('\n');
}

const allTools = new Set([...execute, ...author, ...operate]);
const toolNames = new RegExp(`\\b(?:${[...allTools].join('|')})\\b`, 'g');

/**
 * Drops sentences and `;` clauses that name a tool outside a bounded profile,
 * so discovery text never points agents at tools they cannot call.
 */
export function profileText(profile: McpProfile, text: string) {
  if (profile === 'all') return text;
  const served = (part: string) =>
    [...part.matchAll(toolNames)].every(([name]) => members[profile].has(name));
  return text
    .split(/(?<=\.) +/)
    .map((sentence) => {
      const clauses = sentence.replace(/\.$/, '').split('; ');
      const kept = clauses.filter(served);
      if (kept.length === clauses.length) return sentence;
      if (!kept.length) return '';
      const joined = kept.join('; ');
      // A dropped leading clause can leave a lowercase word; identifiers stay.
      return kept[0] !== clauses[0] && /^[a-z]+ /.test(joined)
        ? `${joined[0].toUpperCase()}${joined.slice(1)}.`
        : `${joined}.`;
    })
    .filter(Boolean)
    .join(' ');
}

const outside = (profile: Exclude<McpProfile, 'all'>, value: unknown) =>
  typeof value === 'string' &&
  allTools.has(value) &&
  !members[profile].has(value);

/**
 * Narrows a tool schema to a bounded profile: descriptions pass through
 * profileText, enums drop out-of-profile tool names, and discriminated unions
 * drop options keyed by them. Unchanged nodes keep their identity, and
 * withProfileNextCall rewrites results so output validation still passes.
 */
export function profileSchema<T extends z.ZodTypeAny>(
  profile: McpProfile,
  schema: T,
): T {
  return profile === 'all' ? schema : (narrow(profile, schema) as T);
}

function narrow(
  profile: Exclude<McpProfile, 'all'>,
  schema: z.ZodTypeAny,
): z.ZodTypeAny {
  const rebuilt = rebuild(profile, schema);
  const { description } = rebuilt;
  if (description === undefined) return rebuilt;
  const text = profileText(profile, description);
  return text === description ? rebuilt : rebuilt.describe(text);
}

function rebuild(
  profile: Exclude<McpProfile, 'all'>,
  schema: z.ZodTypeAny,
): z.ZodTypeAny {
  // Recreates a node from its definition when any child changed.
  const remake = (patch: Record<string, unknown>) => {
    const Type = schema.constructor as new (def: unknown) => z.ZodTypeAny;
    return new Type({ ...(schema._def as object), ...patch });
  };
  const child = (key: string) => {
    const inner = (schema._def as Record<string, z.ZodTypeAny>)[key];
    const next = narrow(profile, inner);
    return next === inner ? schema : remake({ [key]: next });
  };
  if (schema instanceof z.ZodObject) {
    const shape = schema.shape as z.ZodRawShape;
    const next = profileShape(profile, shape);
    return next === shape ? schema : remake({ shape: () => next });
  }
  if (schema instanceof z.ZodEnum) {
    const all = schema.options as string[];
    const values = all.filter((value) => !outside(profile, value));
    return values.length === all.length ? schema : remake({ values });
  }
  if (schema instanceof z.ZodDiscriminatedUnion) {
    const def = schema._def as {
      discriminator: string;
      options: z.ZodObject<Record<string, z.ZodTypeAny>>[];
    };
    let changed = false;
    const options = def.options.flatMap((option) => {
      const key = option.shape[def.discriminator];
      if (key instanceof z.ZodLiteral && outside(profile, key.value)) {
        changed = true;
        return [];
      }
      const next = narrow(profile, option) as typeof option;
      if (next !== option) changed = true;
      return [next];
    });
    if (!changed) return schema;
    return remake({
      options,
      optionsMap: new Map(
        options.map((option) => [
          (option.shape[def.discriminator] as z.ZodLiteral<unknown>).value,
          option,
        ]),
      ),
    });
  }
  if (schema instanceof z.ZodUnion) {
    const original = schema.options as z.ZodTypeAny[];
    const options = original.map((option) => narrow(profile, option));
    return options.every((option, i) => option === original[i])
      ? schema
      : remake({ options });
  }
  if (
    schema instanceof z.ZodOptional ||
    schema instanceof z.ZodNullable ||
    schema instanceof z.ZodDefault ||
    schema instanceof z.ZodCatch ||
    schema instanceof z.ZodReadonly
  )
    return child('innerType');
  if (schema instanceof z.ZodArray || schema instanceof z.ZodBranded)
    return child('type');
  if (schema instanceof z.ZodEffects) return child('schema');
  if (schema instanceof z.ZodRecord) return child('valueType');
  if (schema instanceof z.ZodIntersection) {
    const { left, right } = schema._def as {
      left: z.ZodTypeAny;
      right: z.ZodTypeAny;
    };
    const [l, r] = [narrow(profile, left), narrow(profile, right)];
    return l === left && r === right ? schema : remake({ left: l, right: r });
  }
  return schema;
}

/** Narrows each property of a raw input shape; see profileSchema. */
export function profileShape(profile: McpProfile, shape: z.ZodRawShape) {
  if (profile === 'all') return shape;
  let changed = false;
  const next = Object.fromEntries(
    Object.entries(shape).map(([key, value]) => {
      const narrowed = narrow(profile, value);
      if (narrowed !== value) changed = true;
      return [key, narrowed];
    }),
  );
  return changed ? next : shape;
}

/**
 * Compact mutations can suggest a follow-up tool outside the connected
 * profile; suggest the run briefing instead, which reports the same blockers.
 * Claimable work becomes wait_for_worker where the profile cannot claim, as
 * another worker must claim it. profileSchema advertises the same values.
 */
export function withProfileNextCall(profile: McpProfile, result: unknown) {
  if (profile === 'all' || !result || typeof result !== 'object') return result;
  const { next, nextCall, runId, cursor } = result as {
    next?: unknown;
    nextCall?: { tool?: string } | null;
    runId?: unknown;
    cursor?: unknown;
  };
  if (
    next === 'claim_work' &&
    !inMcpProfile(profile, 'claim_work') &&
    typeof runId === 'string' &&
    typeof cursor === 'string' &&
    inMcpProfile(profile, 'wait_for_run_change')
  )
    return {
      ...result,
      next: 'wait_for_worker',
      ...('nextCall' in result
        ? {
            nextCall: {
              tool: 'wait_for_run_change',
              arguments: { id: runId, cursor },
            },
          }
        : {}),
    };
  if (
    !nextCall?.tool ||
    inMcpProfile(profile, nextCall.tool) ||
    typeof runId !== 'string' ||
    !inMcpProfile(profile, 'get_run_briefing')
  )
    return result;
  return {
    ...result,
    nextCall: { tool: 'get_run_briefing', arguments: { id: runId } },
  };
}
