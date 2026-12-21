import { afterEach, expect, it, vi } from 'vitest';
import { once } from 'node:events';
import { serve } from '@hono/node-server';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Engine } from '@interlock/runtime';
import { createClient } from '@interlock/client';
import {
  Store,
  scriptApprovalId,
  type ScriptApproval,
} from '@interlock/storage';
import {
  blankDefinition,
  definitionSchema,
  scheduleConfigSchema,
  type ManagedExecution,
  type WorkRequest,
} from '@interlock/core';
import { policyRequests } from '../packages/runtime/src/executors/permissionPolicy';
import {
  exportWorkflows,
  importWorkflows,
} from '../packages/runtime/src/transfer';
import { appRouter } from '../packages/server/src/router';
import { createApp } from '../packages/server/src/app';
import { developmentConnection } from '../packages/server/src/connection';
import { runCommand } from '../packages/cli/src/commands';

const engines: Engine[] = [];
const dirs: string[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const engine of engines.splice(0)) {
    engine.stop();
    engine.store.close();
  }
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});
function setup() {
  const engine = new Engine(new Store(':memory:'), process.cwd());
  engines.push(engine);
  const dir = mkdtempSync(join(tmpdir(), 'interlock-approval-'));
  dirs.push(dir);
  return {
    engine,
    marker: join(dir, 'ran'),
    person: appRouter.createCaller({ engine }),
    agent: appRouter.createCaller({ engine, author: 'agent' }),
  };
}
// The Script appends to a marker file so a test can prove it never started.
const writes = (result = '42') =>
  `const fs = await import('node:fs'); fs.appendFileSync(input.marker, 'ran'); return ${result};`;
function scriptDefinition(command = writes()) {
  const blank = blankDefinition();
  return definitionSchema.parse({
    ...blank,
    nodes: blank.nodes.map((node) =>
      node.kind === 'agent'
        ? {
            id: node.id,
            kind: 'script',
            label: 'Write marker',
            language: 'javascript',
            command,
            position: node.position,
          }
        : node,
    ),
  });
}
/** Import a bundle authored elsewhere, as a person does with a shared file. */
function imported(engine: Engine, definitions = [scriptDefinition()]) {
  const source = new Engine(new Store(':memory:'), process.cwd());
  engines.push(source);
  const w = source.create('Shared', '', definitions[0]);
  for (const definition of definitions) {
    source.update(w.id, {
      draft: definition,
      draftRevision: source.workflow(w.id).draftRevision,
    });
    source.publish(w.id);
  }
  importWorkflows(engine.store, exportWorkflows(source.store, w.id));
  return w.id;
}
const latest = (engine: Engine, id: string) =>
  engine.run(id).executions.at(-1)!;

it('holds an imported Script until a person approves its code, then runs it', async () => {
  const { engine, marker, person, agent } = setup();
  const workflowId = imported(engine);
  const run = engine.start(workflowId, { marker }).run;
  await vi.waitFor(() => expect(engine.run(run.id).status).toBe('waiting'));
  expect(existsSync(marker)).toBe(false);
  expect(engine.projectRun(run.id).waiting).toMatchObject({
    kind: 'human_request',
  });
  const [request] = engine.requests.current();
  expect(request).toMatchObject({ reason: 'approval' });
  const detail = await person.requests.get(request.target);
  expect(detail).toMatchObject({
    kind: 'scriptApproval',
    state: 'open',
    script: { language: 'javascript', command: writes() },
  });
  const target = { runId: run.id, executionId: latest(engine, run.id).id };
  await expect(agent.scripts.approve(target)).rejects.toThrow('A person');
  await person.scripts.approve(target);
  await vi.waitFor(() => expect(engine.run(run.id).status).toBe('completed'));
  expect(readFileSync(marker, 'utf8')).toBe('ran');
  expect(await person.requests.get(request.target)).toMatchObject({
    state: 'accepted',
  });
  // Approval is one-time: later runs of the same code start without a hold.
  const again = engine.start(workflowId, { marker }).run;
  await vi.waitFor(() => expect(engine.run(again.id).status).toBe('completed'));
});

