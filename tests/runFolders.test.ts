import { afterEach, expect, it, vi, beforeAll, afterAll } from 'vitest';
import {
  mkdtempSync,
  rmSync,
  existsSync,
  readFileSync,
  writeFileSync,
  renameSync,
  symlinkSync,
  mkdirSync,
  realpathSync,
} from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Engine } from '@interlock/runtime';
import { Store } from '@interlock/storage';
import { blankDefinition, nodeSchema } from '@interlock/core';
import { batchDefinition } from './fixtures/batch';
import { workflowCall } from './fixtures/detached';
import { guardFolder } from '../packages/runtime/src/runFolders';
import {
  mapFolder,
  sharedRoot,
} from '../packages/runtime/src/runner/sharedRunFolders';
import { assignmentPrompt } from '../packages/runtime/src/executors/contracts';
const dir = realpathSync(
  mkdtempSync(join(tmpdir(), 'interlock-folder-tests-')),
);
const binary = join(dir, 'interlock-run-fs');
beforeAll(() =>
  execFileSync('cc', ['-O2', 'packages/runtime/native/run-fs.c', '-o', binary]),
);
afterAll(() => rmSync(dir, { recursive: true, force: true }));
let engine: Engine;
let now = Date.now();
function setup(root = mkdtempSync(join(dir, 'library-'))) {
  engine = new Engine(new Store(join(root, 'store.db')), root, {
    clock: { now: () => now },
  });
  vi.spyOn(engine.folders, 'executable').mockReturnValue(binary);
  return root;
}
function close() {
  engine.stop();
  engine.store.close();
}
afterEach(() => {
  close();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
function publish(def = blankDefinition()) {
  const w = engine.create('Example', '', def);
  engine.publish(w.id);
  return w.id;
}
const policy = { expectedRevision: 0, days: 1, acknowledgeDeletion: true };
function start() {
  const { run, runFolder } = engine.start(publish(), null);
  if (runFolder?.state !== 'available')
    throw Error(run.error ?? 'Missing folder');
  return { run, path: runFolder.path };
}
const worker = {
  workerId: 'review',
  tools: [],
  skills: [],
  freshContext: true,
};
it('recovers an empty private root and reports a conflicting root as a run failure', () => {
  const root = setup();
  const folders = join(root, 'runs');
  const conflict = join(folders, 'keep');
  mkdirSync(folders, { mode: 0o700 });
  writeFileSync(conflict, 'existing');
  const source = publish();
  const trigger = engine.triggers.mutate({
    action: 'create',
    workflowId: publish(),
    config: {
      kind: 'event',
      name: 'Notify on allocation failure',
      events: ['failed'],
      scope: { type: 'workflow', workflowId: source },
    },
  }).trigger!;
  engine.triggers.mutate({
    action: 'enable',
    id: trigger.id,
    expectedRevision: trigger.revision,
  });
  const failed = engine.start(source, null);
  expect(failed.run.status).toBe('failed');
  expect(failed.events).toContainEqual(
    expect.objectContaining({ type: 'run.failed' }),
  );
  expect(engine.store.eventDeliveries(trigger.id).items).toContainEqual(
    expect.objectContaining({ sourceRunId: failed.run.id }),
  );
  expect(readFileSync(conflict, 'utf8')).toBe('existing');
  rmSync(conflict);
  close();
  setup(root);
  engine.retry(failed.run.id);
  expect(engine.inspect(failed.run.id).runFolder?.state).toBe('available');
});

it('reconciles a cancelled foreground Script across shutdown before removing its folder', () => {
  const root = setup();
  const definition = blankDefinition();
  definition.nodes[1] = nodeSchema.parse({
    id: 'agent',
    kind: 'script',
    label: 'Foreground fixture',
    language: 'javascript',
    command:
      'await new Promise(resolve => setTimeout(resolve, 100)); return null;',
  });
  const { run } = engine.start(publish(definition), null);
  const executionId = run.executions.at(-1)!.id;
  engine.cancel(run.id);
  close();
  now += 2 * 86400000;
  setup(root);
  engine.folders.configure(policy);
  const request = { runId: run.id, executionId };
  expect(
    engine.manageWorkResources({ ...request, action: 'inspect' }),
  ).toMatchObject({
    uncertainOperations: [expect.objectContaining({ attempt: 1 })],
  });
  expect(engine.inspect(run.id).runFolder?.state).toBe('available');
  expect(
    engine.history.preview({ rootRunIds: [run.id] }).items[0].canDelete,
  ).toBe(false);
  expect(
    engine.manageWorkResources({
      ...request,
      action: 'release',
      expectedAttempt: 1,
      actor: 'test',
      confirmStopped: true,
    }),
  ).toMatchObject({ uncertainOperationsReleased: 1 });
  now += 60001;
  engine.pump();
  expect(engine.inspect(run.id).runFolder?.state).toBe('removed');
});

it('keeps folder settlement linear when deleting a rollover chain', () => {
  setup();
  const count = 12;
  const definition = blankDefinition();
  definition.nodes[2] = nodeSchema.parse({
    ...definition.nodes[2],
    continueAsNew: { maxRuns: count },
  });
  const { run } = engine.start(publish(definition), null);
  let member = run.id;
  for (let i = 0; i < count; i++) {
    const work = engine.claim(engine.available(member)[0].id, worker);
    engine.submit(work.id, work.token!, null);
    member = engine.run(member).chain?.nextRunId ?? member;
  }
  const selected = engine.history.preview({ rootRunIds: [run.id] }).items[0];
  const reads = vi.spyOn(engine.store, 'sourceRunTree');
  expect(
    engine.history.delete({
      roots: [{ runId: run.id, confirmation: selected.confirmation! }],
      acknowledgeHistoryLoss: true,
    }).deletedRuns,
  ).toBe(count);
  expect(reads).not.toHaveBeenCalled();
});

it('retries after an unregistered run directory has been moved aside', () => {
  const root = setup();
  start();
  const workflow = publish();
  const run = engine.store.transaction(() => engine.start(workflow, null).run);
  const path = join(root, 'runs', run.id);
  mkdirSync(path, { mode: 0o700 });
  close();
  setup(root);
  engine.pump();
  expect(engine.run(run.id).status).toBe('failed');
  engine.retry(run.id);
  expect(engine.inspect(run.id).runFolder?.state).toBe('unavailable');
  renameSync(path, path + '-unregistered');
  engine.retry(run.id);
  expect(engine.inspect(run.id).runFolder).toMatchObject({
    state: 'available',
    path,
  });
  expect(existsSync(path + '-unregistered')).toBe(true);
});
it('binds child and batch folders to the owning assignment without new grants', () => {
  const root = setup();
  const batch = publish(batchDefinition());
  const parent = engine.start(publish(workflowCall(batch)), ['one', 'two']);
  const paths = new Set(
    [parent.run, ...parent.descendants].map((r) => join(root, 'runs', r.id)),
  );
  expect(paths.size).toBe(4);
  for (const path of paths) expect(existsSync(path)).toBe(true);
  const work = engine.available(parent.run.id)[0];
  const claim = engine.claim(work.id, worker);
  expect(claim.runFolder).toEqual(work.runFolder);
  expect(assignmentPrompt(claim)).toContain(join(root, 'runs', claim.runId));
  const config = {
    root,
    url: 'http://localhost',
    token: 'fixture',
    clientId: 'one',
    profileId: 'two',
    sharedRunFolders: { enabled: true as const, root: join(root, 'runs') },
  };
  expect(sharedRoot(config)).toBeDefined();
  const lease = {
    runId: claim.runId,
    workId: claim.id,
    attempt: claim.attempt - 1,
    runFolder: claim.runFolder,
  };
  mapFolder(config, claim, lease);
  expect(claim.runFolder).toMatchObject({ scope: 'engine-host' });
  mapFolder(config, claim, { ...lease, runFolders: 1, attempt: claim.attempt });
  expect(claim.runFolder).toMatchObject({ scope: 'engine-host' });
  mapFolder(config, claim, { ...lease, runFolders: 1 });
  expect(claim.runFolder).toMatchObject({ scope: 'runner-local' });
  renameSync(join(root, 'runs'), join(root, 'unmounted'));
  expect(sharedRoot(config)).toBeUndefined();
  expect(engine.inspect(parent.run.id).runFolder).toEqual({
    state: 'unavailable',
  });
  expect(existsSync(join(root, 'runs'))).toBe(false);
});
it.each(['bash', 'javascript'])(
  'reserves the folder for minimal %s scripts',
  async (language) => {
    const root = setup();
    vi.stubEnv('INTERLOCK_RUN_DIR', 'wrong');
    const def = blankDefinition();
    def.nodes[1] = nodeSchema.parse({
      id: 'agent',
      kind: 'script',
      label: 'Script',
      language,
      environmentMode: 'minimal',
      command:
        language === 'bash'
          ? 'printf \'"%s"\' "$INTERLOCK_RUN_DIR"'
          : 'return process.env.INTERLOCK_RUN_DIR',
    });
    const { run } = engine.start(publish(def), null);
    await vi.waitFor(() =>
      expect(engine.inspect(run.id).run.output).toBe(
        join(root, 'runs', run.id),
      ),
    );
  },
);
it.each([true, false])(
  'keeps cleanup independent across restart, history first %s',
  (first) => {
    const root = setup();
    const { run, path } = start();
    writeFileSync(join(path, 'notes'), 'keep');
    const sibling = start();
    engine.cancel(run.id);
    if (first) {
      const item = engine.history.preview({ rootRunIds: [run.id] }).items[0];
      engine.history.delete({
        roots: [{ runId: run.id, confirmation: item.confirmation! }],
        acknowledgeHistoryLoss: true,
      });
    }
    now += 86400000;
    engine.pump();
    expect(readFileSync(join(path, 'notes'), 'utf8')).toBe('keep');
    expect(engine.folders.settings()).toMatchObject({
      available: true,
      days: null,
    });
    expect(() =>
      engine.folders.configure({ ...policy, acknowledgeDeletion: false }),
    ).toThrow();
    engine.folders.configure(policy);
    expect(() => engine.folders.configure(policy)).toThrow();
    close();
    setup(root);
    engine.pump();
    expect(existsSync(path)).toBe(false);
    expect(existsSync(sibling.path)).toBe(true);
    if (!first)
      expect(engine.inspect(run.id).runFolder).toEqual({ state: 'removed' });
  },
);
it.each(['manual', 'automatic', 'workflow'])(
  'preserves only folder reconciliation data after %s history deletion and cleans up after restart',
  (mode) => {
    const root = setup();
    const { run, runFolder } = engine.start(publish(), {
      input: 'private input',
    });
    if (runFolder?.state !== 'available') throw Error('Expected a folder');
    const claim = engine.claim(engine.available(run.id)[0].id, worker);
    engine.submit(claim.id, claim.token!, { result: 'private result' });
    const completed = engine.run(run.id);
    expect(completed.output).toEqual({ result: 'private result' });
    const note = join(runFolder.path, 'notes');
    writeFileSync(note, 'private file');
    const finished = now;
    now += 3600000;
    if (mode === 'manual') {
      const item = engine.history.preview({ rootRunIds: [run.id] }).items[0];
      engine.history.delete({
        roots: [{ runId: run.id, confirmation: item.confirmation! }],
        acknowledgeHistoryLoss: true,
      });
    } else if (mode === 'automatic') {
      engine.retention.configure({
        expectedRevision: 0,
        policy: { maxCompletedRuns: 0 },
      });
      // History uses wall time and protects runs updated in the last minute.
      const clock = vi
        .spyOn(Date, 'now')
        .mockReturnValue(Date.parse(completed.updatedAt) + 3600000);
      engine.pump();
      clock.mockRestore();
      expect(engine.retention.status().lastSweep).toMatchObject({
        deletedRuns: 1,
      });
    } else engine.deleteWorkflow(run.workflowId);

    expect(engine.store.get('runs', run.id)).toBeUndefined();
    expect(engine.store.get('work', claim.id)).toBeUndefined();
    expect(engine.store.forRuns('events', new Set([run.id]))).toEqual([]);
    expect(readFileSync(note, 'utf8')).toBe('private file');
    expect(engine.store.get('runFolders', run.id)).toEqual({
      id: run.id,
      generation: runFolder.generation,
      state: 'ready',
      finished,
      settled: true,
      identity: expect.any(String) as string,
      anchor: {
        id: expect.any(String) as string,
        db: expect.any(String) as string,
        parent: expect.any(String) as string,
        root: expect.any(String) as string,
        library: runFolder.library,
        path: join(root, 'runs'),
      },
    });
    close();
    setup(root);
    now = finished + 86400000 - 1;
    engine.folders.configure(policy);
    engine.pump();
    expect(readFileSync(note, 'utf8')).toBe('private file');
    now += 60001;
    engine.pump();
    expect(existsSync(runFolder.path)).toBe(false);
    expect(engine.store.get('runs', run.id)).toBeUndefined();
    expect(engine.store.get('runFolders', run.id)).toBeUndefined();
    expect(engine.folders.settings().pending).toBeNull();
  },
);
it('never treats missing history alone as permission to remove a folder', () => {
  const root = setup();
  const { run, path } = start();
  engine.cancel(run.id);
  writeFileSync(join(path, 'notes'), 'keep');
  // Simulate a missing history row without the transactional safety record.
  engine.store.remove('runs', run.id);
  engine.folders.configure(policy);
  close();
  now += 86400000;
  setup(root);
  engine.pump();
  expect(readFileSync(join(path, 'notes'), 'utf8')).toBe('keep');
  expect(engine.store.get('runFolders', run.id)).toMatchObject({
    state: 'ready',
  });
});
it('protects uncertain jobs and rejects a replacement on later cleanup', () => {
  setup();
  const { run, path } = start();
  guardFolder(engine.store, run.id, 'pending', true);
  engine.cancel(run.id);
  engine.folders.configure(policy);
  now += 86400000;
  engine.pump();
  expect(existsSync(path)).toBe(true);
  guardFolder(engine.store, run.id, 'pending', false);
  renameSync(path, path + '-original');
  mkdirSync(path);
  writeFileSync(join(path, 'sentinel'), 'safe');
  now += 60001;
  engine.pump();
  expect(engine.inspect(run.id).runFolder).toEqual({ state: 'unavailable' });
  expect(readFileSync(join(path, 'sentinel'), 'utf8')).toBe('safe');
});
it('resumes bounded deletion after interruption without crossing links or deleting under Keep', () => {
  const root = setup();
  const { run, path } = start();
  const sibling = start();
  for (let i = 0; i < 160; i++) writeFileSync(join(path, 'item' + i), '');
  symlinkSync(sibling.path, join(path, 'redirect'));
  engine.cancel(run.id);
  engine.folders.configure(policy);
  now += 86400000;
  engine.pump();
  expect(engine.inspect(run.id).runFolder).toEqual({ state: 'unavailable' });
  expect(engine.restartBlockers().busy).toBe(true);
  close();
  setup(root);
  engine.folders.configure({ days: null, expectedRevision: 1 });
  expect(engine.restartBlockers().busy).toBe(false);
  engine.pump();
  expect(engine.inspect(run.id).runFolder).toEqual({ state: 'unavailable' });
  engine.folders.configure({ ...policy, expectedRevision: 2 });
  engine.pump();
  expect(engine.inspect(run.id).runFolder).toEqual({ state: 'removed' });
  expect(existsSync(sibling.path)).toBe(true);
  expect(engine.restartBlockers().busy).toBe(false);
});
it('suspends an enabled policy when the helper disappears', () => {
  setup();
  const { run, path } = start();
  engine.cancel(run.id);
  engine.folders.configure(policy);
  vi.mocked(engine.folders.executable).mockReturnValue(join(dir, 'missing'));
  now += 86400000;
  engine.pump();
  expect(engine.folders.settings()).toMatchObject({
    revision: 1,
    suspended: true,
  });
  expect(() =>
    engine.folders.configure({ ...policy, expectedRevision: 1 }),
  ).toThrow();
  expect(existsSync(path)).toBe(true);
  engine.folders.configure({ days: null, expectedRevision: 1 });
});

it('never infers cleanup from an absent target or moves a replacement on restart', () => {
  const root = setup();
  const { run, path } = start();
  engine.cancel(run.id);
  engine.folders.configure(policy);
  const original = path + '-saved';
  renameSync(path, original);
  now += 86400000;
  engine.pump();
  expect(engine.inspect(run.id).runFolder).toEqual({ state: 'unavailable' });
  close();
  setup(root);
  mkdirSync(path);
  writeFileSync(join(path, 'note'), 'other owner');
  now += 60001;
  engine.pump();
  expect(readFileSync(join(path, 'note'), 'utf8')).toBe('other owner');
  expect(engine.inspect(run.id).runFolder).toEqual({ state: 'unavailable' });
  expect(existsSync(original)).toBe(true);
});

it('reuses a retained folder on retry and starts a fresh generation after confirmed cleanup', async () => {
  setup();
  const def = blankDefinition();
  def.nodes[1] = nodeSchema.parse({
    kind: 'script',
    id: 'agent',
    label: 'Check',
    language: 'javascript',
    command: "throw Error('example failure')",
  });
  const { run } = engine.start(publish(def), null);
  const wait = () =>
    vi.waitFor(() => expect(engine.run(run.id).status).toBe('failed'));
  await wait();
  const initial = engine.inspect(run.id).runFolder;
  if (initial?.state !== 'available') throw Error('Expected a folder');
  writeFileSync(join(initial.path, 'note'), 'original');
  engine.retry(run.id);
  await wait();
  expect(engine.inspect(run.id).runFolder).toEqual(initial);
  expect(readFileSync(join(initial.path, 'note'), 'utf8')).toBe('original');
  engine.folders.configure(policy);
  now += 86400000;
  engine.pump();
  expect(engine.inspect(run.id).runFolder).toEqual({ state: 'removed' });
  engine.retry(run.id);
  await wait();
  const after = engine.inspect(run.id).runFolder;
  expect(after).toMatchObject({ state: 'available', path: initial.path });
  expect(after).not.toEqual(initial);
  expect(existsSync(join(initial.path, 'note'))).toBe(false);
});

it('keeps revoked claims protected across restart even after the age threshold', () => {
  const root = setup();
  const { run, path } = start();
  const work = engine.available(run.id)[0];
  engine.claim(work.id, worker);
  engine.cancel(run.id);
  engine.folders.configure(policy);
  close();
  now += 86400000;
  setup(root);
  engine.pump();
  expect(existsSync(path)).toBe(true);
});

it('uses the selected database alias and refuses a retarget while open', () => {
  const root = mkdtempSync(join(dir, 'alias-'));
  const alias = join(root, 'store.db');
  const target = join(dir, 'target.db');
  symlinkSync(target, alias);
  setup(root);
  const { run, path } = start();
  expect(path).toBe(join(root, 'runs', run.id));
  engine.cancel(run.id);
  engine.folders.configure(policy);
  now += 86400000;
  renameSync(alias, alias + '.saved');
  symlinkSync(binary, alias);
  expect(engine.inspect(run.id).runFolder).toEqual({ state: 'unavailable' });
  engine.pump();
  expect(existsSync(path)).toBe(true);
  renameSync(alias + '.saved', alias);
  close();
  setup(root);
  expect(engine.inspect(run.id).runFolder).toMatchObject({ path });
  now += 60001;
  engine.pump();
  expect(engine.inspect(run.id).runFolder).toEqual({ state: 'removed' });
});

it.each(['staged', 'missing', 'replacement'])(
  'releases only the paused generation and leaves %s files untouched',
  async (state) => {
    const root = setup();
    const def = blankDefinition();
    def.nodes[1] = nodeSchema.parse({
      id: 'agent',
      kind: 'script',
      label: 'Failure',
      language: 'javascript',
      command: "throw Error('test')",
    });
    const { run } = engine.start(publish(def), null);
    const failed = () =>
      vi.waitFor(() => expect(engine.run(run.id).status).toBe('failed'));
    await failed();
    const initial = engine.inspect(run.id).runFolder;
    if (initial?.state !== 'available') throw Error('Folder missing');
    const { path, generation } = initial;
    for (let i = 0; i < 160; i++) writeFileSync(join(path, 'file' + i), '');
    engine.folders.configure(policy);
    now += 86400000;
    engine.pump();
    const preserve = { runId: run.id, generation };
    // A crash can leave the last active chunk marked busy. That short
    // restart guard must expire independently of the durable retry guard.
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 6000);
    expect(engine.restartBlockers().busy).toBe(false);
    clock.mockRestore();
    expect(engine.folders.settings().pending).toEqual(preserve);
    expect(() => engine.retry(run.id)).toThrow(/cleanup is incomplete/);
    expect(() =>
      engine.folders.configure({ expectedRevision: 1, days: null, preserve }),
    ).toThrow(/Keep folders/);
    const stage = join(root, 'runs', '.removing-' + generation);
    if (state === 'missing') renameSync(stage, stage + '-offline');
    if (state === 'replacement') {
      renameSync(stage, stage + '-original');
      mkdirSync(stage);
    }
    const sentinel = join(
      state === 'missing' ? stage + '-offline' : stage,
      'sentinel',
    );
    writeFileSync(sentinel, 'intact');
    close();
    setup(root);
    if (state === 'staged')
      vi.mocked(engine.folders.executable).mockReturnValue(
        join(dir, 'lost-helper'),
      );
    now += 60001;
    engine.pump();
    expect(engine.restartBlockers().busy).toBe(false);
    expect(engine.folders.settings().pending).toEqual(preserve);
    engine.folders.configure({ days: null, expectedRevision: 1 });
    expect(() =>
      engine.folders.configure({
        days: null,
        expectedRevision: 2,
        preserve: { ...preserve, generation: run.id },
      }),
    ).toThrow();
    const released = engine.folders.configure({
      days: null,
      expectedRevision: 2,
      preserve,
    });
    expect(released.pending).toBeNull();
    expect(engine.inspect(run.id).runFolder).toEqual({ state: 'unavailable' });
    engine.retry(run.id);
    await failed();
    const after = engine.inspect(run.id).runFolder;
    expect(after).toMatchObject({ state: 'available', path });
    expect(after).not.toEqual(initial);
    expect(readFileSync(sentinel, 'utf8')).toBe('intact');
  },
);
