import { afterEach, beforeEach, it, expect, vi } from 'vitest';
import {
  blankDefinition,
  definitionSchema,
  scheduleConfigSchema,
  eventConfigSchema,
  nodeSchema,
  type WorkflowDefinition,
} from '@interlock/core';
import { Store } from '@interlock/storage';
import { Engine } from '@interlock/runtime';
import { appRouter } from '../packages/server/src/router';

let engine: Engine;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime('2026-02-04T12:00:00.000Z');
  engine = new Engine(new Store(':memory:'), process.cwd());
});
afterEach(() => {
  engine.stop();
  engine.store.close();
  vi.useRealTimers();
});

function publish(definition: WorkflowDefinition = blankDefinition()) {
  const w = engine.create('Intake', '', definition);
  engine.publish(w.id);
  return w.id;
}
function guarded() {
  const definition = definitionSchema.parse({
    ...blankDefinition(),
    permissionPolicy: { allow: [{ kind: 'read' }] },
    workspace: {
      repository: '/tmp/fixture',
      hooks: { afterCreate: { command: 'echo setup' } },
    },
  });
  definition.nodes[1] = nodeSchema.parse({
    id: 'agent',
    kind: 'script',
    label: 'Separate script',
    language: 'bash',
    command: 'echo script',
  });
  const id = publish(definition);
  engine.scriptApprovals.record(id, [], [definition]);
  return id;
}
function schedule(workflowId: string, enabled = false) {
  return engine.triggers.mutate({
    action: 'create',
    workflowId,
    enabled,
    config: scheduleConfigSchema.parse({
      name: 'Every minute',
      timing: { type: 'interval', intervalMs: 60000 },
    }),
  }).trigger!;
}

it('binds approvals to the reviewed grants and revision, preserves ordinary Script holds and rejects agent approval', async () => {
  const person = appRouter.createCaller({ engine });
  const agent = appRouter.createCaller({ engine, author: 'agent' });
  const workflowId = guarded();
  expect(() => schedule(workflowId, true)).toThrow('Review access');
  expect(engine.store.workflowTriggers()).toHaveLength(0);
  const t = schedule(workflowId);
  const review = await person.triggers.access({
    workflowId,
    triggerId: t.id,
    expectedRevision: t.revision,
  });
  expect(review.pending.map((i) => i.kind)).toEqual(['policy', 'hook']);
  const input = {
    id: t.id,
    expectedRevision: t.revision,
    expectedFingerprint: review.fingerprint,
  };
  await expect(
    person.triggers.manage({
      action: 'enable',
      id: t.id,
      expectedRevision: t.revision,
    }),
  ).rejects.toThrow('Review access');
  await expect(agent.triggers.approveAndEnable(input)).rejects.toThrow(
    'A person',
  );
  await expect(
    person.triggers.approveAndEnable({ ...input, expectedRevision: 3 }),
  ).rejects.toThrow();
  await expect(
    person.triggers.approveAndEnable({
      ...input,
      expectedFingerprint: 'outdated',
    }),
  ).rejects.toThrow('Access changed');
  expect(engine.triggers.inspect(t.id).trigger.enabled).toBe(false);
  expect(engine.triggers.access(workflowId).pending).toHaveLength(2);
  const saved = await person.triggers.approveAndEnable(input);
  expect(saved.trigger).toMatchObject({ enabled: true, revision: 2 });
  expect(engine.triggers.access(workflowId).pending).toHaveLength(0);
  expect(
    engine.scriptApprovals.required(workflowId, {
      language: 'bash',
      command: 'echo script',
    }),
  ).toBeTruthy();
  await expect(person.triggers.approveAndEnable(input)).rejects.toThrow();
});