it('holds an imported polling check before it runs', async () => {
  const { engine, marker } = setup();
  const blank = blankDefinition();
  const definition = definitionSchema.parse({
    ...blank,
    nodes: blank.nodes.map((node) =>
      node.kind === 'agent'
        ? {
            id: node.id,
            kind: 'wait',
            label: 'Poll marker',
            position: node.position,
            timing: {
              kind: 'poll',
              everyMs: 1000,
              check: {
                kind: 'script',
                language: 'javascript',
                command: writes('{ ready: true }'),
              },
              path: 'ready',
              equals: true,
            },
          }
        : node,
    ),
  });
  const run = engine.start(imported(engine, [definition]), { marker }).run;
  await vi.waitFor(() =>
    expect(latest(engine, run.id).scriptApproval).toBeDefined(),
  );
  expect(existsSync(marker)).toBe(false);
});

it('does not rerun unapproved imported code when a failed run is retried', async () => {
  const { engine, marker, person } = setup();
  await person.scripts.saveSettings({ mode: 'off' });
  const workflowId = imported(engine, [scriptDefinition(writes('missing'))]);
  const run = engine.start(workflowId, { marker }).run;
  await vi.waitFor(() => expect(engine.run(run.id).status).toBe('failed'));
  await person.scripts.saveSettings({ mode: 'imports' });
  engine.retry(run.id);
  await vi.waitFor(() => expect(engine.run(run.id).status).toBe('waiting'));
  expect(readFileSync(marker, 'utf8')).toBe('ran');
});

it('holds Scripts in runs that a schedule starts', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime('2026-11-13T12:00:00.000Z');
  const { engine, marker } = setup();
  const workflowId = imported(engine);
  const created = engine.triggers.mutate({
    action: 'create',
    workflowId,
    config: scheduleConfigSchema.parse({
      name: 'Every minute',
      timing: { type: 'interval', intervalMs: 60_000 },
      input: { marker },
    }),
  }).trigger!;
  engine.triggers.mutate({
    action: 'enable',
    id: created.id,
    expectedRevision: created.revision,
  });
  vi.setSystemTime('2026-11-13T12:01:00.000Z');
  engine.pump();
  const [run] = engine.store.runs();
  await vi.waitFor(() => expect(engine.run(run.id).status).toBe('waiting'));
  expect(latest(engine, run.id).scriptApproval).toBeDefined();
  expect(existsSync(marker)).toBe(false);
});

it('holds Scripts in comparison samples', async () => {
  const { engine, marker } = setup();
  const workflowId = imported(engine, [
    scriptDefinition(),
    scriptDefinition(writes('43')),
  ]);
  const suite = engine.testbench.createSuite({
    workflowId,
    content: {
      name: 'Checks',
      cases: [{ id: 'case', name: 'Case', input: { marker }, assertions: [] }],
    },
  });
  const selection = {
    suiteId: suite.id,
    suiteRevision: 1,
    baselineVersion: 1,
    candidateVersion: 2,
    repetitions: 1,
    concurrency: 2,
  };
  engine.testbench.start({
    ...selection,
    confirmation: engine.testbench.preview(selection).confirmation,
    requestId: 'compare-imported',
  });
  engine.pump();
  await vi.waitFor(() =>
    expect(engine.store.waitingScriptApprovals()).toHaveLength(2),
  );
  expect(existsSync(marker)).toBe(false);
});

it('gates agent-authored Scripts only when the library extends approval to agents', async () => {
  const { engine, marker, person, agent } = setup();
  const created = await agent.workflows.create({
    name: 'Agent',
    definition: scriptDefinition(),
  });
  engine.publish(created.id);
  const first = engine.start(created.id, { marker }).run;
  await vi.waitFor(() => expect(engine.run(first.id).status).toBe('completed'));

  await expect(
    agent.scripts.saveSettings({ mode: 'imports_and_agents' }),
  ).rejects.toThrow('A person');
  await person.scripts.saveSettings({ mode: 'imports_and_agents' });
  await agent.workflows.update({
    id: created.id,
    draft: scriptDefinition(writes('7')),
    draftRevision: engine.workflow(created.id).draftRevision,
  });
  engine.publish(created.id);
  const second = engine.start(created.id, { marker }).run;
  await vi.waitFor(() => expect(engine.run(second.id).status).toBe('waiting'));
  // A person's edit of the same workflow is not gated.
  await person.workflows.update({
    id: created.id,
    draft: scriptDefinition(writes('8')),
    draftRevision: engine.workflow(created.id).draftRevision,
  });
  engine.publish(created.id);
  const third = engine.start(created.id, { marker }).run;
  await vi.waitFor(() => expect(engine.run(third.id).status).toBe('completed'));
});

