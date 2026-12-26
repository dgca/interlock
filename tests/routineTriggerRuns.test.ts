import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import {
  definitionSchema,
  nodeSchema,
  type Json,
  type Run,
  type WorkflowDefinition,
} from '@interlock/core';
import { Engine } from '@interlock/runtime';
import { exportWorkflows } from '@interlock/runtime/transfer';
import { Store } from '@interlock/storage';
import { appRouter } from '../packages/server/src/router';
import { batchDefinition } from './fixtures/batch';
import { workflowCall } from './fixtures/detached';
import { parallelDefinition } from './fixtures/parallel';

const engines: Engine[] = [];
const directories: string[] = [];

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const e of engines.splice(0)) {
    e.stop();
    e.store.close();
  }
  for (const dir of directories.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

function createEngine(dir?: string) {
  const engine = new Engine(
    new Store(dir ? join(dir, 'state.db') : ':memory:'),
    dir ?? process.cwd(),
  );
  engines.push(engine);
  return engine;
}

const simpleDef = () =>
  definitionSchema.parse({
    inputSchema: {},
    outputSchema: {},
    maxSteps: 10,
    nodes: [
      { id: 'entry', kind: 'entry', label: 'Start', position: { x: 0, y: 0 } },
      { id: 'exit', kind: 'exit', label: 'Done', position: { x: 200, y: 0 } },
    ],
    edges: [{ id: 'e1', source: 'entry', target: 'exit', port: 'default' }],
  });

it('stamps routine: true on runs started by routine schedule and event triggers and inherits across continueAsNew', () => {
  vi.useFakeTimers();
  const baseMs = Date.parse('2026-06-01T12:00:00.000Z');
  vi.setSystemTime(baseMs);
  const dir = mkdtempSync(join(tmpdir(), 'interlock-routine-'));
  directories.push(dir);
  const e = createEngine(dir);

  const pollWf = e.create(
    'Routine poll',
    '',
    definitionSchema.parse({
      inputSchema: {
        type: 'object',
        properties: { step: { type: 'number' } },
      },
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
          id: 'check',
          kind: 'condition',
          label: 'First step?',
          path: 'step',
          equals: 1,
          position: { x: 180, y: 0 },
        },
        {
          id: 'bump',
          kind: 'agent',
          label: 'Next step',
          prompt: 'Advance step',
          position: { x: 360, y: -60 },
        },
        {
          id: 'roll',
          kind: 'exit',
          label: 'Continue',
          continueAsNew: { maxRuns: 5 },
          position: { x: 540, y: -60 },
        },
        {
          id: 'done',
          kind: 'exit',
          label: 'Done',
          position: { x: 360, y: 60 },
        },
      ],
      edges: [
        { id: 'e1', source: 'entry', target: 'check', port: 'default' },
        { id: 'e2', source: 'check', target: 'bump', port: 'true' },
        { id: 'e3', source: 'bump', target: 'roll', port: 'default' },
        { id: 'e4', source: 'check', target: 'done', port: 'false' },
      ],
    }),
  );
  e.publish(pollWf.id);

  const handlerWf = e.create('Routine handler', '', simpleDef());
  e.publish(handlerWf.id);

  const schedule = e.triggers.mutate({
    action: 'create',
    workflowId: pollWf.id,
    enabled: true,
    config: {
      kind: 'schedule',
      name: 'Poll every minute',
      routine: true,
      timing: { type: 'interval', intervalMs: 60_000 },
      input: { step: 1 },
      overlapPolicy: 'skip',
      missedFirePolicy: 'skip',
    },
  });
  expect(schedule.trigger?.routine).toBe(true);

  const eventTrigger = e.triggers.mutate({
    action: 'create',
    workflowId: handlerWf.id,
    enabled: true,
    config: {
      kind: 'event',
      name: 'Handle completed poll',
      routine: true,
      events: ['completed'],
      scope: { type: 'workflow', workflowId: pollWf.id },
    },
  });
  expect(eventTrigger.trigger?.routine).toBe(true);

  vi.setSystemTime(baseMs + 60_000);
  e.pump();

  const detail = e.triggers.inspect(schedule.trigger!.id);
  const fires = 'fires' in detail ? detail.fires.items : [];
  expect(fires.length).toBeGreaterThan(0);
  const firstRunId = fires[0].runId!;
  const work = e.available(firstRunId)[0];
  const claim = e.claim(work.id, {
    workerId: 'routine-test',
    tools: [],
    skills: [],
    freshContext: false,
  });
  e.submit(work.id, claim.token!, { step: 2 });
  e.pump();
  e.pump();

  const firstRun = e.run(firstRunId);
  expect(firstRun.status).toBe('completed');
  expect(firstRun.routine).toBe(true);
  expect(firstRun.chain?.nextRunId).toBeTruthy();

  const successor = e.run(firstRun.chain!.nextRunId!);
  expect(successor.status).toBe('completed');
  expect(successor.routine).toBe(true);

  const eventDetail = e.triggers.inspect(eventTrigger.trigger!.id);
  const deliveries =
    'deliveries' in eventDetail ? eventDetail.deliveries.items : [];
  expect(deliveries.length).toBeGreaterThan(0);
  const handlerRun = e.run(deliveries[0].runId!);
  expect(handlerRun.status).toBe('completed');
  expect(handlerRun.routine).toBe(true);

  // Portable export preserves routine flag on schedule and event triggers
  const exported = exportWorkflows(e.store, pollWf.id);
  const exportedPoll = exported.workflows.find((w) => w.id === pollWf.id);
  expect(
    exportedPoll?.schedules?.find((t) => t.id === schedule.trigger!.id)?.config
      .routine,
  ).toBe(true);
  const exportedHandler = exportWorkflows(e.store, handlerWf.id).workflows.find(
    (w) => w.id === handlerWf.id,
  );
  expect(
    exportedHandler?.eventTriggers?.find(
      (t) => t.id === eventTrigger.trigger!.id,
    )?.config.routine,
  ).toBe(true);

  // Updating a trigger without routine clears it
  const updated = e.triggers.mutate({
    action: 'update',
    id: schedule.trigger!.id,
    expectedRevision: schedule.trigger!.revision,
    config: {
      kind: 'schedule',
      name: 'Poll every minute',
      timing: { type: 'interval', intervalMs: 60_000 },
      input: { step: 1 },
      overlapPolicy: 'skip',
      missedFirePolicy: 'skip',
    },
  });
  expect(updated.trigger?.routine).toBeUndefined();
  e.stop();
  e.store.close();
  engines.pop();
  const reopened = createEngine(dir);
  expect(reopened.run(firstRunId).routine).toBe(true);
  expect(reopened.report({}).summary.totalRuns).toBe(0);
  expect(
    reopened
      .report({ includeRoutine: true })
      .usage.byRun.map((run) => run.runId),
  ).toEqual(expect.arrayContaining([firstRunId, successor.id, handlerRun.id]));
});

