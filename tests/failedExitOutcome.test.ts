import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import {
  definitionSchema,
  validateDefinition,
  type WorkflowDefinition,
} from '@interlock/core';
import { Engine } from '@interlock/runtime';
import { Store } from '@interlock/storage';

const engines: Engine[] = [];
const dirs: string[] = [];

afterEach(() => {
  for (const e of engines.splice(0)) {
    e.stop();
    e.store.close();
  }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function createEngine(root = process.cwd()) {
  const engine = new Engine(new Store(':memory:'), root);
  engines.push(engine);
  return engine;
}

async function waitFor<T>(
  check: () => T | false | undefined,
  label: string,
  timeoutMs = 5000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = check();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

function initGitRepo() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'interlock-exit-')));
  dirs.push(dir);
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: dir, stdio: 'pipe' });
  git('init', '-b', 'main');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'Test User');
  writeFileSync(join(dir, 'README.md'), 'hello\n');
  git('add', 'README.md');
  git('commit', '-m', 'init');
  return dir;
}

const def = (input: unknown): WorkflowDefinition =>
  definitionSchema.parse(input);

const baseBlockedDefinition = (
  overrides: Record<string, unknown> = {},
): WorkflowDefinition =>
  def({
    inputSchema: {
      type: 'object',
      properties: {
        blocked: { type: 'boolean' },
        summary: { type: 'string' },
      },
      required: ['blocked', 'summary'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        blocked: { type: 'boolean' },
        summary: { type: 'string' },
      },
      required: ['blocked', 'summary'],
    },
    maxSteps: 10,
    nodes: [
      { id: 'entry', kind: 'entry', label: 'Start', position: { x: 0, y: 0 } },
      {
        id: 'check',
        kind: 'condition',
        label: 'Blocked?',
        path: 'blocked',
        equals: true,
        position: { x: 200, y: 0 },
      },
      {
        id: 'ok',
        kind: 'exit',
        label: 'Done',
        position: { x: 420, y: -80 },
      },
      {
        id: 'blockedExit',
        kind: 'exit',
        label: 'Delivery blocked',
        outcome: 'failed',
        error: 'Delivery blocked: pull request could not be opened.',
        position: { x: 420, y: 80 },
      },
    ],
    edges: [
      { id: 'e1', source: 'entry', target: 'check', port: 'default' },
      { id: 'e2', source: 'check', target: 'blockedExit', port: 'true' },
      { id: 'e3', source: 'check', target: 'ok', port: 'false' },
    ],
    ...overrides,
  });

it('validates failing Exit constraints', () => {
  expect(() =>
    validateDefinition({
      inputSchema: {},
      outputSchema: {},
      maxSteps: 5,
      nodes: [
        {
          id: 'entry',
          kind: 'entry',
          label: 'Start',
          position: { x: 0, y: 0 },
        },
        {
          id: 'exit',
          kind: 'exit',
          label: 'Bad',
          outcome: 'failed',
          continueAsNew: { maxRuns: 10 },
          position: { x: 200, y: 0 },
        },
      ],
      edges: [{ id: 'e1', source: 'entry', target: 'exit', port: 'default' }],
    }),
  ).toThrow('A failing Exit cannot continue as new');

  expect(() =>
    validateDefinition({
      inputSchema: {},
      outputSchema: {},
      maxSteps: 5,
      nodes: [
        {
          id: 'entry',
          kind: 'entry',
          label: 'Start',
          position: { x: 0, y: 0 },
        },
        {
          id: 'exit',
          kind: 'exit',
          label: 'Done',
          error: 'should not be here',
          position: { x: 200, y: 0 },
        },
      ],
      edges: [{ id: 'e1', source: 'entry', target: 'exit', port: 'default' }],
    }),
  ).toThrow('failure message applies only when Exit outcome is failed');
});