it('keeps imported Script content held in a duplicated workflow', async () => {
  const { engine, marker, person } = setup();
  const copy = await person.workflows.clone({ id: imported(engine) });
  engine.publish(copy.id);
  const run = engine.start(copy.id, { marker }).run;
  await vi.waitFor(() => expect(engine.run(run.id).status).toBe('waiting'));
  expect(existsSync(marker)).toBe(false);
});

it('applies an imported or agent-written permission policy only after a person approves it', async () => {
  const { engine, marker, person, agent } = setup();
  const policy = {
    allow: [{ kind: 'command' as const, pattern: 'git status' }],
  };
  const withPolicy = definitionSchema.parse({
    ...scriptDefinition(),
    permissionPolicy: policy,
  });
  const workflowId = imported(engine, [withPolicy]);
  const run = engine.start(workflowId, { marker }).run;
  await vi.waitFor(() => expect(engine.run(run.id).status).toBe('waiting'));
  const held = latest(engine, run.id);
  expect(held.kind).toBe('entry');
  const session = () => {
    const record = {
      profile: { harness: 'claude-code' },
      cwd: process.cwd(),
    } as ManagedExecution;
    const work = { runId: run.id, executionId: held.id } as WorkRequest;
    const forwarded: unknown[] = [];
    const session = policyRequests(engine, work, record, (request) => {
      forwarded.push(request);
      return Promise.resolve({ allow: false });
    });
    return { record, active: session.permissionPolicy, session, forwarded };
  };
  expect(session()).toMatchObject({
    active: undefined,
    record: { permissionPolicy: { state: 'awaiting_approval' } },
  });
  const [request] = engine.requests.current();
  // The list and the run's waiting message name the policy, as the detail does.
  expect([
    request.label,
    engine.projectRun(run.id).waiting?.detail.message,
  ]).toEqual([
    'Approve permission policy',
    'Waiting for permission policy approval',
  ]);
  expect(await person.requests.get(request.target)).toMatchObject({
    question: 'Approve permission policy',
    script: { language: 'permission-policy' },
  });
  await person.scripts.approve({ runId: run.id, executionId: held.id });
  // The imported Script in the same workflow still waits for its own approval.
  await vi.waitFor(() =>
    expect(latest(engine, run.id)).toMatchObject({
      kind: 'script',
      status: 'waiting',
    }),
  );
  expect(existsSync(marker)).toBe(false);
  // Approved, but without a managed worktree there is no scope: everything asks.
  const approved = session();
  expect(approved).toMatchObject({
    active: undefined,
    record: { permissionPolicy: { state: 'unavailable' } },
  });
  await approved.session.request({
    kind: 'permission',
    title: 'Bash',
    detail: '',
    action: { kind: 'command', command: 'git status', cwd: process.cwd() },
  });
  expect(approved.forwarded).toHaveLength(1);

  // Under Read only permissions, a policy never applies and reports unavailable.
  const readOnlyRecord = {
    profile: { harness: 'claude-code', permissions: 'read-only' },
    cwd: process.cwd(),
  } as ManagedExecution;
  const readOnlyForwarded: unknown[] = [];
  const readOnlySession = policyRequests(
    engine,
    { runId: run.id, executionId: held.id } as WorkRequest,
    readOnlyRecord,
    (request) => {
      readOnlyForwarded.push(request);
      return Promise.resolve({ allow: false });
    },
  );
  expect(readOnlySession.permissionPolicy).toBeUndefined();
  expect(readOnlyRecord.permissionPolicy).toMatchObject({
    state: 'unavailable',
    autoAllowed: 0,
    notApplied: [expect.stringMatching(/Read only/i)],
  });
  await readOnlySession.request({
    kind: 'permission',
    title: 'Bash',
    detail: '',
    action: { kind: 'command', command: 'git status', cwd: process.cwd() },
  });
  expect(readOnlyForwarded).toHaveLength(1);

  // An agent cannot grant its own sessions permissions in the default mode.
  const created = await agent.workflows.create({
    name: 'Agent policy',
    definition: { ...blankDefinition(), permissionPolicy: policy },
  });
  engine.publish(created.id);
  const agentRun = engine.start(created.id, {}).run;
  await vi.waitFor(() =>
    expect(latest(engine, agentRun.id).scriptApproval).toBeDefined(),
  );
});

