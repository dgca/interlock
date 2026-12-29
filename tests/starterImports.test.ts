import { afterEach, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Engine } from '@interlock/runtime';
import { Store } from '@interlock/storage';
import {
  blankDefinition,
  definitionSchema,
  type BoardImportSetup,
} from '@interlock/core';
import { importStarter, listStarters } from '../packages/server/src/starters';
import sdlc from '../workflows/sdlc.json';
import evaluate from '../workflows/evaluate.json';
import { appRouter } from '../packages/server/src/router';
import { exportWorkflows } from '../packages/runtime/src/transfer';
const engines: Engine[] = [],
  dirs: string[] = [];
const setup = (path = ':memory:') => {
  const e = new Engine(new Store(path), process.cwd());
  engines.push(e);
  return e;
};
const add = (e: Engine, requestId = 'one', copy = false) =>
  importStarter(e, { starterId: 'sdlc', requestId, copy });
// SDLC copies include the Plan review and Change review they own.
const roots = (e: Engine) =>
  e.store.workflows().filter((w) => !w.ownerWorkflowId);
const listed = (e: Engine, id: string) =>
  listStarters(e).find((s) => s.id === id);
const addEvaluate = (e: Engine) =>
  importStarter(e, { starterId: 'evaluate-comparison', requestId: 'eval' });
const manualEvaluate = (e: Engine) =>
  e.create('My evaluator', '', definitionSchema.parse(evaluate.definition));