it('ends runs as failed with retained output, fallback error, and contract enforcement', async () => {
  const e = createEngine();
  const wf = e.create('Delivery flow', '', baseBlockedDefinition());
  e.publish(wf.id);

  const started = e.start(wf.id, {
    blocked: true,
    summary: 'gh pr create rejected',
  });
  const failed = await waitFor(
    () =>
      e.run(started.run.id).status === 'failed' ? e.run(started.run.id) : false,
    'failed exit run',
  );
  expect(failed.error).toBe(
    'Delivery blocked: pull request could not be opened.',
  );
  expect(failed.output).toEqual({
    blocked: true,
    summary: 'gh pr create rejected',
  });
  const exitExec = failed.executions.at(-1)!;
  expect(exitExec.nodeId).toBe('blockedExit');
  expect(exitExec.status).toBe('failed');
  expect(exitExec.error).toBe(
    'Delivery blocked: pull request could not be opened.',
  );
  expect(e.continuation.result({ id: failed.id, path: 'summary' }).value).toBe(
    'gh pr create rejected',
  );

  // Label fallback when error is omitted
  const labelFallback = e.create(
    'Label fallback',
    '',
    def({
      inputSchema: {},
      outputSchema: {},
      maxSteps: 5,
      nodes: [
        {
          id: 'entry',
          kind: 'entry',
          label: 'Start',
          position: { x: 0, y: 0 },
        },
        {
          id: 'fail',
          kind: 'exit',
          label: 'Rejected by gate',
          outcome: 'failed',
          position: { x: 200, y: 0 },
        },
      ],
      edges: [{ id: 'e1', source: 'entry', target: 'fail', port: 'default' }],
    }),
  );
  e.publish(labelFallback.id);
  const labelRun = e.start(labelFallback.id, { reason: 'policy' });
  const labelDone = await waitFor(
    () =>
      e.run(labelRun.run.id).status === 'failed'
        ? e.run(labelRun.run.id)
        : false,
    'label fallback run',
  );
  expect(labelDone.error).toBe('Rejected by gate');
  expect(labelDone.output).toEqual({ reason: 'policy' });

  // Workflow outputSchema still applies on failing Exits
  const strict = e.create(
    'Strict output',
    '',
    def({
      inputSchema: {},
      outputSchema: {
        type: 'object',
        properties: { requiredField: { type: 'string' } },
        required: ['requiredField'],
      },
      maxSteps: 5,
      nodes: [
        {
          id: 'entry',
          kind: 'entry',
          label: 'Start',
          position: { x: 0, y: 0 },
        },
        {
          id: 'fail',
          kind: 'exit',
          label: 'Fail exit',
          outcome: 'failed',
          position: { x: 200, y: 0 },
        },
      ],
      edges: [{ id: 'e1', source: 'entry', target: 'fail', port: 'default' }],
    }),
  );
  e.publish(strict.id);
  const strictRun = e.start(strict.id, {});
  const strictDone = await waitFor(
    () =>
      e.run(strictRun.run.id).status === 'failed'
        ? e.run(strictRun.run.id)
        : false,
    'strict output failure',
  );
  expect(strictDone.error).toContain('Workflow output');
  expect(strictDone.output).toBeUndefined();
});

it('retains a keep_on_failure worktree when a run ends at a failing Exit', async () => {
  const repo = initGitRepo();
  const dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'interlock-data-')));
  dirs.push(dataDir);
  const e = new Engine(new Store(join(dataDir, 'interlock.sqlite')), repo);
  engines.push(e);
  const wf = e.create(
    'Worktree delivery',
    '',
    baseBlockedDefinition({
      workspace: {
        repository: repo,
        retention: 'keep_on_failure',
      },
    }),
  );
  e.publish(wf.id);

  const blocked = e.start(wf.id, { blocked: true, summary: 'cannot push' });
  const blockedRun = await waitFor(
    () =>
      e.run(blocked.run.id).status === 'failed' ? e.run(blocked.run.id) : false,
    'blocked worktree run',
  );
  const blockedWorkspace = await waitFor(() => {
    const ws = e.workspaces.get(blockedRun.id);
    return ws?.state === 'retained' ? ws : false;
  }, 'retained worktree');
  expect(existsSync(blockedWorkspace.path)).toBe(true);

  const ok = e.start(wf.id, { blocked: false, summary: 'opened PR' });
  const okRun = await waitFor(
    () => (e.run(ok.run.id).status === 'completed' ? e.run(ok.run.id) : false),
    'completed worktree run',
  );
  const okWorkspace = await waitFor(() => {
    const ws = e.workspaces.get(okRun.id);
    return ws?.state === 'removed' ? ws : false;
  }, 'removed worktree');
  expect(existsSync(okWorkspace.path)).toBe(false);
});

