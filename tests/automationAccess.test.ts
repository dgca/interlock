import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  blankDefinition,
  definitionSchema,
  nodeSchema,
  type WorkflowDefinition,
} from '@interlock/core';
import { Engine } from '@interlock/runtime';
import { Store, scriptContentHash } from '@interlock/storage';
import { automationAccess } from '../packages/runtime/src/automationAccess';
import { workflowCall } from './fixtures/detached';

let engine: Engine;
beforeEach(() => {
  engine = new Engine(new Store(':memory:'), process.cwd());
});
afterEach(() => {
  engine.stop();
  engine.store.close();
});
function publish(definition: WorkflowDefinition, owner?: string) {
  const workflow = engine.create('Test workflow', '', definition, owner);
  engine.publish(workflow.id);
  return workflow.id;
}
function profile(
  id: 'codex' | 'pi',
  permissions?: 'read-only' | 'standard' | 'full-access',
  expectedRevision = 0,
) {
  engine.executors.saveProfile({
    id,
    name: id,
    harness: id,
    enabled: true,
    permissions,
    expectedRevision,
  });
}

it('tracks inherited defaults, harness changes and explicit connected assignments', () => {
  const definition = blankDefinition();
  definition.executor = 'codex';
  profile('codex');
  const id = publish(definition);
  const initial = automationAccess(engine, id);
  expect(initial).toMatchObject({
    required: true,
    hasFullAccess: true,
    pending: [],
  });
  expect(initial.workflows[0].agents).toMatchObject([
    { permissions: 'full-access', source: 'global', executor: 'codex' },
  ]);
  engine.executors.saveSettings({
    expectedRevision: 0,
    concurrency: 3,
    defaultPermissions: 'standard',
  });
  const standard = automationAccess(engine, id);
  expect(standard.required).toBe(false);
  expect(standard.fingerprint).not.toBe(initial.fingerprint);
  profile('codex', 'read-only', 1);
  const limited = automationAccess(engine, id);
  expect(limited.workflows[0].agents[0]).toMatchObject({
    permissions: 'read-only',
    source: 'harness',
  });
  expect(limited.fingerprint).not.toBe(standard.fingerprint);
  engine.executors.saveSettings({
    expectedRevision: 1,
    concurrency: 3,
    defaultPermissions: 'full-access',
  });
  expect(automationAccess(engine, id).fingerprint).toBe(limited.fingerprint);
  definition.agentPermissions = 'full-access';
  Object.assign(definition.nodes[1], { executor: null });
  const connected = automationAccess(engine, publish(definition));
  expect(connected.workflows[0].agents[0]).not.toHaveProperty('executor');
  expect(connected.required).toBe(false);
});

it('shows the highest-permission fallback and the effective preset cap without probing readiness', () => {
  profile('codex', 'standard');
  profile('pi', 'full-access');
  const preset = engine.modelAliases.mutate({
    action: 'create',
    name: 'Author',
    candidates: [
      { profileId: 'codex', model: 'primary' },
      { profileId: 'pi', model: 'fallback' },
    ],
  });
  const definition = blankDefinition();
  Object.assign(definition.nodes[1], {
    executorMode: 'preset',
    model: preset.id,
  });
  const id = publish(definition);
  const initial = automationAccess(engine, id);
  expect(initial.hasFullAccess).toBe(true);
  expect(initial.workflows[0].agents).toMatchObject([
    { executor: 'codex', permissions: 'standard' },
    { executor: 'pi', permissions: 'full-access' },
  ]);
  engine.modelAliases.mutate({
    action: 'update',
    id: preset.id,
    expectedRevision: 1,
    permissions: 'read-only',
  });
  const limited = automationAccess(engine, id);
  expect(limited.hasFullAccess).toBe(false);
  expect(limited.fingerprint).not.toBe(initial.fingerprint);
  expect(limited.workflows[0].agents).toMatchObject([
    { permissions: 'read-only', source: 'preset' },
    { permissions: 'read-only', source: 'preset' },
  ]);
});

it('uses pinned child versions and resolves caller harness and workspace independently', () => {
  profile('codex');
  const owner = engine.create('Owner');
  const helper = blankDefinition();
  helper.agentPermissions = 'standard';
  helper.permissionPolicy = {
    allow: [
      { kind: 'command', pattern: 'git status *' },
      { kind: 'tool', name: 'Read' },
    ],
  };
  const child = publish(helper, owner.id);
  const parent = definitionSchema.parse({
    ...workflowCall(child),
    executor: 'codex',
    workspace: { repository: '/tmp/review' },
  });
  engine.update(owner.id, {
    draft: parent,
    draftRevision: owner.draftRevision,
  });
  engine.publish(owner.id);
  const initial = automationAccess(engine, owner.id);
  expect(initial.workflows[1]).toMatchObject({
    workflowId: child,
    version: 1,
    workspaceFrom: 'Owner',
    agents: [
      {
        executor: 'codex',
        source: 'workflow',
        permissions: 'standard',
        rules: ['Run: git status *'],
      },
    ],
  });
  expect(initial.hasFullAccess).toBe(false);
  expect(initial.required).toBe(true);
  Object.assign(helper.nodes[1], { permissions: 'full-access' });
  engine.update(child, {
    draft: helper,
    draftRevision: engine.workflow(child).draftRevision,
  });
  engine.publish(child);
  expect(automationAccess(engine, owner.id).fingerprint).toBe(
    initial.fingerprint,
  );
  Object.assign(parent.nodes[1], { version: 2 });
  engine.update(owner.id, {
    draft: parent,
    draftRevision: engine.workflow(owner.id).draftRevision,
  });
  engine.publish(owner.id);
  const changed = automationAccess(engine, owner.id);
  expect(changed.fingerprint).not.toBe(initial.fingerprint);
  expect(changed.workflows[1].agents[0]).toMatchObject({
    permissions: 'full-access',
    source: 'node',
    rules: [],
  });
  expect(changed.hasFullAccess).toBe(true);
});