afterEach(() => {
  vi.restoreAllMocks();
  for (const e of engines.splice(0)) {
    e.stop();
    e.store.close();
  }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
it('lists bundled choices without installing, publishing or starting anything', () => {
  const e = setup();
  expect(listStarters(e).map((s) => s.id)).toEqual([
    'sdlc',
    'pr-watcher',
    'evaluate-comparison',
    'github-issue-intake',
  ]);
  expect(e.store.workflows()).toEqual([]);
  expect(e.store.list('starterCopies')).toEqual([]);
  expect(e.store.runs()).toEqual([]);
  expect(e.prompts.list()).toEqual([]);
});
it.each([
  ['sdlc', 'pr-watcher'],
  ['pr-watcher', 'sdlc'],
])('shares the starter prompt when adding %s before %s', (first, second) => {
  const e = setup();
  const unrelated = e.prompts.create({
    name: 'Software delivery guidance',
    description: '',
    content: 'An unrelated prompt with the same name.',
  });
  expect(listed(e, first)?.requirements).toContain(
    'Adding a copy creates the shared prompt “Software delivery guidance”.',
  );
  const firstCopy = importStarter(e, { starterId: first, requestId: 'first' });
  const prompt = e.prompts.list().find((item) => item.id !== unrelated.id)!;
  expect(prompt.name).toBe('Software delivery guidance');
  expect(prompt.content).toContain('Make routine, reversible decisions');
  const edited = e.prompts.update(prompt.id, prompt.revision, {
    name: 'Our delivery guidance',
    description: 'Local delivery conventions.',
    content: 'Use the pull request checklist when submitting changes.',
  });
  expect(listed(e, second)?.requirements).toContain(
    'New copies reuse your shared software delivery prompt.',
  );
  const secondCopy = importStarter(e, {
    starterId: second,
    requestId: 'second',
  });
  const extra = importStarter(e, {
    starterId: first,
    requestId: 'extra',
    copy: true,
  });
  expect(e.prompts.list()).toHaveLength(2);
  expect(e.prompts.get(unrelated.id)).toEqual(unrelated);
  expect(e.prompts.get(prompt.id)).toEqual(edited);
  expect(e.store.runs()).toEqual([]);
  for (const copy of [firstCopy, secondCopy, extra]) {
    const bundle = exportWorkflows(e.store, copy.workflow.id);
    expect(bundle.prompts).toEqual([
      expect.objectContaining({
        id: edited.id,
        revision: edited.revision,
        content: edited.content,
      }),
    ]);
    const agents = bundle.workflows.flatMap((workflow) =>
      definitionSchema
        .parse(workflow.versions[0].definition)
        .nodes.flatMap((node) =>
          node.kind === 'agent' ? [node.promptIds] : [],
        ),
    );
    expect(agents.length).toBeGreaterThan(1);
    expect(
      agents.every((ids) => ids?.length === 1 && ids[0] === edited.id),
    ).toBe(true);
  }
});
it.each(['draft', 'version'])(
  'ignores an incompatible saved %s when listing and importing starters',
  (source) => {
    const e = setup(),
      w = e.create('Legacy workflow', '', blankDefinition());
    e.publish(w.id);
    const version = e.store.getVersion(w.id, 1)!;
    const definition = {
      ...w.draft,
      nodes: w.draft.nodes.map((n, i) =>
        i === 1 ? { ...n, kind: source === 'draft' ? 'map' : 'list' } : n,
      ),
    };
    // Older definitions can remain in storage after their node kinds are removed.
    if (source === 'draft')
      e.store.put('workflows', { ...e.workflow(w.id), draft: definition });
    else e.store.put('versions', { ...version, id: `${w.id}:1`, definition });
    const before = e.workflow(w.id),
      versions = e.store.listVersions(w.id);

    expect(listStarters(e).map((s) => s.id)).toEqual([
      'sdlc',
      'pr-watcher',
      'evaluate-comparison',
      'github-issue-intake',
    ]);
    expect(listStarters(e).every((s) => !s.existing)).toBe(true);
    expect(add(e)).toMatchObject({ created: true });
    expect(e.workflow(w.id)).toEqual(before);
    expect(e.store.listVersions(w.id)).toEqual(versions);
    expect(e.store.runs()).toEqual([]);
  },
);
it('recognizes a retained starter after an incompatible draft and earlier version', () => {
  const e = setup(),
    w = manualEvaluate(e);
  e.publish(w.id);
  const first = e.store.getVersion(w.id, 1)!;
  e.publish(w.id);
  const definition = {
    ...w.draft,
    nodes: w.draft.nodes.map((n, i) => (i === 1 ? { ...n, kind: 'map' } : n)),
  };
  e.store.put('workflows', { ...e.workflow(w.id), draft: definition });
  e.store.put('versions', { ...first, id: `${w.id}:1`, definition });
  const before = e.workflow(w.id),
    versions = e.store.listVersions(w.id);

  expect(listed(e, 'evaluate-comparison')?.existing?.id).toBe(w.id);
  expect(addEvaluate(e)).toMatchObject({
    created: false,
    workflow: { id: w.id },
  });
  expect(e.store.workflows()).toHaveLength(1);
  expect(e.workflow(w.id)).toEqual(before);
  expect(e.store.listVersions(w.id)).toEqual(versions);
});
it('explicitly adds a published copy, recovers retries and offers the existing copy by default', () => {
  const e = setup(),
    a = add(e);
  expect(a).toMatchObject({ created: true, workflow: { latestVersion: 1 } });
  expect(add(e)).toEqual(a);
  expect(add(e, 'different')).toMatchObject({
    created: false,
    workflow: { id: a.workflow.id },
  });
  expect(roots(e)).toHaveLength(1);
  expect(listStarters(e)[0].existing?.id).toBe(a.workflow.id);
  expect(e.store.runs()).toEqual([]);
});
it('treats sdlc-v2 as the SDLC starter, for listing, importing and board setup', () => {
  const e = setup();
  expect(listStarters(e, { starterId: 'sdlc-v2' })).toEqual(
    listStarters(e, { starterId: 'sdlc' }),
  );
  const requestId = 'alias-board';
  const added = importStarter(e, {
    starterId: 'sdlc-v2',
    requestId,
    boardSetup: {
      requestId,
      choices: [
        {
          suggestionId: 'sdlc-board',
          action: 'create',
          expectedBoards: { 'sdlc-v2': null },
        },
      ],
    },
  });
  expect(e.boards.list()[0].workflowIds).toEqual([added.workflow.id]);
  expect(add(e)).toMatchObject({
    created: false,
    workflow: { id: added.workflow.id },
  });
  // The bundled reviewer policies need no separate approval.
  const copies = e.store
    .list<{ id: string }>('starterCopies')
    .filter(
      (copy) => e.workflow(copy.id).ownerWorkflowId === added.workflow.id,
    );
  for (const id of [added.workflow.id, ...copies.map((copy) => copy.id)]) {
    const definition = e.store.getVersion(id, 1)!.definition;
    if (id === added.workflow.id) {
      expect(definition.agentPermissions).toBeUndefined();
      expect(definition.permissionPolicy).toBeUndefined();
    } else {
      expect(definition.agentPermissions).toBe('standard');
      expect(definition.permissionPolicy?.allow.length).toBeGreaterThan(0);
    }
    expect(e.scriptApprovals.pendingPolicy(id, definition)).toBeFalsy();
  }
  expect(copies).toHaveLength(2);
});
it('reuses an earlier sdlc-v2 copy and adds a new copy beside an original SDLC copy', () => {
  // Copy records as earlier releases wrote them.
  const tracked = (id: string, starterId: string) =>
    e.store.put('starterCopies', { id, starterId });
  const e = setup(),
    original = e.create(
      'SDLC workflow',
      '',
      definitionSchema.parse(sdlc.definition),
    );
  e.publish(original.id);
  tracked(original.id, 'sdlc');
  const before = e.workflow(original.id),
    versions = e.store.listVersions(original.id);
  expect(listed(e, 'sdlc')?.existing).toBeUndefined();
  const added = add(e);
  expect(added).toMatchObject({ created: true });
  expect(e.workflow(original.id)).toEqual(before);
  expect(e.store.listVersions(original.id)).toEqual(versions);

  const later = setup(),
    v2 = later.create('SDLC workflow v2', '', blankDefinition());
  later.store.put('starterCopies', { id: v2.id, starterId: 'sdlc-v2' });
  expect(listed(later, 'sdlc')?.existing?.id).toBe(v2.id);
  expect(add(later)).toMatchObject({ created: false, workflow: { id: v2.id } });
  expect(later.store.workflows()).toHaveLength(1);
  expect(later.prompts.list()).toEqual([]);
});
it('provisions a starter credential without a value, beside a variable of the same name, once for every copy', () => {
  const e = setup();
  e.variables.mutate({
    action: 'create',
    name: 'GitHub_Token',
    kind: 'config',
    value: 'x',
  });
  const first = importStarter(e, {
    starterId: 'github-issue-intake',
    requestId: 'a',
  });
  const second = importStarter(e, {
    starterId: 'github-issue-intake',
    requestId: 'b',
    copy: true,
  });
  expect(first.workflow.latestVersion).toBe(1);
  expect(second.workflow.id).not.toBe(first.workflow.id);
  const token = e.variables.get('interlock-github-token');
  expect(token).toMatchObject({ name: 'github_token_2', kind: 'secret' });
  expect(e.variables.status(token)).toBe('unset');
  expect(e.store.list('variables')).toHaveLength(2);
  const input = {
    owner: 'o',
    repo: 'r',
    label: 'ready',
    pickedUpLabel: 'started',
    targetWorkflowId: 'w',
  };
  expect(() => e.start(first.workflow.id, input)).toThrow(/no value/);
  expect(e.store.runs()).toEqual([]);
});
it('gives each SDLC copy its own published Plan review and Change review, tracked as sdlc-v2', () => {
  const e = setup();
  const helpers = (rootId: string) => {
    const root = e.store.getVersion(rootId, 1)!.definition;
    return root.nodes.flatMap((n) =>
      n.kind === 'workflow' ? [[n.workflowId, n.version]] : [],
    );
  };
  const first = add(e, 'a');
  const second = add(e, 'b', true);
  for (const { workflow } of [first, second]) {
    const { nodes } = e.store.getVersion(workflow.id, 1)!.definition;
    for (const id of ['planAsk', 'changeReview'])
      expect(nodes.find((node) => node.id === id)).toMatchObject({
        inputBindings: {
          checkCommands: {
            source: 'node',
            nodeId: 'planGate',
            path: 'checkCommands',
          },
        },
      });
    const calls = helpers(workflow.id);
    expect(calls).toHaveLength(2);
    for (const [id, version] of calls) {
      expect(version).toBe(1);
      expect(e.workflow(id as string)).toMatchObject({
        ownerWorkflowId: workflow.id,
        latestVersion: 1,
      });
    }
  }
  expect(helpers(first.workflow.id)).not.toEqual(helpers(second.workflow.id));
  expect(e.store.workflows()).toHaveLength(6);
  expect(
    e.store
      .list<{ starterId: string }>('starterCopies')
      .map((c) => c.starterId)
      .sort(),
  ).toEqual([
    'sdlc-v2',
    'sdlc-v2',
    'sdlc-v2/interlock-sdlc-v2-change-review',
    'sdlc-v2/interlock-sdlc-v2-change-review',
    'sdlc-v2/interlock-sdlc-v2-plan-review',
    'sdlc-v2/interlock-sdlc-v2-plan-review',
  ]);
});
it('recognizes renamed legacy drafts and retained originals without changing them', () => {
  const e = setup(),
    w = manualEvaluate(e);
  e.publish(w.id);
  const draft = structuredClone(w.draft),
    n = draft.nodes.find((n) => n.kind === 'agent')!;
  if (n.kind === 'agent') n.prompt = 'Customized';
  e.update(w.id, { draft, draftRevision: w.draftRevision });
  e.publish(w.id);
  const before = e.workflow(w.id);
  expect(listed(e, 'evaluate-comparison')?.existing?.id).toBe(w.id);
  expect(addEvaluate(e)).toMatchObject({ created: false });
  expect(e.workflow(w.id)).toEqual(before);
});
it('sets up a board only for a new SDLC copy', () => {
  const e = setup(),
    old = add(e, 'existing').workflow;
  const retained = e.store.getVersion(old.id, 1);
  const preview = listStarters(e, { boardSetup: true })[0];
  expect(preview.existing?.id).toBe(old.id);
  expect(preview.boardSetup?.suggestions[0]).toMatchObject({
    id: 'sdlc-board',
    workflows: [{ workflowId: 'sdlc', currentBoardId: null }],
    columns: [
      { name: 'Planning' },
      { name: 'Implementation' },
      { name: 'Review' },
      { name: 'Delivery' },
    ],
  });
  const requestId = 'create-starter-board';
  const boardSetup: BoardImportSetup = {
    requestId,
    choices: [
      {
        suggestionId: 'sdlc-board',
        action: 'create',
        expectedBoards: { sdlc: null },
      },
    ],
  };
  const request = { starterId: 'sdlc', requestId, boardSetup };
  expect(() => importStarter(e, request)).toThrow(/another copy/);
  expect(e.boards.list()).toHaveLength(0);
  expect(add(e).workflow.id).toBe(old.id);
  expect(roots(e)).toHaveLength(1);

  const copied = importStarter(e, { ...request, copy: true });
  expect(copied.workflow.id).not.toBe(old.id);
  expect(importStarter(e, { ...request, copy: true })).toEqual(copied);
  const [board] = e.boards.list();
  expect(e.boards.list()).toHaveLength(1);
  expect(board.workflowIds).toEqual([copied.workflow.id]);
  expect(e.store.getVersion(old.id, 1)).toEqual(retained);
  expect(e.workflow(old.id).boardId).toBeUndefined();
});

it('rolls back starter publication when its destination board revision is stale', () => {
  const e = setup();
  const board = e.boards.save({
    name: 'Destination',
    columns: [{ name: 'Plan work' }],
    workflowIds: [],
  });
  const requestId = 'reuse-starter-board';
  const request = {
    starterId: 'sdlc',
    requestId,
    boardSetup: {
      requestId,
      choices: [
        {
          suggestionId: 'sdlc-board',
          action: 'existing' as const,
          boardId: board.id,
          expectedRevision: board.revision + 1,
          expectedBoards: { sdlc: null },
          stageColumns: { sdlc: { planning: board.columns[0].id } },
        },
      ],
    },
  };
  expect(() => importStarter(e, request)).toThrow(/Board settings changed/);
  expect(e.store.workflows()).toHaveLength(0);
  expect(e.store.list('starterImports')).toHaveLength(0);
  expect(e.prompts.list()).toEqual([]);
  request.boardSetup.choices[0].expectedRevision = board.revision;
  const added = importStarter(e, request);
  expect(e.boards.list()).toHaveLength(1);
  expect(e.workflow(added.workflow.id).boardStageColumns).toMatchObject({
    planning: board.columns[0].id,
    delivery: null,
  });
});

it('keeps recognition after user edits and archives an explicitly imported copy', () => {
  const e = setup(),
    a = add(e),
    w = e.workflow(a.workflow.id);
  e.update(w.id, {
    name: 'My procedure',
    draft: blankDefinition(),
    draftRevision: w.draftRevision,
    archived: true,
  });
  expect(listStarters(e)[0].existing).toMatchObject({
    id: w.id,
    name: 'My procedure',
    archived: true,
  });
  expect(add(e, 'repeat').workflow.id).toBe(w.id);
});
it('creates another copy only when requested and deduplicates its lost-response retry', () => {
  const e = setup(),
    a = add(e),
    b = add(e, 'copy-request', true);
  expect(b.workflow.id).not.toBe(a.workflow.id);
  expect(add(e, 'copy-request', true)).toEqual(b);
  expect(roots(e)).toHaveLength(2);
  expect(() => add(e, 'copy-request', false)).toThrow(/different arguments/);
});
it('does not mistake a display-name collision for identity or overwrite it', () => {
  const e = setup(),
    w = e.create(sdlc.name, 'Mine', blankDefinition());
  e.publish(w.id);
  const before = e.workflow(w.id);
  expect(listStarters(e)[0].existing).toBeUndefined();
  expect(add(e).created).toBe(true);
  expect(e.workflow(w.id)).toEqual(before);
});
it('allows intentional re-add after deletion while refusing an old delivered request', () => {
  const e = setup(),
    a = addEvaluate(e);
  e.deleteWorkflow(a.workflow.id);
  expect(listed(e, 'evaluate-comparison')?.existing).toBeUndefined();
  expect(() => addEvaluate(e)).toThrow(/deleted/);
  expect(e.store.workflows()).toEqual([]);
  expect(
    importStarter(e, { starterId: 'evaluate-comparison', requestId: 'new' })
      .created,
  ).toBe(true);
});
it('rolls back workflow, publication, copy tracking and request receipts on publication failure', () => {
  const e = setup(),
    fail = vi.spyOn(e, 'publish').mockImplementationOnce(() => {
      throw Error('injected');
    });
  expect(() => add(e)).toThrow('injected');
  expect(e.store.workflows()).toEqual([]);
  expect(e.store.list('versions')).toEqual([]);
  expect(e.store.list('starterCopies')).toEqual([]);
  expect(e.store.list('starterImports')).toEqual([]);
  fail.mockRestore();
  expect(add(e).created).toBe(true);
});
it('persists retry receipts across restart and excludes local tracking from portable exports', () => {
  const dir = mkdtempSync(join(tmpdir(), 'interlock-starter-choice-'));
  dirs.push(dir);
  const path = join(dir, 'state.db'),
    e = setup(path),
    a = add(e);
  expect(JSON.stringify(exportWorkflows(e.store, a.workflow.id))).not.toContain(
    'starterImports',
  );
  e.stop();
  e.store.close();
  engines.splice(engines.indexOf(e), 1);
  const next = setup(path);
  expect(add(next)).toEqual(a);
  expect(roots(next)).toHaveLength(1);
});
it('previews legacy and bundle metadata through the shared API without writes, preserving publish/import rules', async () => {
  const e = setup(),
    api = appRouter.createCaller({ engine: e });
  const before = e.store.workflows();
  const p = await api.workflows.previewImport({ document: sdlc as any });
  expect(p).toMatchObject({
    name: sdlc.name,
    published: false,
    workflows: [],
    prompts: [],
  });
  expect(e.store.workflows()).toEqual(before);
  const added = await api.workflows.importStarter({
    starterId: 'sdlc',
    requestId: 'api',
  });
  const bundle = exportWorkflows(e.store, added.workflow.id);
  expect(
    await api.workflows.previewImport({ document: bundle as any }),
  ).toMatchObject({ published: true, name: sdlc.name });
  expect(() =>
    importStarter(e, { starterId: 'missing', requestId: 'bad' }),
  ).toThrow(/not found/);
});