function confirmReview({
  workflowId,
  version,
  hash,
}: {
  workflowId: string;
  version: number;
  hash: string;
}) {
  return { workflowId, expectedVersion: version, expectedHash: hash };
}

it('preapproves only a published policy and its actual hooks before any run', async () => {
  const { engine, person, agent } = setup();
  const definition = definitionSchema.parse({
    ...scriptDefinition(),
    agentPermissions: 'standard',
    permissionPolicy: { allow: [{ kind: 'command', pattern: 'git status' }] },
    workspace: {
      repository: '/srv/app',
      baseRef: 'main',
      branch: 'test/{runId}',
      hooks: {
        afterCreate: { command: 'echo setup', environmentMode: 'minimal' },
        beforeRemove: { command: 'return true', language: 'javascript' },
      },
    },
  });
  const workflowId = imported(engine, [definition]);
  const target = { workflowId };
  const review = await person.scripts.inspectPolicy(target);
  expect(review).toMatchObject({
    workflowId,
    version: 1,
    state: 'pending',
    source: 'import',
    workflowPermissions: 'standard',
    scope: {
      allow: [{ kind: 'command', pattern: 'git status' }],
      workspace: {
        repository: '/srv/app',
        baseRef: 'main',
        branch: 'test/{runId}',
        hooks: definition.workspace!.hooks,
      },
    },
  });
  expect(review.description).toContain('Run: git status');
  expect(review.description).toContain('After create hook (bash)');
  expect(review.description).toContain('Before remove hook (javascript)');
  const confirmation = confirmReview(review);
  await expect(agent.scripts.inspectPolicy(target)).rejects.toThrow('A person');
  await expect(agent.scripts.approvePolicy(confirmation)).rejects.toThrow(
    'A person',
  );
  const draft = definitionSchema.parse({
    ...definition,
    workspace: { ...definition.workspace, repository: '/srv/other' },
  });
  await agent.workflows.update({
    id: workflowId,
    draft,
    draftRevision: engine.workflow(workflowId).draftRevision,
  });
  expect(await person.scripts.inspectPolicy(target)).toEqual(review);
  const hook = definition.workspace!.hooks!.afterCreate!;
  const hookHash = engine.scriptApprovals.required(workflowId, hook)!;
  const pendingHook = engine.store.get<ScriptApproval>(
    'scriptApprovals',
    scriptApprovalId(workflowId, hookHash),
  )!;
  const approved = await person.scripts.approvePolicy(confirmation);
  expect(approved.state).toBe('approved');
  expect(await person.scripts.approvePolicy(confirmation)).toEqual(approved);
  expect(await person.scripts.inspectPolicy(target)).toMatchObject(approved);
  for (const hook of Object.values(definition.workspace!.hooks!))
    expect(engine.scriptApprovals.required(workflowId, hook)).toBeUndefined();
  // Even with an approved policy, a separately pending hook needs approval.
  engine.store.put('scriptApprovals', pendingHook);
  expect(
    engine.scriptApprovals.pendingPolicy(workflowId, definition),
  ).toBeUndefined();
  expect((await person.scripts.inspectPolicy(target)).state).toBe('pending');
  await person.scripts.approvePolicy(confirmation);
  expect(engine.scriptApprovals.required(workflowId, hook)).toBeUndefined();
  expect(
    engine.scriptApprovals.required(workflowId, {
      command: writes(),
      language: 'javascript',
    }),
  ).toBeDefined();
  expect(engine.scriptApprovals.pendingPolicy(workflowId, draft)).toBeDefined();
  expect(engine.store.list('runs')).toHaveLength(0);
  expect(await person.scripts.settings()).toEqual({ mode: 'imports' });
});