it('fires failed event triggers, rejects completed exitNodeId filters on failing Exits, and routes child failures', async () => {
  const e = createEngine();
  const child = e.create('Child flow', '', baseBlockedDefinition());
  e.publish(child.id);

  const notifier = e.create(
    'Notifier',
    '',
    def({
      inputSchema: {},
      outputSchema: {},
      maxSteps: 5,
      nodes: [
        {
          id: 'entry',
          kind: 'entry',
          label: 'Start',
          position: { x: 0, y: 0 },
        },
        { id: 'exit', kind: 'exit', label: 'Done', position: { x: 200, y: 0 } },
      ],
      edges: [{ id: 'e1', source: 'entry', target: 'exit', port: 'default' }],
    }),
  );
  e.publish(notifier.id);

  expect(() =>
    e.triggers.mutate({
      action: 'create',
      workflowId: notifier.id,
      config: {
        kind: 'event',
        name: 'Invalid completed exit filter',
        events: ['completed'],
        scope: { type: 'workflow', workflowId: child.id },
        exitNodeId: 'blockedExit',
      },
    }),
  ).toThrow('Completed Exit node not found');

  const created = e.triggers.mutate({
    action: 'create',
    workflowId: notifier.id,
    enabled: true,
    config: {
      kind: 'event',
      name: 'Notify on failed delivery',
      events: ['failed'],
      scope: { type: 'workflow', workflowId: child.id },
    },
  });
  const triggerId = created.trigger!.id;

  const parent = e.create(
    'Parent flow',
    '',
    def({
      inputSchema: {},
      outputSchema: {},
      maxSteps: 10,
      nodes: [
        {
          id: 'entry',
          kind: 'entry',
          label: 'Start',
          position: { x: 0, y: 0 },
        },
        {
          id: 'call',
          kind: 'workflow',
          label: 'Run child',
          workflowId: child.id,
          version: 1,
          mode: 'wait',
          onFailure: 'route',
          position: { x: 200, y: 0 },
        },
        {
          id: 'done',
          kind: 'exit',
          label: 'Done',
          position: { x: 420, y: -60 },
        },
        {
          id: 'recovered',
          kind: 'exit',
          label: 'Recovered',
          position: { x: 420, y: 60 },
        },
      ],
      edges: [
        { id: 'e1', source: 'entry', target: 'call', port: 'default' },
        { id: 'e2', source: 'call', target: 'done', port: 'default' },
        { id: 'e3', source: 'call', target: 'recovered', port: 'failed' },
      ],
    }),
  );
  e.publish(parent.id);

  const started = e.start(parent.id, { blocked: true, summary: 'no gh' });
  const finished = await waitFor(
    () =>
      e.run(started.run.id).status === 'completed'
        ? e.run(started.run.id)
        : false,
    'parent recovered from failing child exit',
  );
  expect(finished.executions.at(-1)?.nodeId).toBe('recovered');
  expect(
    (finished.output as { error?: { message?: string } }).error?.message,
  ).toContain('Delivery blocked: pull request could not be opened.');

  const deliveries = await waitFor(() => {
    const detail = e.triggers.inspect(triggerId);
    const items = 'deliveries' in detail ? detail.deliveries.items : [];
    return items.length > 0 && items[0].runId ? items : false;
  }, 'failed event trigger delivery');
  const triggered = e.run(deliveries[0].runId!);
  expect(triggered.input).toMatchObject({
    type: 'failed',
    failingNode: { id: 'blockedExit', label: 'Delivery blocked' },
    error: 'Delivery blocked: pull request could not be opened.',
  });
});

