import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  blankDefinition,
  eventConfigSchema,
  nodeSchema,
  workflowCatalogEntry,
} from '@interlock/core';
import { Store } from '@interlock/storage';
import { Engine } from '@interlock/runtime';
import { appRouter } from '../packages/server/src/router';
import {
  exportWorkflows,
  importWorkflows,
} from '../packages/runtime/src/transfer';

let store: Store;
let engine: Engine;
let api: ReturnType<typeof appRouter.createCaller>['workflows'];
beforeEach(() => {
  store = new Store(':memory:');
  engine = new Engine(store, process.cwd());
  api = appRouter.createCaller({ engine }).workflows;
});
afterEach(() => {
  engine.stop();
  store.close();
});

function reference(workflowId: string, version: number | null) {
  const draft = blankDefinition();
  draft.nodes[1] = nodeSchema.parse({
    kind: 'workflow',
    id: 'agent',
    label: 'Review',
    workflowId,
    version,
  });
  return draft;
}

it('organizes active and archived workflows without changing their drafts or portable content', async () => {
  const folder = await api.createFolder({ name: '  Shared steps  ' });
  expect(folder.name).toBe('Shared steps');
  await expect(api.createFolder({ name: 'shared STEPS' })).rejects.toThrow(
    'already exists',
  );
  const { id } = await api.create({ name: 'Plan review', folderId: folder.id });
  const initial = engine.workflow(id);
  expect(initial.folderId).toBe(folder.id);
  expect(await api.catalog({ id })).toEqual([workflowCatalogEntry(initial)]);
  const bundle = exportWorkflows(store, id);
  expect(bundle.workflows[0]).not.toHaveProperty('folderId');
  await api.renameFolder({ id: folder.id, name: 'Reviews' });
  expect(await api.folders()).toEqual([{ id: folder.id, name: 'Reviews' }]);
  await api.moveToFolder({ id, folderId: null });
  expect(exportWorkflows(store, id).workflows).toEqual(bundle.workflows);
  await api.moveToFolder({ id, folderId: folder.id });
  expect(engine.workflow(id)).toEqual(initial);
  bundle.workflows[0].name = 'Updated';
  importWorkflows(store, bundle, { force: true });
  expect(engine.workflow(id)).toMatchObject({
    name: 'Updated',
    folderId: folder.id,
  });
  const second = await api.create({ name: 'Archive', folderId: folder.id });
  engine.update(second.id, { archived: true });
  await api.removeFolder({ id: folder.id });
  expect(await api.folders()).toEqual([]);
  expect(store.workflows().map((w) => w.folderId)).toEqual([
    undefined,
    undefined,
  ]);
  expect(engine.workflow(second.id).archived).toBe(true);
  await expect(
    api.create({ name: 'Orphan', folderId: folder.id }),
  ).rejects.toThrow('Folder not found');
  expect(store.workflows()).toHaveLength(2);
});

it('reads only matching workflows and their latest publications when listing a folder', async () => {
  const { id: folderId } = await api.createFolder({ name: 'Shared' });
  const selected = await api.create({ name: 'Selected', folderId });
  engine.publish(selected.id);
  const unrelated = engine.create('Unrelated');
  for (let i = 0; i < 30; i++) engine.publish(unrelated.id);
  const archived = await api.create({ name: 'Archived', folderId });
  engine.update(archived.id, { archived: true });
  const list = vi.spyOn(store, 'list');
  const version = vi.spyOn(store, 'getVersion');
  expect(await api.list({ folderId, includeArchived: false })).toEqual([
    expect.objectContaining({ id: selected.id, folderId }),
  ]);
  expect(list).not.toHaveBeenCalledWith('workflows');
  expect(version.mock.calls).toEqual([[selected.id, 1]]);
});

it('keeps a clone beside its source in the library', async () => {
  const folder = await api.createFolder({ name: 'Reviews' });
  const source = await api.create({ name: 'Review', folderId: folder.id });
  const copy = engine.clone(source.id);
  expect(copy.id).not.toBe(source.id);
  expect(engine.workflow(copy.id).folderId).toBe(folder.id);
});

it('clears folder membership on adoption and only promotes with a valid owner and destination', async () => {
  const folder = await api.createFolder({ name: 'Shared' });
  const { id } = await api.create({ name: 'Review', folderId: folder.id });
  const parent = engine.create('SDLC');
  await api.setOwner({
    id,
    expectedOwnerWorkflowId: null,
    ownerWorkflowId: parent.id,
  });
  expect(engine.workflow(id).folderId).toBeUndefined();
  await expect(api.moveToFolder({ id, folderId: folder.id })).rejects.toThrow(
    'reusable',
  );
  engine.publish(id);
  const def = reference(id, 1);
  def.executor = 'codex';
  engine.update(parent.id, { draft: def, draftRevision: parent.draftRevision });
  engine.publish(parent.id);
  const parentBefore = engine.workflow(parent.id);
  const run = engine.start(id, {}).run;
  const before = engine.workflow(id);
  const preview = await api.reusePreview({ id });
  expect(preview).toMatchObject({
    ownerWorkflowId: parent.id,
    pinnedVersions: [1],
    affectedAutomationCount: 0,
  });
  expect(preview.inheritedExecutor?.toLowerCase()).toBe('codex');
  const move = { id, expectedOwnerWorkflowId: parent.id, folderId: folder.id };
  await expect(
    api.makeReusable({ ...move, folderId: 'missing' }),
  ).rejects.toThrow('Folder not found');
  await expect(
    api.makeReusable({ ...move, expectedOwnerWorkflowId: 'changed' }),
  ).rejects.toThrow('ownership changed');
  expect(engine.workflow(id)).toEqual(before);
  await api.makeReusable(move);
  const moved = engine.workflow(id);
  expect({ ...moved, updatedAt: before.updatedAt }).toEqual({
    ...before,
    ownerWorkflowId: null,
    folderId: folder.id,
  });
  expect(engine.run(run.id).workflowId).toBe(id);
  expect(engine.workflow(parent.id)).toEqual(parentBefore);
  expect(store.getVersion(parent.id, 1)?.definition.nodes[1]).toMatchObject({
    workflowId: id,
    version: 1,
  });
});