const tags = { source: 'poll' };
const scheduleConfig = {
  kind: 'schedule',
  name: 'Poll',
  timing: { type: 'interval', intervalMs: 60_000 },
  tags,
} as const;

function publish(engine: Engine, definition: WorkflowDefinition) {
  const workflow = engine.create('Sync', '', definition);
  engine.publish(workflow.id);
  return workflow.id;
}

function schedule(
  engine: Engine,
  workflowId: string,
  input: Json,
  routine = true,
) {
  return engine.triggers.mutate({
    action: 'create',
    workflowId,
    enabled: true,
    config: { ...scheduleConfig, input, routine },
  }).trigger!;
}

function fire(engine: Engine, id: string) {
  vi.setSystemTime(Date.now() + 60_000);
  engine.pump();
  return engine.run(engine.triggers.inspect(id).fires.items[0].runId!);
}

it('marks Batch items, waited workflows, Parallel branches and their leaves but stops at independent starts', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const engine = createEngine();
  const leaf = publish(engine, simpleDef());
  const parallel = parallelDefinition();
  parallel.nodes = parallel.nodes.map((node) =>
    node.kind === 'agent'
      ? nodeSchema.parse({
          ...workflowCall(leaf).nodes[1],
          id: node.id,
          parallelId: node.parallelId,
          parallelBranchId: node.parallelBranchId,
        })
      : node,
  );
  const target = publish(engine, parallel);
  const batch = publish(engine, batchDefinition(workflowCall(target).nodes[1]));
  const detached = publish(engine, workflowCall(target, 'detached'));
  const poll = schedule(engine, batch, [{}, {}]);
  const launcher = schedule(engine, detached, {});
  // Later writes add item and caller metadata. Check the initial record too.
  const initial = new Map<string, Run>();
  const put = engine.store.put.bind(engine.store);
  vi.spyOn(engine.store, 'put').mockImplementation((collection, value) => {
    put(collection, value);
    if (collection === 'runs' && !initial.has(value.id))
      initial.set(value.id, engine.run(value.id));
  });
  const root = fire(engine, poll.id);
  expect(root).toMatchObject({ routine: true, status: 'completed' });
  const attached = engine.inspect(root.id).descendants;
  expect(attached.filter((r) => r.batchNodeId)).toHaveLength(2);
  expect(attached.filter((r) => r.parallelBranch)).toHaveLength(4);
  expect(attached.filter((r) => r.workflowId === leaf)).toHaveLength(4);
  for (const run of attached) {
    expect(initial.get(run.id)?.routine).toBe(true);
    expect(run).toMatchObject({ routine: true, status: 'completed' });
  }

  const launcherId = engine.triggers.inspect(launcher.id).fires.items[0].runId!;
  const [subtree] = engine.inspect(launcherId).children;
  expect(initial.get(subtree.id)).toMatchObject({
    parentRunId: launcherId,
    parentMode: 'detached',
  });
  const caller = appRouter.createCaller({ engine });
  const separate = await caller.runs.start({
    workflowId: target,
    input: {},
    tags,
  });
  const visible: string[] = [];
  for (const parent of [subtree, separate.run]) {
    const runs = [parent, ...engine.inspect(parent.id).descendants];
    expect(runs).toHaveLength(5);
    for (const run of runs) {
      expect(run).toMatchObject({ status: 'completed', tags });
      expect(initial.get(run.id)).not.toHaveProperty('routine');
      expect(run).not.toHaveProperty('routine');
      visible.push(run.id);
    }
  }
  const dashboard = await caller.report.dashboard();
  expect(dashboard.counts.current).toMatchObject({
    runs: visible.length,
    hiddenRoutineCount: attached.length + 2,
  });
  expect(dashboard.report.usage.byRun.map((r) => r.runId).sort()).toEqual(
    visible.sort(),
  );
  expect(
    (await caller.runs.summaries({ tab: 'history' })).items
      .map((r) => r.id)
      .sort(),
  ).toEqual([subtree.id, separate.run.id].sort());
});

