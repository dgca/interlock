import { afterEach, expect, it, vi } from 'vitest';
import { Store } from '@interlock/storage';
import { Engine } from '@interlock/runtime';
import { blankDefinition, workflowCatalogEntry } from '@interlock/core';
import { appRouter } from '../packages/server/src/router';

const store = new Store(':memory:');
const engine = new Engine(store, process.cwd());
const caller = appRouter.createCaller({ engine });
afterEach(() => {
  for (const collection of ['workflows', 'versions'])
    for (const row of store.list<{ id: string }>(collection))
      store.remove(collection, row.id);
});

it('agrees on draft state after publication, edits, and manual reverts', async () => {
  const workflow = engine.create('Draft state');
  async function state(expected: boolean | null) {
    const detail = await caller.workflows.get({ id: workflow.id });
    expect(detail.draftMatchesLatest).toBe(expected);
    const entry = workflowCatalogEntry(detail);
    expect(entry.draftMatchesLatest).toBe(expected);
    expect(await caller.workflows.catalog({ includeDraftState: true })).toEqual(
      [entry],
    );
    expect(
      (await caller.workflows.list()).find((w) => w.id === workflow.id)
        ?.draftMatchesLatest,
    ).toBe(expected);
    expect(store.get('workflows', workflow.id)).not.toHaveProperty(
      'draftMatchesLatest',
    );
  }
  await state(null);
  engine.publish(workflow.id);
  await state(true);
  engine.update(workflow.id, { name: 'Renamed' });
  await state(true);
  const original = engine.workflow(workflow.id).draft;
  const changed = structuredClone(original);
  changed.nodes[1].label = 'Changed';
  engine.update(workflow.id, {
    draft: changed,
    draftRevision: engine.workflow(workflow.id).draftRevision,
  });
  await state(false);
  const reordered = Object.fromEntries(Object.entries(original).reverse());
  engine.update(workflow.id, {
    draft: reordered as typeof original,
    draftRevision: engine.workflow(workflow.id).draftRevision,
  });
  await state(true);
  expect(engine.workflow(workflow.id).draftRevision).not.toBe(
    engine.workflow(workflow.id).latestVersion,
  );
  engine.update(workflow.id, {
    draft: changed,
    draftRevision: engine.workflow(workflow.id).draftRevision,
  });
  engine.publish(workflow.id);
  await state(true);
  expect(store.getVersion(workflow.id, 1)?.definition).toEqual(original);
  store.remove('versions', `${workflow.id}:2`);
  await state(null);
});

it('ignores layout but preserves array order in draft comparisons', async () => {
  const workflow = engine.create('Layout', '', blankDefinition());
  engine.saveLayout({
    id: workflow.id,
    expectedRevision: 0,
    positions: { entry: { x: 75, y: 125 } },
  });
  engine.publish(workflow.id);
  expect(
    await caller.workflows.catalog({ includeDraftState: true }),
  ).toMatchObject([{ draftMatchesLatest: true }]);
  const draft = engine.workflow(workflow.id).draft;
  draft.nodes.reverse();
  engine.update(workflow.id, { draft, draftRevision: workflow.draftRevision });
  expect(
    (await caller.workflows.get({ id: workflow.id })).draftMatchesLatest,
  ).toBe(false);
});

it('restores only the latest definition, keeping metadata, layout and publication intact', async () => {
  const { id, draftRevision, draft } = engine.create('Original');
  engine.publish(id);
  draft.nodes[1].label = 'Published step';
  engine.update(id, { draft, draftRevision });
  const published = engine.publish(id);
  const version = store.getVersion(id, 2);
  const edited = engine.update(id, {
    draft: blankDefinition(),
    draftRevision: published.draftRevision,
    name: 'Renamed',
    description: 'Keep this description',
  });
  const positions = { agent: { x: 88, y: 42 } };
  engine.saveLayout({ id, expectedRevision: 0, positions });

  const input = { id, draftRevision: edited.draftRevision, version: 2 };
  const operator = appRouter.createCaller({
    engine,
    principal: { tokenId: 'operator', name: 'Operator', scope: 'operate' },
  });
  await expect(
    operator.workflows.restorePublished(input),
  ).rejects.toMatchObject({
    code: 'FORBIDDEN',
  });

  const history = vi.spyOn(store, 'listVersions');
  try {
    const restored = await caller.workflows.restorePublished(input);
    expect(restored).toMatchObject({
      name: edited.name,
      description: edited.description,
      draftRevision: edited.draftRevision + 1,
      draftMatchesLatest: true,
      layoutRevision: 1,
      latestVersion: 2,
    });
    expect(restored.draft.nodes[1]).toMatchObject({
      label: 'Published step',
      position: positions.agent,
    });
    expect(store.getVersion(id, 2)).toEqual(version);
    expect(history).not.toHaveBeenCalled();
  } finally {
    history.mockRestore();
  }
});

it('refuses to restore after the draft or publication changes or the version disappears', async () => {
  const { id, draftRevision, draft } = engine.create('Shared');
  engine.publish(id);
  draft.nodes[1].label = 'New edit';
  const edited = engine.update(id, { draftRevision, draft });
  await expect(
    caller.workflows.restorePublished({ id, draftRevision, version: 1 }),
  ).rejects.toThrow(/Draft changed elsewhere/);
  expect(engine.workflow(id)).toEqual(edited);

  const input = { id, draftRevision: edited.draftRevision, version: 1 };
  const published = engine.publish(id);
  await expect(caller.workflows.restorePublished(input)).rejects.toThrow(
    /published version changed/,
  );
  expect(engine.workflow(id)).toEqual(published);

  store.remove('versions', `${id}:2`);
  await expect(
    caller.workflows.restorePublished({ ...input, version: 2 }),
  ).rejects.toThrow(/unavailable/);
  expect(engine.workflow(id)).toEqual(published);
});