it('saves a reusable step atomically, including references from a child, and pins the selected version', async () => {
  const owner = engine.create('SDLC');
  const parent = engine.create('Child', '', undefined, owner.id);
  const folder = await api.createFolder({ name: 'Shared' });
  const input = {
    ownerWorkflowId: parent.id,
    name: 'Shared review',
    parentDraftRevision: parent.draftRevision,
    parent: {
      name: 'Child',
      description: 'Edited',
      definition: reference('pending', null),
    },
    nodeId: 'agent',
    reusable: { folderId: folder.id },
  };
  await expect(
    api.createChild({ ...input, reusable: { folderId: 'missing' } }),
  ).rejects.toThrow('Folder not found');
  expect(store.workflows()).toHaveLength(2);
  expect(engine.workflow(parent.id)).toEqual(parent);
  const result = await api.createChild(input);
  const childId = result.child.id;
  expect(result.child).toMatchObject({
    ownerWorkflowId: null,
    folderId: folder.id,
  });
  expect(result.parent.draft.nodes[1]).toMatchObject({
    workflowId: childId,
    version: null,
  });
  expect(await api.dependencies({ id: parent.id })).toMatchObject({
    version: null,
    uses: [{ workflowId: childId, pinnedVersion: null }],
  });
  expect(() => engine.publish(parent.id)).toThrow('select a version');
  engine.publish(childId);
  const pin = {
    id: parent.id,
    childId,
    version: 1,
    nodeId: 'agent',
    draftRevision: result.parent.draftRevision,
  };
  await expect(api.useChildVersion(pin)).rejects.toThrow('does not belong');
  await api.useChildVersion({ ...pin, reusable: true });
  expect(engine.workflow(parent.id).draft.nodes[1]).toMatchObject({
    workflowId: childId,
    version: 1,
  });
});

it('reports step pins from current publications, skipping drafts and retained caller history', async () => {
  const target = engine.create('Review');
  engine.publish(target.id);
  const parent = engine.create('Parent', '', reference(target.id, 1));
  engine.publish(parent.id);
  const old = engine.create('Retired call', '', reference(target.id, 1));
  engine.publish(old.id);
  engine.update(old.id, {
    draft: blankDefinition(),
    draftRevision: old.draftRevision,
  });
  engine.publish(old.id);
  for (let i = 3; i <= 302; i++)
    store.version({
      workflowId: old.id,
      version: i,
      createdAt: old.createdAt,
      definition: reference(target.id, 1),
    });
  engine.update(parent.id, {
    draft: blankDefinition(),
    draftRevision: parent.draftRevision,
  });
  engine.create('Unpublished', '', reference(target.id, 1));
  const history = vi.spyOn(store, 'listVersions');
  const read = vi.spyOn(store, 'getVersion');
  const dependency = {
    stepId: 'agent',
    stepName: 'Review',
    pinnedVersion: 1,
    version: 1,
  };
  expect(await api.dependencies({ id: target.id })).toEqual({
    version: 1,
    uses: [],
    usedBy: [{ ...dependency, workflowId: parent.id, name: 'Parent' }],
  });
  expect(await api.dependencies({ id: parent.id })).toEqual({
    version: 1,
    uses: [{ ...dependency, workflowId: target.id, name: 'Review' }],
    usedBy: [],
  });
  expect(await api.contract({ id: old.id })).toMatchObject({
    workflowId: old.id,
    version: 2,
  });
  expect(history).not.toHaveBeenCalled();
  expect(read.mock.calls).toEqual([
    [target.id, 1],
    [parent.id, 1],
    [old.id, 2],
  ]);
});

it('checks executor inheritance on the pinned child definition and counts scoped automations', async () => {
  const owner = engine.create('SDLC');
  const child = engine.create(
    'Review',
    '',
    { ...blankDefinition(), executor: 'own' },
    owner.id,
  );
  engine.publish(child.id);
  engine.update(child.id, {
    draft: blankDefinition(),
    draftRevision: child.draftRevision,
  });
  engine.publish(child.id);
  engine.update(owner.id, {
    draft: { ...reference(child.id, 1), executor: 'codex' },
    draftRevision: owner.draftRevision,
  });
  engine.publish(owner.id);
  const handler = engine.create('Observer');
  engine.publish(handler.id);
  for (const includeChildren of [true, false]) {
    engine.triggers.mutate({
      action: 'create',
      workflowId: handler.id,
      config: eventConfigSchema.parse({
        kind: 'event',
        name: 'Handler',
        events: ['completed'],
        scope: { type: 'workflow', workflowId: owner.id, includeChildren },
      }),
    });
  }
  expect(await api.reusePreview({ id: child.id })).toEqual({
    ownerWorkflowId: owner.id,
    pinnedVersions: [1],
    affectedAutomationCount: 1,
    inheritedExecutor: null,
  });
});