it('cannot authorize anything in an empty Full access setup', async () => {
  const { engine, person } = setup();
  const workflowId = imported(engine, [
    { ...scriptDefinition(), agentPermissions: 'full-access' },
  ]);
  const review = await person.scripts.inspectPolicy({ workflowId });
  expect(review.state).toBe('not_required');
  expect(review.description).toContain('No permission rules.');
  expect(review.description).toContain('No workspace hooks.');
  expect(review.description).not.toContain('every action asks');
  await expect(
    person.scripts.approvePolicy(confirmReview(review)),
  ).rejects.toThrow('does not require approval');
});

it('rejects changed confirmation inputs and a new publication with identical scope', async () => {
  const { engine, person, agent } = setup();
  const definition = {
    ...blankDefinition(),
    permissionPolicy: { allow: [{ kind: 'read' as const }] },
  };
  const { id: workflowId } = await agent.workflows.create({
    name: 'Review',
    definition,
  });
  await expect(person.scripts.inspectPolicy({ workflowId })).rejects.toThrow(
    'no published version',
  );
  engine.publish(workflowId);
  const review = await person.scripts.inspectPolicy({ workflowId });
  expect(review.description).toContain(
    'Rules can still apply in a caller’s managed worktree.',
  );
  const confirmation = confirmReview(review);
  await expect(
    person.scripts.approvePolicy({
      ...confirmation,
      expectedHash: '0'.repeat(64),
    }),
  ).rejects.toThrow('policy hash changed');
  engine.publish(workflowId);
  await expect(person.scripts.approvePolicy(confirmation)).rejects.toThrow(
    'Published version',
  );
  const newReview = await person.scripts.inspectPolicy({ workflowId });
  expect(newReview).toMatchObject({
    version: 2,
    state: 'pending',
  });
  expect(newReview.hash).not.toBe(review.hash);
  await expect(
    person.scripts.approvePolicy({ ...confirmation, expectedVersion: 2 }),
  ).rejects.toThrow('policy hash changed');
  await person.scripts.saveSettings({ mode: 'off' });
  await expect(
    person.scripts.approvePolicy(confirmReview(newReview)),
  ).rejects.toThrow('does not require approval');
  expect(await person.scripts.inspectPolicy({ workflowId })).toMatchObject({
    state: 'disabled',
  });
});

it('requires a person with admin access for hook-only setup over the CLI and browser', async () => {
  const { engine } = setup();
  const hook = { command: 'echo setup' };
  const definition = definitionSchema.parse({
    ...scriptDefinition(),
    workspace: {
      repository: '/srv/repo',
      baseRef: 'main',
      branch: 'test/{runId}',
      hooks: { afterCreate: hook },
    },
  });
  const workflowId = imported(engine, [definition]);
  const token = 'test-admin-token';
  const connection = {
    ...developmentConnection(),
    requireToken: true,
    hosted: true,
    token,
  };
  const app = createApp(engine, connection);
  const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 });
  try {
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No listener');
    const url = `http://127.0.0.1:${address.port}`;
    connection.engineUrl = url;
    vi.stubEnv('INTERLOCK_URL', url);
    vi.stubEnv('INTERLOCK_API_TOKEN', token);
    const inspect = ['policy', 'inspect', workflowId];
    const review = (await runCommand(inspect)) as {
      workflowId: string;
      version: number;
      hash: string;
    };
    expect(review).toMatchObject({
      state: 'pending',
      version: 1,
      workflowPermissions: 'inherited',
      scope: {
        allow: [],
        workspace: {
          repository: '/srv/repo',
          baseRef: 'main',
          branch: 'test/{runId}',
          hooks: { afterCreate: hook },
        },
      },
    });
    const approve = [
      'policy',
      'approve',
      workflowId,
      String(review.version),
      review.hash,
    ];
    await expect(runCommand(approve.slice(0, -1))).rejects.toThrow('Usage');
    const remoteAgent = createClient(url, {
      token,
      headers: { 'x-interlock-author': 'agent' },
    });
    const confirmation = confirmReview(review);
    await expect(
      remoteAgent.scripts.approvePolicy.mutate(confirmation),
    ).rejects.toThrow('A person');
    const author = engine.tokens.create({ name: 'Author', scope: 'author' });
    vi.stubEnv('INTERLOCK_API_TOKEN', author.secret);
    await expect(runCommand(inspect)).rejects.toThrow(
      'cannot call scripts.inspectPolicy',
    );
    await expect(runCommand(approve)).rejects.toThrow(
      'cannot call scripts.approvePolicy',
    );
    const signIn = await fetch(`${url}/auth/sign-in`, {
      method: 'POST',
      headers: { origin: url, 'content-type': 'application/json' },
      body: JSON.stringify({ token: author.secret }),
    });
    expect(signIn.status).toBe(200);
    const browser = createClient(url, {
      headers: {
        origin: url,
        cookie: signIn.headers.get('set-cookie')!.split(';')[0],
      },
    });
    await expect(
      browser.scripts.approvePolicy.mutate(confirmation),
    ).rejects.toThrow('cannot call scripts.approvePolicy');
    vi.stubEnv('INTERLOCK_API_TOKEN', token);
    expect(await runCommand(approve)).toMatchObject({
      state: 'approved',
      hash: review.hash,
    });
    expect(await runCommand(inspect)).toMatchObject({ state: 'approved' });
    expect(engine.scriptApprovals.required(workflowId, hook)).toBeUndefined();
    expect(
      engine.scriptApprovals.required(workflowId, {
        language: 'javascript',
        command: writes(),
      }),
    ).toBeDefined();
  } finally {
    vi.unstubAllEnvs();
    server.close();
  }
});

