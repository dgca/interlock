import { parallelBranchPort } from './parallel.js';
import type {
  WorkflowDefinition,
  WorkflowEdge,
  WorkflowNode,
} from './index.js';

export type ChangeKind = 'added' | 'removed' | 'changed';
export type ValueChange = {
  path: string;
  before?: unknown;
  after?: unknown;
};
export type DiffItem = {
  id: string;
  title: string;
  kind: ChangeKind;
  details: ValueChange[];
};
export type WorkflowDiff = {
  firstPublication: boolean;
  nodes: DiffItem[];
  routes: DiffItem[];
  layout: DiffItem[];
  workflow: DiffItem[];
};

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Objects in contracts and settings are unordered. Array order can affect
// behavior, including the first matching Switch case.
export function sameValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) && Array.isArray(right))
    return (
      left.length === right.length &&
      left.every((value, index) => sameValue(value, right[index]))
    );
  if (isObject(left) && isObject(right)) {
    const keys = Object.keys(left);
    return (
      keys.length === Object.keys(right).length &&
      keys.every(
        (key) => Object.hasOwn(right, key) && sameValue(left[key], right[key]),
      )
    );
  }
  return false;
}

function changedValues(
  before: unknown,
  after: unknown,
  path: string,
): ValueChange[] {
  if (sameValue(before, after)) return [];
  if (isObject(before) && isObject(after)) {
    const keys = [
      ...new Set([...Object.keys(before), ...Object.keys(after)]),
    ].sort();
    return keys.flatMap((key) =>
      changedValues(before[key], after[key], path ? `${path}.${key}` : key),
    );
  }
  return [{ path, before, after }];
}

function nodeContent(node: WorkflowNode): Record<string, unknown> {
  const { id: _id, position: _position, ...content } = node;
  return content;
}

function routeKey(edge: WorkflowEdge): string {
  return edge.kind === 'tool'
    ? `${edge.source}\0tool\0${edge.target}`
    : `${edge.source}\0${edge.port}`;
}

function routeValue(edge: WorkflowEdge) {
  return edge.kind === 'tool'
    ? {
        tool: edge.target,
        maxCallsPerAttempt: edge.maxCallsPerAttempt ?? null,
        maxCallsPerExecution: edge.maxCallsPerExecution ?? null,
      }
    : { target: edge.target, targetHandle: edge.targetHandle ?? 'default' };
}

export function compareWorkflow(
  draft: WorkflowDefinition,
  published?: WorkflowDefinition,
): WorkflowDiff {
  const nodes: DiffItem[] = [];
  const routes: DiffItem[] = [];
  const layout: DiffItem[] = [];
  const workflow: DiffItem[] = [];
  const oldNodes = new Map(published?.nodes.map((node) => [node.id, node]));
  const newNodes = new Map(draft.nodes.map((node) => [node.id, node]));

  for (const id of new Set([...oldNodes.keys(), ...newNodes.keys()])) {
    const before = oldNodes.get(id);
    const after = newNodes.get(id);
    const title = after?.label ?? before!.label;
    if (!before || !after) {
      nodes.push({
        id,
        title,
        kind: after ? 'added' : 'removed',
        details: [{ path: 'Node', before, after }],
      });
      continue;
    }
    const details = changedValues(nodeContent(before), nodeContent(after), '');
    if (details.length) nodes.push({ id, title, kind: 'changed', details });
    const positions = changedValues(
      before.position,
      after.position,
      'Position',
    );
    if (positions.length)
      layout.push({ id, title, kind: 'changed', details: positions });
  }

  const oldRoutes = new Map(
    published?.edges.map((edge) => [routeKey(edge), edge]),
  );
  const newRoutes = new Map(draft.edges.map((edge) => [routeKey(edge), edge]));
  for (const key of new Set([...oldRoutes.keys(), ...newRoutes.keys()])) {
    const before = oldRoutes.get(key);
    const after = newRoutes.get(key);
    if (before && after && sameValue(routeValue(before), routeValue(after)))
      continue;
    const edge = after ?? before!;
    const source = newNodes.get(edge.source) ?? oldNodes.get(edge.source);
    const port =
      edge.kind === 'tool'
        ? `Tool ${(newNodes.get(edge.target) ?? oldNodes.get(edge.target))?.label ?? edge.target}`
        : source?.kind === 'parallel'
          ? edge.port === 'complete'
            ? 'Out'
            : source.branches.find(
                ({ id }) => parallelBranchPort(id) === edge.port,
              )?.key || 'Branch start'
          : edge.port;
    routes.push({
      id: key,
      title: `${source?.label ?? edge.source} · ${port}`,
      kind: !before ? 'added' : !after ? 'removed' : 'changed',
      details: [
        {
          path: edge.kind === 'tool' ? 'Tool' : 'Route',
          before: before && routeValue(before),
          after: after && routeValue(after),
        },
      ],
    });
  }

  for (const [key, title] of [
    ['inputSchema', 'Input contract'],
    ['outputSchema', 'Output contract'],
    ['maxSteps', 'Maximum steps'],
    ['unclaimedStallMs', 'Unclaimed stall'],
    ['claimedIdleStallMs', 'Claimed idle stall'],
    ['humanWaitStallMs', 'External input stall'],
    ['runStallMs', 'Run transition stall'],
    ['idleRecovery', 'Managed idle recovery'],
    ['maxActiveRuns', 'Maximum active runs'],
    ['excludeStages', 'Excluded admission stages'],
    ['executor', 'Default Agent executor'],
    ['agentPermissions', 'Agent permissions'],
    ['agentModel', 'Agent model'],
    ['agentModelMode', 'Agent model selection'],
    ['agentEffort', 'Agent thinking effort'],
    ['cwd', 'Working directory'],
    ['workspace', 'Per-run Git worktree'],
    ['permissionPolicy', 'Permission policy'],
    ['continueOnMissingResult', 'Missing result continuation'],
    ['transientRetry', 'Transient retry'],
    ['sessionNameTemplate', 'Session name template'],
    ['pinPromptsAtPublish', 'Pin prompts at publish'],
    ['defaultBudget', 'Default run budget'],
  ] as const) {
    const before = published?.[key];
    const after = draft[key];
    if (
      (before !== undefined || after !== undefined) &&
      (!published || !sameValue(before, after))
    )
      workflow.push({
        id: key,
        title,
        kind: published ? 'changed' : 'added',
        details: [{ path: title, before, after }],
      });
  }

  return { firstPublication: !published, nodes, routes, layout, workflow };
}