it('does not assign the waiting caller harness to a library workflow or a detached helper', () => {
  for (const detached of [false, true]) {
    const owner = engine.create('Owner');
    const child = publish(blankDefinition(), detached ? owner.id : undefined);
    const parent = workflowCall(child, detached ? 'detached' : 'wait');
    parent.executor = 'codex';
    engine.update(owner.id, {
      draft: parent,
      draftRevision: owner.draftRevision,
    });
    engine.publish(owner.id);
    const access = automationAccess(engine, owner.id);
    expect(access.workflows[1].agents[0]).not.toHaveProperty('executor');
    expect(access.required).toBe(false);
  }
});

it('reviews only policy and actual hooks, including hook-only imports and legacy Bash, independently of pending state', () => {
  const definition = definitionSchema.parse({
    ...blankDefinition(),
    workspace: {
      repository: '/tmp/review',
      hooks: {
        afterCreate: { command: 'echo setup' },
        beforeRemove: { language: 'javascript', command: 'return 7;' },
      },
    },
  });
  definition.nodes[1] = nodeSchema.parse({
    id: 'agent',
    label: 'Script',
    kind: 'script',
    language: 'bash',
    command: 'echo script',
  });
  const id = publish(definition);
  const before = automationAccess(engine, id);
  expect(before.required).toBe(true);
  expect(before.pending).toEqual([]);
  engine.scriptApprovals.record(id, [], [definition]);
  const access = automationAccess(engine, id);
  expect(access.fingerprint).toBe(before.fingerprint);
  expect(access.workflows[0].workspace?.hooks).toMatchObject([
    { language: 'bash', command: 'echo setup' },
    { language: 'javascript', command: 'return 7;' },
  ]);
  expect(access.pending).toMatchObject([
    { kind: 'hook', hash: scriptContentHash({ command: 'echo setup' }) },
    {
      kind: 'hook',
      hash: scriptContentHash({ command: 'return 7;', language: 'javascript' }),
    },
  ]);
  expect(automationAccess(engine, id)).toEqual(access);
  expect(engine.store.list('runs')).toHaveLength(0);
  definition.permissionPolicy = { allow: [{ kind: 'read' }] };
  const withPolicy = publish(definition);
  engine.scriptApprovals.record(withPolicy, [], [definition]);
  expect(
    automationAccess(engine, withPolicy).pending.map((item) => item.kind),
  ).toEqual(['policy', 'hook', 'hook']);
});

it('leaves a hook shared with an ordinary Script pending for separate review', () => {
  const definition = definitionSchema.parse({
    ...blankDefinition(),
    workspace: {
      repository: '/tmp/review',
      hooks: { afterCreate: { command: 'echo same' } },
    },
  });
  definition.nodes[1] = nodeSchema.parse({
    id: 'agent',
    label: 'Script',
    kind: 'script',
    language: 'bash',
    command: 'echo same',
  });
  const id = publish(definition);
  engine.scriptApprovals.record(id, [], [definition]);
  const access = automationAccess(engine, id);
  expect(access.pending).toEqual([]);
  expect(access.workflows[0].warnings[0]).toMatch(/shares its content/);
});

it('limits hook collision checks to the target draft and retained versions, including polling checks', () => {
  const old = blankDefinition();
  old.nodes[1] = nodeSchema.parse({
    id: 'agent',
    kind: 'wait',
    label: 'Poll',
    timing: {
      kind: 'poll',
      everyMs: 1000,
      check: {
        kind: 'script',
        language: 'javascript',
        command: 'return true;',
      },
      path: 'ready',
      equals: true,
    },
  });
  const id = publish(old);
  const definition = definitionSchema.parse({
    ...blankDefinition(),
    workspace: {
      repository: '/tmp/review',
      hooks: {
        afterCreate: { language: 'javascript', command: 'return true;' },
        beforeRemove: { command: 'echo unrelated' },
      },
    },
  });
  engine.update(id, {
    draft: definition,
    draftRevision: engine.workflow(id).draftRevision,
  });
  engine.publish(id);
  engine.scriptApprovals.record(id, [], [definition]);
  const unrelated = blankDefinition();
  unrelated.nodes[1] = nodeSchema.parse({
    id: 'agent',
    label: 'Unrelated marker',
    kind: 'script',
    command: 'echo unrelated',
  });
  const other = publish(unrelated);
  const retained = engine.store.getVersion(other, 1)!;
  for (let version = 2; version <= 120; version++)
    engine.store.version({ ...retained, version });
  const read = vi.spyOn(JSON, 'parse');
  try {
    const access = automationAccess(engine, id);
    expect(access.pending).toMatchObject([{ label: 'Before remove hook' }]);
    expect(access.workflows[0].warnings).toHaveLength(1);
    expect(
      read.mock.calls.some(([payload]) => payload.includes('Unrelated marker')),
    ).toBe(false);
  } finally {
    read.mockRestore();
  }
  engine.update(id, {
    draft: unrelated,
    draftRevision: engine.workflow(id).draftRevision,
  });
  expect(automationAccess(engine, id).pending).toEqual([]);
});