it('asks again after an agent changes the worktree an approved policy covers', async () => {
  const { engine, person, agent } = setup();
  const definition = {
    ...blankDefinition(),
    permissionPolicy: { allow: [{ kind: 'edit' as const }] },
    workspace: {
      repository: '/srv/app',
      baseRef: 'HEAD',
      branch: 'interlock/{runId}',
      retention: 'remove' as const,
    },
  };
  const created = await person.workflows.create({ name: 'Scoped', definition });
  await agent.workflows.update({
    id: created.id,
    draft: {
      ...definition,
      workspace: { ...definition.workspace, repository: '/Users/me' },
    },
    draftRevision: engine.workflow(created.id).draftRevision,
  });
  engine.publish(created.id);
  const run = engine.start(created.id, {}).run;
  await vi.waitFor(() =>
    expect(latest(engine, run.id)).toMatchObject({
      kind: 'entry',
      scriptApproval: { hash: expect.any(String) as string },
    }),
  );
  const [request] = engine.requests.current();
  expect(await person.requests.get(request.target)).toMatchObject({
    script: {
      command: expect.stringContaining('worktree of /Users/me') as string,
    },
  });
});

it('keeps approved permission policy requests readable after the entry step releases', async () => {
  const { engine, person, agent } = setup();
  const created = await agent.workflows.create({
    name: 'Agent policy readback',
    definition: {
      ...blankDefinition(),
      permissionPolicy: {
        allow: [{ kind: 'command', pattern: 'git status' }],
      },
    },
  });
  engine.publish(created.id);
  const run = engine.start(created.id, {}).run;
  await vi.waitFor(() =>
    expect(latest(engine, run.id)).toMatchObject({
      kind: 'entry',
      scriptApproval: { hash: expect.any(String) as string },
    }),
  );
  const held = latest(engine, run.id);
  const [request] = engine.requests.current();
  expect(await person.requests.get(request.target)).toMatchObject({
    kind: 'scriptApproval',
    state: 'open',
    question: 'Approve permission policy',
  });

  await person.scripts.approve({ runId: run.id, executionId: held.id });
  await vi.waitFor(() =>
    expect(
      engine.run(run.id).executions.find((e) => e.id === held.id),
    ).toMatchObject({
      status: 'completed',
      approvedScriptHash: expect.any(String) as string,
    }),
  );

  // Reading the request after approval must show it as accepted, not throw not-found.
  expect(await person.requests.get(request.target)).toMatchObject({
    kind: 'scriptApproval',
    state: 'accepted',
    question: 'Approve permission policy',
    script: { language: 'permission-policy' },
  });
  // A repeated approve call stays idempotent.
  expect(
    await person.scripts.approve({ runId: run.id, executionId: held.id }),
  ).toMatchObject({ state: 'approved' });
});

