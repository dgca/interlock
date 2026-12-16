import { createServer } from 'node:http';
import { serve } from '@hono/node-server';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyWorkflowEdits,
  blankDefinition,
  compareWorkflow,
  scheduleManageInputSchema,
  type BudgetPolicy,
} from '@interlock/core';
import { wideningChanges } from '@interlock/core/proposals';
import { Store } from '@interlock/storage';
import { Engine } from '@interlock/runtime';
import { createApp } from '../packages/server/src/app';
import { importStarter } from '../packages/server/src/starters';

const cleanups: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
});

async function startServer(engine: Engine) {
  const server = serve({
    fetch: createApp(engine).fetch,
    hostname: '127.0.0.1',
    port: 0,
  });
  await new Promise<void>((resolve) =>
    server.listening ? resolve() : server.once('listening', resolve),
  );
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No listener');
  cleanups.push(
    () =>
      new Promise<void>((resolve, reject) =>
        server.close((e) => (e ? reject(e) : resolve())),
      ),
  );
  return `http://127.0.0.1:${address.port}`;
}

const claimBudget = (max: number): BudgetPolicy => ({
  scope: 'lifecycle',
  unknownUsage: 'allow',
  limits: { claims: { max } },
});

describe('budgets for HTTP API, triggers, workflows, and intake starter (#558)', () => {
  it('accepts budget on POST /api/runs, enforces it, and honors idempotency receipts', async () => {
    const store = new Store(':memory:');
    const engine = new Engine(store, process.cwd());
    cleanups.push(() => {
      engine.stop();
      store.close();
    });
    const url = await startServer(engine);
    const wf = engine.create('HTTP budgeted', '', blankDefinition());
    engine.publish(wf.id);

    // Invalid budget is rejected with 400.
    const invalid = await fetch(`${url}/api/runs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        workflowId: wf.id,
        input: {},
        budget: { scope: 'lifecycle', limits: {} },
      }),
    });
    expect(invalid.status).toBe(400);

    // Valid budget with max 0 claims installs and immediately blocks claims.
    const created = await fetch(`${url}/api/runs`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'idempotency-key': 'http-budget-key-1',
      },
      body: JSON.stringify({
        workflowId: wf.id,
        input: {},
        budget: claimBudget(0),
      }),
    });
    expect(created.status).toBe(202);
    const body = (await created.json()) as {
      runId: string;
      waiting?: { kind: string };
    };
    expect(body.waiting?.kind).toBe('budget');
    expect(engine.budgets.read(body.runId).budget).toEqual(claimBudget(0));
    expect(engine.available(body.runId)).toHaveLength(0);

    // Replaying with the same key and budget returns 202 and the same run.
    const replay = await fetch(`${url}/api/runs`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'idempotency-key': 'http-budget-key-1',
      },
      body: JSON.stringify({
        workflowId: wf.id,
        input: {},
        budget: claimBudget(0),
      }),
    });
    expect(replay.status).toBe(202);
    expect(((await replay.json()) as { runId: string }).runId).toBe(body.runId);

    // Reusing the same key with a different budget returns 409 Conflict.
    const conflict = await fetch(`${url}/api/runs`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'idempotency-key': 'http-budget-key-1',
      },
      body: JSON.stringify({
        workflowId: wf.id,
        input: {},
        budget: claimBudget(5),
      }),
    });
    expect(conflict.status).toBe(409);
  });

  it('installs workflow defaultBudget on starts and lets explicit caller or trigger budget override it', async () => {
    const store = new Store(':memory:');
    const engine = new Engine(store, process.cwd());
    cleanups.push(() => {
      engine.stop();
      store.close();
    });
    const url = await startServer(engine);

    const def = blankDefinition();
    def.defaultBudget = claimBudget(2);
    const wf = engine.create('Default budgeted', '', def);
    engine.publish(wf.id);

    // Workflow edit, diff, and proposal risk helpers track defaultBudget.
    const edited = applyWorkflowEdits(def, [
      { op: 'update_settings', set: { defaultBudget: claimBudget(10) } },
    ]).definition!;
    expect(edited.defaultBudget).toEqual(claimBudget(10));
    const cleared = applyWorkflowEdits(edited, [
      { op: 'update_settings', unset: ['defaultBudget'] },
    ]).definition!;
    expect(cleared.defaultBudget).toBeUndefined();
    expect(
      compareWorkflow(edited, def).workflow.some(
        (s) => s.title === 'Default run budget',
      ),
    ).toBe(true);
    expect(
      wideningChanges(def, edited).some((c) => c.field === 'defaultBudget'),
    ).toBe(true);

    // MCP author profile keeps a self-contained config.budget description and
    // scheduleManageInputSchema.safeParse rejects malformed budgets cleanly.
    const mcpClient = new Client({ name: 'author-check', version: '1' });
    await mcpClient.connect(
      new StreamableHTTPClientTransport(new URL(`${url}/mcp/author`)),
    );
    cleanups.push(() => mcpClient.close());
    const triggerTool = (await mcpClient.listTools()).tools.find(
      (t) => t.name === 'manage_workflow_triggers',
    );
    expect(triggerTool).toBeTruthy();
    const requestProps = (
      triggerTool!.inputSchema as {
        properties?: {
          request?: {
            properties?: {
              config?: {
                anyOf?: {
                  properties?: {
                    budget?: { description?: string; $ref?: string };
                  };
                }[];
              };
            };
          };
        };
      }
    ).properties?.request?.properties?.config?.anyOf;
    expect(requestProps?.length).toBeGreaterThanOrEqual(2);
    expect(requestProps?.[0]?.properties?.budget?.description).toContain(
      'scope',
    );
    expect(
      requestProps?.[1]?.properties?.budget?.description ??
        requestProps?.[1]?.properties?.budget?.$ref,
    ).toBeTruthy();
    const invalidParse = scheduleManageInputSchema.safeParse({
      action: 'create',
      workflowId: wf.id,
      config: {
        kind: 'schedule',
        name: 'Bad budget',
        timing: { type: 'interval', intervalMs: 60_000 },
        budget: { scope: 'run', limits: {} },
      },
    });
    expect(invalidParse.success).toBe(false);

    // Direct start without explicit budget inherits workflow defaultBudget.
    const inherited = engine.start(wf.id, {});
    expect(engine.budgets.read(inherited.run.id).budget).toEqual(
      claimBudget(2),
    );

    // HTTP start without explicit budget inherits workflow defaultBudget.
    const httpInherited = await fetch(`${url}/api/runs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ workflowId: wf.id, input: {} }),
    });
    expect(httpInherited.status).toBe(202);
    const httpRunId = ((await httpInherited.json()) as { runId: string }).runId;
    expect(engine.budgets.read(httpRunId).budget).toEqual(claimBudget(2));

    // Explicit caller budget overrides workflow defaultBudget.
    const overridden = engine.start(wf.id, {}, undefined, claimBudget(7));
    expect(engine.budgets.read(overridden.run.id).budget).toEqual(
      claimBudget(7),
    );
  });

  it('installs trigger config.budget (or workflow defaultBudget) on schedule and event triggers', () => {
    vi.useFakeTimers();
    vi.setSystemTime('2026-11-07T12:00:00.000Z');
    cleanups.push(() => {
      vi.useRealTimers();
    });
    const store = new Store(':memory:');
    const engine = new Engine(store, process.cwd());
    cleanups.push(() => {
      engine.stop();
      store.close();
    });

    const targetDef = blankDefinition();
    targetDef.defaultBudget = claimBudget(3);
    const target = engine.create('Scheduled target', '', targetDef);
    engine.publish(target.id);

    // 1. Schedule trigger with explicit budget overrides workflow defaultBudget;
    //    a second schedule trigger with no explicit budget inherits defaultBudget.
    const createdSchedule = engine.triggers.mutate({
      action: 'create',
      workflowId: target.id,
      config: {
        kind: 'schedule',
        name: 'Budgeted schedule',
        timing: { type: 'interval', intervalMs: 60_000 },
        budget: claimBudget(0),
      },
    }).trigger!;
    const schedule = engine.triggers.mutate({
      action: 'enable',
      id: createdSchedule.id,
      expectedRevision: createdSchedule.revision,
    }).trigger!;
    const createdInheritedSchedule = engine.triggers.mutate({
      action: 'create',
      workflowId: target.id,
      config: {
        kind: 'schedule',
        name: 'Inherited schedule',
        timing: { type: 'interval', intervalMs: 60_000 },
      },
    }).trigger!;
    const inheritedSchedule = engine.triggers.mutate({
      action: 'enable',
      id: createdInheritedSchedule.id,
      expectedRevision: createdInheritedSchedule.revision,
    }).trigger!;
    const storedSchedule = store.get<{ nextFireAt: string }>(
      'workflowTriggers',
      schedule.id,
    )!;
    vi.setSystemTime(Date.parse(storedSchedule.nextFireAt) + 1000);
    engine.pump();
    const scheduledRuns = store
      .runs()
      .filter((r) => r.schedule?.triggerId === schedule.id);
    expect(scheduledRuns).toHaveLength(1);
    expect(engine.budgets.read(scheduledRuns[0].id).budget).toEqual(
      claimBudget(0),
    );
    expect(engine.projectRun(scheduledRuns[0].id).waiting?.kind).toBe('budget');
    const inheritedScheduledRuns = store
      .runs()
      .filter((r) => r.schedule?.triggerId === inheritedSchedule.id);
    expect(inheritedScheduledRuns).toHaveLength(1);
    expect(engine.budgets.read(inheritedScheduledRuns[0].id).budget).toEqual(
      claimBudget(3),
    );

    // 2. Event trigger with no explicit budget inherits workflow defaultBudget;
    //    a second event trigger with explicit budget overrides it.
    const source = engine.create('Event source', '', blankDefinition());
    engine.publish(source.id);
    const handlerDef = blankDefinition();
    handlerDef.defaultBudget = claimBudget(4);
    const handler = engine.create('Event handler', '', handlerDef);
    engine.publish(handler.id);

    const createdInherited = engine.triggers.mutate({
      action: 'create',
      workflowId: handler.id,
      config: {
        kind: 'event',
        name: 'Inherited budget handler',
        events: ['completed'],
        scope: { type: 'workflow', workflowId: source.id },
      },
    }).trigger!;
    const inheritedTrigger = engine.triggers.mutate({
      action: 'enable',
      id: createdInherited.id,
      expectedRevision: createdInherited.revision,
    }).trigger!;
    const createdExplicit = engine.triggers.mutate({
      action: 'create',
      workflowId: handler.id,
      config: {
        kind: 'event',
        name: 'Explicit budget handler',
        events: ['completed'],
        scope: { type: 'workflow', workflowId: source.id },
        budget: claimBudget(1),
      },
    }).trigger!;
    const explicitTrigger = engine.triggers.mutate({
      action: 'enable',
      id: createdExplicit.id,
      expectedRevision: createdExplicit.revision,
    }).trigger!;

    const srcRun = engine.start(source.id, {});
    const work = engine.available(srcRun.run.id)[0];
    const claimed = engine.claim(work.id, {
      workerId: 'w1',
      tools: [],
      skills: [],
      freshContext: false,
    });
    engine.submit(work.id, claimed.token!, { done: true });
    engine.pump();

    const inheritedRunId = (
      engine.triggers.inspect(inheritedTrigger.id) as {
        deliveries: { items: { runId?: string }[] };
      }
    ).deliveries.items[0]?.runId;
    const explicitRunId = (
      engine.triggers.inspect(explicitTrigger.id) as {
        deliveries: { items: { runId?: string }[] };
      }
    ).deliveries.items[0]?.runId;
    expect(inheritedRunId).toBeTruthy();
    expect(explicitRunId).toBeTruthy();
    expect(engine.budgets.read(inheritedRunId!).budget).toEqual(claimBudget(4));
    expect(engine.budgets.read(explicitRunId!).budget).toEqual(claimBudget(1));
  });

  it('allows the GitHub issue intake starter to forward targetBudget to POST /api/runs', async () => {
    const store = new Store(':memory:');
    const engine = new Engine(store, process.cwd());
    cleanups.push(() => {
      engine.stop();
      store.close();
    });

    const app = createApp(engine);
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        if (req.url?.startsWith('/api/')) {
          void Promise.resolve(
            app.request(`http://127.0.0.1${req.url}`, {
              method: req.method,
              headers: { 'content-type': 'application/json' },
              body: body || undefined,
            }),
          ).then(async (response) => {
            res.writeHead(response.status, {
              'content-type': 'application/json',
            });
            res.end(await response.text());
          });
          return;
        }
        if (req.method === 'GET') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify([
              {
                number: 42,
                title: 'Test issue',
                body: 'Please fix',
                html_url: 'https://github.com/acme/demo/issues/42',
                user: { login: 'octocat' },
                labels: [{ name: 'interlock' }],
              },
            ]),
          );
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ number: 42 }));
      });
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    cleanups.push(
      () =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
        }),
    );
    const { port } = server.address() as { port: number };
    const base = `http://127.0.0.1:${port}`;
    engine.executors.mcpUrl = `${base}/mcp/execute`;

    const target = engine.create('Intake target', '', blankDefinition());
    engine.publish(target.id);

    const intakeId = importStarter(engine, {
      starterId: 'github-issue-intake',
      requestId: 'intake-budget-test',
    }).workflow.id;
    const token = engine.variables.get('interlock-github-token');
    engine.variables.mutate({
      action: 'update',
      id: token.id,
      expectedRevision: token.revision,
      value: 'ghp_test_token',
    });
    const wf = engine.workflow(intakeId);
    engine.update(intakeId, {
      draftRevision: wf.draftRevision,
      draft: JSON.parse(
        JSON.stringify(wf.draft).replaceAll('https://api.github.com', base),
      ) as typeof wf.draft,
    });
    engine.publish(intakeId);

    const intakeRun = engine.start(intakeId, {
      owner: 'acme',
      repo: 'demo',
      label: 'interlock',
      pickedUpLabel: 'interlock-started',
      targetWorkflowId: target.id,
      targetBudget: claimBudget(0),
    });

    // Wait for intake batch scripts to finish.
    const deadline = Date.now() + 10000;
    while (
      Date.now() < deadline &&
      !['completed', 'failed'].includes(engine.run(intakeRun.run.id).status)
    ) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    expect(engine.run(intakeRun.run.id).status).toBe('completed');
    const targetRuns = store.runs().filter((r) => r.workflowId === target.id);
    expect(targetRuns).toHaveLength(1);
    expect(engine.budgets.read(targetRuns[0].id).budget).toEqual(
      claimBudget(0),
    );
    expect(engine.projectRun(targetRuns[0].id).waiting?.kind).toBe('budget');
  });
});