it.each([true, false])(
  'uses the event setting for a handler and its Failed-route call when source routine is %s',
  (sourceRoutine) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const engine = createEngine();
    const source = publish(engine, simpleDef());
    const leaf = publish(engine, simpleDef());
    const handler = workflowCall(leaf);
    handler.nodes[1] = nodeSchema.parse({
      ...handler.nodes[1],
      onFailure: 'route',
    });
    handler.edges.push({
      id: 'failure',
      source: 'agent',
      target: 'exit',
      port: 'failed',
    });
    const event = engine.triggers.mutate({
      action: 'create',
      workflowId: publish(engine, handler),
      enabled: true,
      config: {
        kind: 'event',
        name: 'Handle sync',
        events: ['completed'],
        scope: { type: 'workflow', workflowId: source },
        ...(!sourceRoutine ? { routine: true } : {}),
      },
    }).trigger!;
    const poll = fire(engine, schedule(engine, source, {}, sourceRoutine).id);
    expect(poll.routine).toBe(sourceRoutine || undefined);
    engine.pump();
    const delivery = engine.triggers.inspect(event.id).deliveries.items[0];
    const { run, children } = engine.inspect(delivery.runId!);
    expect(children).toHaveLength(1);
    for (const row of [run, children[0]]) {
      expect(row.status).toBe('completed');
      expect(row.routine).toBe(sourceRoutine ? undefined : true);
    }
  },
);