it('clears stale output when moving a failed-Exit run to a newer version and retrying', async () => {
  const e = createEngine();
  const wf = e.create('Upgradeable exit', '', baseBlockedDefinition());
  e.publish(wf.id);

  const started = e.start(wf.id, { blocked: true, summary: 'initial block' });
  await waitFor(
    () => e.run(started.run.id).status === 'failed',
    'initial failed exit',
  );
  expect(e.run(started.run.id).output).toEqual({
    blocked: true,
    summary: 'initial block',
  });

  // Publish v2 where blockedExit succeeds instead of failing
  const v2Def = baseBlockedDefinition();
  v2Def.nodes = v2Def.nodes.map((node) =>
    node.id === 'blockedExit'
      ? {
          id: 'blockedExit',
          kind: 'exit',
          label: 'Delivered after fix',
          inputSchema: node.inputSchema,
          outputSchema: node.outputSchema,
          position: node.position,
        }
      : node,
  );
  e.update(wf.id, { draft: v2Def, draftRevision: wf.draftRevision });
  e.publish(wf.id);

  const preview = e.runVersions.preview({ runId: started.run.id, version: 2 });
  expect(preview.canApply).toBe(true);
  e.runVersions.apply({
    runId: started.run.id,
    version: 2,
    confirmation: preview.confirmation,
    reason: 'Move to fixed exit',
  });
  e.retry(started.run.id);
  const completed = await waitFor(
    () =>
      e.run(started.run.id).status === 'completed'
        ? e.run(started.run.id)
        : false,
    'retried run completion',
  );
  expect(completed.error).toBeUndefined();
  expect(completed.output).toEqual({ blocked: true, summary: 'initial block' });
});

it('supports expectedStatus: failed in fixture simulations', async () => {
  const e = createEngine();
  const wf = e.create('Simulated exit', '', baseBlockedDefinition());
  e.publish(wf.id);

  const suite = e.testbench.createSuite({
    workflowId: wf.id,
    content: {
      name: 'Blocked delivery suite',
      cases: [
        {
          id: 'expected-fail',
          name: 'Blocked delivery fails as expected',
          input: { blocked: true, summary: 'blocked' },
          expectedStatus: 'failed',
          assertions: [
            {
              kind: 'output',
              path: 'summary',
              operator: 'equals',
              expected: 'blocked',
            },
            {
              kind: 'output',
              nodeId: 'blockedExit',
              visit: 1,
              path: 'blocked',
              operator: 'equals',
              expected: true,
            },
          ],
        },
        {
          id: 'unexpected-fail',
          name: 'Blocked delivery without expectedStatus fails simulation',
          input: { blocked: true, summary: 'blocked' },
          assertions: [
            {
              kind: 'output',
              path: 'summary',
              operator: 'equals',
              expected: 'blocked',
            },
          ],
        },
        {
          id: 'unexpected-pass',
          name: 'Completing run when failure was expected fails simulation',
          input: { blocked: false, summary: 'opened PR' },
          expectedStatus: 'failed',
          assertions: [
            {
              kind: 'output',
              path: 'summary',
              operator: 'equals',
              expected: 'opened PR',
            },
          ],
        },
      ],
    },
  });

  const runSim = async (caseId: string) => {
    e.simulations.request({
      action: 'run',
      suiteId: suite.id,
      suiteRevision: suite.revision,
      caseId,
      version: 1,
      requestId: `sim-${caseId}`,
    });
    return waitFor(() => {
      const report = e.simulations.request({
        action: 'get',
        id: `sim-${caseId}`,
      }) as {
        state: string;
        runStatus?: string;
        error?: string;
        checks?: { items: { status: string }[] };
      };
      return report.state !== 'running' ? report : false;
    }, `simulation ${caseId}`);
  };

  const passReport = await runSim('expected-fail');
  expect(passReport.state).toBe('passed');
  expect(passReport.runStatus).toBe('failed');
  expect(passReport.error).toBeUndefined();
  expect(passReport.checks?.items.every((c) => c.status === 'pass')).toBe(true);

  const failReport = await runSim('unexpected-fail');
  expect(failReport.state).toBe('failed');
  expect(failReport.runStatus).toBe('failed');
  expect(failReport.error).toContain(
    'Delivery blocked: pull request could not be opened.',
  );

  const mismatchReport = await runSim('unexpected-pass');
  expect(mismatchReport.state).toBe('failed');
  expect(mismatchReport.runStatus).toBe('completed');
  expect(mismatchReport.error).toBe(
    'Expected run status failed, got completed',
  );
});