it('advances multi-hook entry holds and keeps approved workspace hook requests readable', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'interlock-hook-approval-'));
  dirs.push(dir);
  const engine = new Engine(new Store(':memory:'), process.cwd(), {
    workspaceRoot: dir,
  });
  engines.push(engine);
  const person = appRouter.createCaller({ engine });

  const withHooks = definitionSchema.parse({
    ...blankDefinition(),
    workspace: {
      repository: '/nonexistent-repo-for-gate-test',
      baseRef: 'HEAD',
      branch: 'interlock/{runId}',
      retention: 'remove',
      hooks: {
        afterCreate: { command: 'echo setup', language: 'bash' },
        beforeRemove: { command: 'echo cleanup', language: 'bash' },
      },
    },
  });
  const workflowId = imported(engine, [withHooks]);
  const run = engine.start(workflowId, {}).run;
  await vi.waitFor(() =>
    expect(latest(engine, run.id)).toMatchObject({
      kind: 'entry',
      scriptApproval: { hash: expect.any(String) as string },
    }),
  );
  const held = latest(engine, run.id);
  const [firstRequest] = engine.requests.current();
  const firstDetail = await person.requests.get(firstRequest.target);
  expect(firstDetail).toMatchObject({
    kind: 'scriptApproval',
    state: 'open',
    question: 'Approve workspace hook',
    script: { command: 'echo setup' },
  });

  // Approving the first hook advances the hold to the second pending hook.
  await person.scripts.approve({ runId: run.id, executionId: held.id });
  await vi.waitFor(async () => {
    const detail = await person.requests.get(firstRequest.target);
    expect(detail).toMatchObject({
      kind: 'scriptApproval',
      state: 'open',
      question: 'Approve workspace hook',
      script: { command: 'echo cleanup' },
    });
  });

  // Approving the second hook releases the entry step and leaves the request readable as accepted.
  await person.scripts.approve({ runId: run.id, executionId: held.id });
  await vi.waitFor(() => {
    const entry = engine.run(run.id).executions.find((e) => e.id === held.id);
    expect(entry?.scriptApproval).toBeUndefined();
    expect(entry?.approvedScriptHash).toBeTruthy();
  });
  expect(await person.requests.get(firstRequest.target)).toMatchObject({
    kind: 'scriptApproval',
    state: 'accepted',
    question: 'Approve workspace hook',
    script: { command: 'echo cleanup' },
  });
});

it('keeps an approved entry policy readable after the run advances to a newer version', async () => {
  const { engine, person, agent } = setup();
  const created = await agent.workflows.create({
    name: 'Version move policy readback',
    definition: {
      ...blankDefinition(),
      permissionPolicy: {
        allow: [{ kind: 'command', pattern: 'git status' }],
      },
    },
  });
  engine.publish(created.id);
  const run = engine.start(created.id, {}, undefined, undefined, {
    versionPolicy: 'latest-compatible',
  }).run;
  await vi.waitFor(() =>
    expect(latest(engine, run.id)).toMatchObject({
      kind: 'entry',
      scriptApproval: { hash: expect.any(String) as string },
    }),
  );
  const held = latest(engine, run.id);
  const [request] = engine.requests.current();

  // Publish v2 without the permission policy while v1's entry is still held.
  await person.workflows.update({
    id: created.id,
    draft: blankDefinition(),
    draftRevision: engine.workflow(created.id).draftRevision,
  });
  engine.publish(created.id);

  // Approving releases v1's entry step and latest-compatible advances run.version to 2.
  await person.scripts.approve({ runId: run.id, executionId: held.id });
  await vi.waitFor(() => expect(engine.run(run.id).version).toBe(2));

  // Reading the v1 approval request still resolves against execution.version (1).
  expect(await person.requests.get(request.target)).toMatchObject({
    kind: 'scriptApproval',
    state: 'accepted',
    question: 'Approve permission policy',
    script: { language: 'permission-policy' },
  });
});