it('leaves historical children unmarked when reopening a routine parent', () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const dir = mkdtempSync(join(tmpdir(), 'interlock-legacy-'));
  directories.push(dir);
  const engine = createEngine(dir);
  const child = publish(engine, simpleDef());
  const parent = publish(engine, workflowCall(child));
  const run = fire(engine, schedule(engine, parent, {}).id);
  const [legacy] = engine.inspect(run.id).children;
  // Earlier releases only marked the parent.
  delete legacy.routine;
  engine.store.put('runs', legacy);
  engine.stop();
  engine.store.close();
  engines.pop();

  const reopened = createEngine(dir);
  expect(reopened.run(run.id).routine).toBe(true);
  expect(reopened.run(legacy.id)).not.toHaveProperty('routine');
  expect(reopened.report({}).usage.byRun.map((row) => row.runId)).toEqual([
    legacy.id,
  ]);
});

it('keeps the captured flag across a trigger edit, restart, late dispatch and parent retry', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const dir = mkdtempSync(join(tmpdir(), 'interlock-routine-'));
  directories.push(dir);
  let engine = createEngine(dir);
  const child = publish(engine, batchDefinition());
  const gated = workflowCall(child);
  gated.nodes.push(
    nodeSchema.parse({ id: 'gate', kind: 'input', label: 'Items' }),
  );
  gated.edges[0].target = 'gate';
  gated.edges.push({
    id: 'ready',
    source: 'gate',
    target: 'agent',
    port: 'default',
  });
  const parent = publish(engine, gated);
  const trigger = schedule(engine, parent, {});
  const first = fire(engine, trigger.id);
  expect(first.executions.at(-1)).toMatchObject({
    nodeId: 'gate',
    childRunIds: [],
  });
  engine.triggers.mutate({
    action: 'update',
    id: trigger.id,
    expectedRevision: trigger.revision,
    config: scheduleConfig,
  });
  engine.stop();
  engine.store.close();
  engines.pop();
  engine = createEngine(dir);
  const gate = { runId: first.id, executionId: first.executions.at(-1)!.id };
  engine.externalInputs.mutate({
    ...gate,
    action: 'submit',
    requestId: 'items',
    expectedRevision: 0,
    value: [1, 2],
  });
  engine.externalInputs.mutate({
    ...gate,
    action: 'accept',
    expectedRevision: 1,
  });
  const [batch] = engine.inspect(first.id).children;
  const items = engine.inspect(batch.id).children;
  expect(items).toHaveLength(2);
  const ids = [batch.id, ...items.map((item) => item.id)];
  for (const id of [first.id, ...ids])
    expect(engine.run(id).routine).toBe(true);
  const caller = appRouter.createCaller({ engine });
  expect((await caller.report.summary()).summary.totalRuns).toBe(4);
  const claim = () =>
    engine.claim(engine.available(first.id)[0].id, {
      workerId: 'routine',
      tools: [],
      skills: [],
      freshContext: false,
    });
  const done = claim();
  engine.usage.report({
    workId: done.id,
    attempt: done.attempt,
    token: done.token!,
    snapshot: {
      sequence: 1,
      final: true,
      models: [
        {
          provider: 'test',
          model: 'worker',
          inputTokens: 10,
          outputTokens: 2,
          cost: { amountMicros: 42, currency: 'USD', source: 'test' },
        },
      ],
    },
  });
  engine.submit(done.id, done.token!, {});
  const failed = claim();
  engine.reportFailure(failed.id, failed.token!, 'Try again');
  expect(engine.run(first.id).status).toBe('failed');
  const failure = await caller.report.dashboard();
  expect(failure.counts.current).toMatchObject({
    failed: 3,
    hiddenRoutineCount: 1,
  });
  expect(failure.report.usage.byRun.map((r) => r.runId)).toContain(
    failed.runId,
  );
  engine.retry(first.id);
  expect(engine.available(first.id).map((work) => work.runId)).toEqual([
    failed.runId,
  ]);
  const retry = claim();
  engine.submit(retry.id, retry.token!, {});
  expect(engine.run(first.id)).toMatchObject({
    status: 'completed',
    routine: true,
  });
  expect(
    engine
      .inspect(first.id)
      .descendants.map((r) => r.id)
      .sort(),
  ).toEqual(ids.sort());
  for (const id of ids) expect(engine.run(id).routine).toBe(true);
  const hidden = await caller.report.dashboard({ limit: 1 });
  expect(hidden.counts.current).toMatchObject({
    runs: 0,
    hiddenRoutineCount: 4,
  });
  expect(hidden.report.usage.byRun).toEqual([]);
  expect(hidden.report.usage.costs).toEqual([]);
  for (const filter of [{ includeRoutine: true }, { workflowId: child }]) {
    const summary = await caller.report.summary(filter);
    const dashboard = await caller.report.dashboard(filter);
    const expected = 'workflowId' in filter ? ids : [first.id, ...ids];
    expect(dashboard.counts.current).toMatchObject({
      runs: expected.length,
      hiddenRoutineCount: 0,
    });
    for (const report of [summary, dashboard.report]) {
      expect(report.usage.byRun.map((r) => r.runId).sort()).toEqual(
        expected.sort(),
      );
      expect(report.usage.tokens.inputTokens).toBe(10);
      expect(report.usage.costs[0].amountMicros).toBe(42);
    }
  }
  const next = fire(engine, trigger.id);
  expect(next.id).not.toBe(first.id);
  expect(next).not.toHaveProperty('routine');
});