it('rolls back approvals if the trigger write fails', () => {
  const id = guarded();
  const t = schedule(id);
  const review = engine.triggers.access(id, t.id, t.revision);
  const store = engine.store;
  const put = store.put.bind(store);
  const fail = vi.spyOn(store, 'put').mockImplementation((collection, row) => {
    if (collection === 'workflowTriggers')
      throw new Error('trigger write failed');
    put(collection, row);
  });
  try {
    expect(() =>
      engine.triggers.approveAndEnable({
        id: t.id,
        expectedRevision: 1,
        expectedFingerprint: review.fingerprint,
      }),
    ).toThrow('trigger write failed');
  } finally {
    fail.mockRestore();
  }
  expect(engine.triggers.access(id).pending).toEqual(review.pending);
  expect(engine.triggers.inspect(t.id).trigger.enabled).toBe(false);
});

function change(id: string) {
  const w = engine.workflow(id);
  engine.update(id, {
    draft: { ...w.draft, permissionPolicy: { allow: [{ kind: 'read' }] } },
    draftRevision: w.draftRevision,
  });
  engine.publish(id);
}

it('pauses before the next scheduled start on a new grant and rejects a stale publication', () => {
  const id = publish();
  const t = schedule(id, true);
  change(id);
  vi.advanceTimersByTime(60000);
  engine.triggers.tick();
  expect(engine.triggers.inspect(t.id).trigger.autoPaused?.reason).toContain(
    'Review access',
  );
  expect(engine.store.runs()).toHaveLength(0);
  const approve = () => ({
    id: t.id,
    expectedRevision: t.revision,
    expectedFingerprint: engine.triggers.access(id, t.id, t.revision)
      .fingerprint,
  });
  const old = approve();
  change(id);
  expect(() => engine.triggers.approveAndEnable(old)).toThrow('Access changed');
  engine.triggers.approveAndEnable(approve());
  vi.advanceTimersByTime(60000);
  engine.triggers.tick();
  expect(engine.store.runs()).toHaveLength(1);
});

it.each([true, false])(
  'retains waiting deliveries only for unchanged event selection (narrow: %s)',
  (narrow) => {
    const source = blankDefinition();
    source.nodes = source.nodes.filter((n) => n.kind !== 'agent');
    source.edges = [
      { id: 'edge', source: 'entry', target: 'exit', port: 'default' },
    ];
    const sourceId = publish(source);
    const id = publish();
    const config = eventConfigSchema.parse({
      kind: 'event',
      name: 'On completion',
      events: ['completed'],
      scope: { type: 'library' },
    });
    const t = engine.triggers.mutate({
      action: 'create',
      workflowId: id,
      enabled: true,
      config,
    }).trigger!;
    change(id);
    engine.start(sourceId, {});
    engine.pump();
    const deliveries = () => engine.store.eventDeliveries(t.id).items;
    expect(deliveries()[0]?.outcome).toBe('pending_pause');
    if (narrow)
      engine.triggers.mutate({
        action: 'update',
        id: t.id,
        expectedRevision: 1,
        config: {
          ...config,
          scope: {
            type: 'workflow' as const,
            workflowId: publish(),
            includeChildren: false,
          },
        },
      });
    engine.triggers.approveAndEnable({
      id: t.id,
      expectedRevision: narrow ? 2 : 1,
      expectedFingerprint: engine.triggers.access(id, t.id, narrow ? 2 : 1)
        .fingerprint,
    });
    engine.triggers.tick();
    expect(deliveries()[0]).toMatchObject(
      narrow
        ? { outcome: 'suppressed', reason: 'event_selection_changed' }
        : { outcome: 'started' },
    );
  },
);

it('rejects a saved review after the same ID and revision are restored with different inputs', () => {
  const workflowId = guarded();
  const t = schedule(workflowId);
  const review = engine.triggers.access(workflowId, t.id, t.revision);
  engine.store.put('workflowTriggers', { ...t, input: { issue: 'different' } });
  expect(() =>
    engine.triggers.approveAndEnable({
      id: t.id,
      expectedRevision: t.revision,
      expectedFingerprint: review.fingerprint,
    }),
  ).toThrow('Access changed');
  expect(engine.triggers.inspect(t.id).trigger.enabled).toBe(false);
});