it('hides completed routine runs from global Runs by default while keeping failures, attention, and workflow views visible', async () => {
  const e = createEngine();
  const realWf = e.create('Feature build', '', simpleDef());
  e.publish(realWf.id);
  const pollWf = e.create('Issue intake', '', simpleDef());
  e.publish(pollWf.id);

  const seedRun = (
    id: string,
    workflowId: string,
    workflowName: string,
    status: Run['status'],
    createdAt: string,
    routine?: boolean,
  ) => {
    const run: Run = {
      id,
      workflowId,
      workflowName,
      version: 1,
      status,
      input: {},
      value: {},
      cursor: 'exit',
      executions: [],
      createdAt,
      updatedAt: createdAt,
      ...(routine !== undefined ? { routine } : {}),
      ...(status === 'failed' ? { error: 'GitHub 500' } : {}),
    };
    e.store.put('runs', run);
  };

  // Seed 3 real completed runs + 150 completed routine runs + 1 failed routine + 1 cancelled routine + 1 active routine
  for (let i = 0; i < 3; i++) {
    seedRun(
      `real-${i}`,
      realWf.id,
      realWf.name,
      'completed',
      new Date(Date.parse('2026-06-01T10:00:00.000Z') + i * 1000).toISOString(),
    );
  }
  for (let i = 0; i < 150; i++) {
    seedRun(
      `poll-${i}`,
      pollWf.id,
      pollWf.name,
      'completed',
      new Date(Date.parse('2026-06-01T11:00:00.000Z') + i * 1000).toISOString(),
      true,
    );
  }
  seedRun(
    'poll-failed',
    pollWf.id,
    pollWf.name,
    'failed',
    '2026-06-01T12:00:00.000Z',
    true,
  );
  seedRun(
    'poll-cancelled',
    pollWf.id,
    pollWf.name,
    'cancelled',
    '2026-06-01T12:01:00.000Z',
    true,
  );
  seedRun(
    'poll-waiting',
    pollWf.id,
    pollWf.name,
    'waiting',
    '2026-06-01T12:02:00.000Z',
    true,
  );

  // Global History hides the 150 completed routine runs, keeps failed/cancelled/real runs, and pages accurately
  const page1 = e.store.runSummaries({ tab: 'history', offset: 0, limit: 2 }, [
    'poll-waiting',
  ]);
  expect(page1.hiddenRoutineCount).toBe(150);
  expect(page1.counts).toEqual({ active: 1, attention: 1, history: 5 });
  expect(page1.total).toBe(5);
  expect(page1.nextOffset).toBe(2);
  expect(page1.items.map((r) => r.id)).toEqual([
    'poll-cancelled',
    'poll-failed',
  ]);
  expect(page1.items[0].routine).toBe(true);

  const page2 = e.store.runSummaries({ tab: 'history', offset: 2, limit: 10 }, [
    'poll-waiting',
  ]);
  expect(page2.items.map((r) => r.id)).toEqual(['real-2', 'real-1', 'real-0']);
  expect(page2.nextOffset).toBeNull();

  // Global Active & Attention still surface waiting routine run and report hiddenRoutineCount
  const active = e.store.runSummaries({ tab: 'active', offset: 0, limit: 10 }, [
    'poll-waiting',
  ]);
  expect(active.items.map((r) => r.id)).toEqual(['poll-waiting']);
  expect(active.hiddenRoutineCount).toBe(150);

  // An explicit completed status filter still hides completed routine runs
  const completedOnly = e.store.runSummaries(
    { tab: 'history', status: 'completed', offset: 0, limit: 6 },
    ['poll-waiting'],
  );
  expect(completedOnly.items.map((r) => r.id)).toEqual([
    'real-2',
    'real-1',
    'real-0',
  ]);
  expect(completedOnly.hiddenRoutineCount).toBe(150);

  // Explicit includeRoutine: true reveals all 150 completed routine runs
  const withRoutine = e.store.runSummaries(
    { tab: 'history', includeRoutine: true, offset: 0, limit: 10 },
    ['poll-waiting'],
  );
  expect(withRoutine.hiddenRoutineCount).toBe(0);
  expect(withRoutine.counts.history).toBe(155);
  expect(withRoutine.total).toBe(155);
  expect(withRoutine.items[0].id).toBe('poll-cancelled');
  expect(withRoutine.items[2].id).toBe('poll-149');
  expect(withRoutine.items[2].routine).toBe(true);

  // Completed routine run in attentionIds stays visible and is not counted as hidden
  const withCompletedAttention = e.store.runSummaries(
    { tab: 'history', offset: 0, limit: 10 },
    ['poll-waiting', 'poll-149'],
  );
  expect(withCompletedAttention.hiddenRoutineCount).toBe(149);
  expect(withCompletedAttention.counts.history).toBe(6);
  expect(withCompletedAttention.items.map((r) => r.id)).toContain('poll-149');

  // Workflow-scoped Runs tab always shows routine runs without hiding
  const workflowScoped = e.store.runSummaries(
    { workflowId: pollWf.id, tab: 'history', offset: 0, limit: 10 },
    ['poll-waiting'],
  );
  expect(workflowScoped.hiddenRoutineCount).toBe(0);
  expect(workflowScoped.counts.history).toBe(152);
  expect(workflowScoped.items.map((r) => r.id).slice(0, 3)).toEqual([
    'poll-cancelled',
    'poll-failed',
    'poll-149',
  ]);

  for (const status of ['queued', 'running'] as const)
    seedRun(
      status,
      pollWf.id,
      pollWf.name,
      status,
      '2026-06-01T13:00:00.000Z',
      true,
    );
  seedRun(
    'manual',
    pollWf.id,
    pollWf.name,
    'completed',
    '2026-06-01T13:01:00.000Z',
    false,
  );
  seedRun(
    'separate',
    realWf.id,
    realWf.name,
    'completed',
    '2026-06-01T13:02:00.000Z',
  );
  // A stalled successor directs attention to its completed chain root.
  const waiting = e.store.get<Run>('runs', 'poll-waiting')!;
  e.store.put('runs', {
    ...waiting,
    chain: { rootRunId: 'poll-149', previousRunId: 'poll-149', index: 2 },
  });
  const stall = {
    id: 'stall',
    runId: waiting.id,
    executionId: 'waiting-step',
    nodeId: 'exit',
    kind: 'runStallMs',
    since: waiting.createdAt,
    detectedAt: '2026-06-01T13:03:00.000Z',
    thresholdMs: 60000,
    activeMs: 3600000,
  };
  e.store.put('stalls', stall);
  const attention = vi.spyOn(e, 'runAttention');
  const caller = appRouter.createCaller({ engine: e });
  const dashboard = await caller.report.dashboard({
    since: '2026-06-01T00:00:00Z',
  });
  expect(attention).toHaveBeenCalledTimes(1);
  expect(dashboard.counts.current.hiddenRoutineCount).toBe(149);
  expect(dashboard.report.usage.byRun.map((run) => run.runId).sort()).toEqual([
    'manual',
    'poll-149',
    'poll-cancelled',
    'poll-failed',
    'poll-waiting',
    'queued',
    'real-0',
    'real-1',
    'real-2',
    'running',
    'separate',
  ]);
  expect(
    (await caller.runs.summaries({ tab: 'history' })).hiddenRoutineCount,
  ).toBe(149);
  e.store.put('stalls', { ...stall, resolvedAt: '2026-06-01T13:04:00.000Z' });
  expect(
    (await caller.report.dashboard()).counts.current.hiddenRoutineCount,
  ).toBe(150);
  expect(e.report({}).summary.totalRuns).toBe(10);
});
