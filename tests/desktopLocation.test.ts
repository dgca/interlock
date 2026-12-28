import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  copyFileSync,
  lstatSync,
  renameSync,
  chmodSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  existsSync,
  realpathSync,
  rmSync,
  readdirSync,
  symlinkSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient } from '@interlock/client';
import { startServer } from '../packages/server/src/start';
import { blankDefinition } from '@interlock/core';
import { interlockConfigDir } from '@interlock/core/dataPaths';
import { DesktopEngineLifecycle } from '../packages/desktop/src/lifecycle';
import { LocationChange } from '../packages/desktop/src/locationChange';
import {
  readDesktopSettings,
  desktopSettingsPath,
} from '../packages/desktop/src/settings';
import {
  selectFolder,
  savedPaths,
  validateSaved,
} from '../packages/desktop/src/libraryFolders';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { launch } from '../packages/desktop/src/launch';
import { Store, snapshotDatabase } from '@interlock/storage';
import {
  beginTransfer,
  prepare,
  readTransfer,
} from '../packages/desktop/src/libraryTransfer';

// Simulate a remount while keeping the real inodes, birth times and contents.
const mount = vi.hoisted(() => ({ offset: 0n }));
vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>();
  function remounted<T extends { dev: bigint | number } | undefined>(stat: T) {
    if (stat && typeof stat.dev === 'bigint') stat.dev += mount.offset;
    return stat;
  }
  return {
    ...fs,
    lstatSync: (path: string, options?: import('node:fs').StatOptions) =>
      remounted(fs.lstatSync(path, options)),
    fstatSync: (fd: number, options?: import('node:fs').StatOptions) =>
      remounted(fs.fstatSync(fd, options)),
  };
});

const dialog = {
  showMessageBoxSync:
    vi.fn<(options: { cancelId: number; detail: string }) => number>(),
  showOpenDialog: vi.fn(),
  showErrorBox: vi.fn(),
};
let home: string, folder: string, original: string, url: string;
let lifecycle: DesktopEngineLifecycle, change: LocationChange;
const ready = () => Promise.resolve(true);
beforeEach(async () => {
  mount.offset = 0n;
  vi.restoreAllMocks();
  dialog.showMessageBoxSync
    .mockReset()
    .mockImplementation((options) => options.cancelId);
  home = realpathSync(mkdtempSync(join(tmpdir(), 'library-switch-')));
  vi.stubEnv('HOME', home);
  vi.stubEnv('XDG_CONFIG_HOME', join(home, '.config'));
  for (const key of Object.keys(process.env))
    if (key.startsWith('INTERLOCK_')) vi.stubEnv(key, undefined);
  folder = join(home, 'New library');
  mkdirSync(folder);
  mkdirSync(interlockConfigDir(), { recursive: true });
  writeFileSync(
    join(interlockConfigDir(), 'config.json'),
    JSON.stringify({
      blockPrivateFetch: true,
      requireAgentScriptApproval: true,
      allowedRoots: [home],
    }),
  );
  lifecycle = new DesktopEngineLifecycle({
    port: 0,
    startServer: async (options) => {
      const handle = await startServer(options);
      url = handle.connection.engineUrl;
      return handle;
    },
    workdir: home,
    ui: home,
    probeHealth: () => Promise.resolve(false),
  });
  expect(lifecycle.getDatabase().startsWith(home + '/')).toBe(true);
  await lifecycle.start();
  original = lifecycle.getDatabase();
  lifecycle.getOwnedEngine()!.create('Original', '', blankDefinition());
  lifecycle
    .getOwnedStore()!
    .protectedValues.write('private', 'secret', 1, 'fixture');
  change = new LocationChange(lifecycle);
});
afterEach(async () => {
  await lifecycle?.stop();
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true, force: true });
});
it.each(['copy', 'move'] as const)(
  'verifies a %s and leaves shared credentials and backups in place',
  async (mode) => {
    const source = lifecycle.getPaths();
    const token = readFileSync(source.token.path);
    const key = lifecycle.getOwnedStore()!.protectedValues.info().keyFile!;
    mkdirSync(original + '.backups');
    writeFileSync(join(original + '.backups', 'keep'), 'backup');
    writeFileSync(join(folder, '.DS_Store'), 'metadata');
    change.select(folder);
    await change.apply(mode, ready);
    expect(
      change.status().outcome,
      JSON.stringify(change.status().outcome),
    ).toMatchObject({ kind: 'success' });
    expect(
      lifecycle.getOwnedStore()!.protectedValues.read('private', 'secret', 1),
    ).toBe('fixture');
    expect(lifecycle.getOwnedStore()!.list('workflows')).toHaveLength(1);
    expect(lifecycle.getPaths().database.source).toBe('Mac app preference');
    expect(lifecycle.getPaths().workspaces.path).toBe(
      join(folder, 'workspaces'),
    );
    expect(readFileSync(lifecycle.getPaths().token.path)).toEqual(token);
    expect(statSync(lifecycle.getPaths().token.path).mode & 0o077).toBe(0);
    expect(existsSync(original)).toBe(mode === 'copy');
    for (const path of [
      key,
      source.token.path,
      source.configFile.path,
      join(original + '.backups', 'keep'),
      join(folder, '.DS_Store'),
    ])
      expect(existsSync(path)).toBe(true);
    expect(readTransfer()).toBeUndefined();
    const saved = readDesktopSettings();
    expect(savedPaths(saved).database.path).toBe(lifecycle.getDatabase());
    validateSaved(savedPaths(saved), saved);
  },
);
it('keeps protections with fresh credentials and reopens the legacy library', async () => {
  const token = readFileSync(lifecycle.getPaths().token.path);
  change.select(folder);
  await change.apply('empty', ready);
  expect(
    change.status().outcome,
    JSON.stringify(change.status().outcome),
  ).toMatchObject({ kind: 'success' });
  expect(
    lifecycle.getOwnedEngine()!.startupSettings?.blockPrivateFetch.value,
  ).toBe(true);
  expect(lifecycle.getOwnedEngine()!.getAllowedRoots()).toContain(home);
  expect(lifecycle.getOwnedStore()!.list('workflows')).toHaveLength(0);
  expect(readFileSync(lifecycle.getPaths().token.path)).not.toEqual(token);
  change.dismiss();
  expect(change.select(join(home, '.interlock')).existing).toBe(true);
  await change.apply('open', ready);
  expect(
    change.status().outcome,
    JSON.stringify(change.status().outcome),
  ).toMatchObject({ kind: 'success' });
  expect(lifecycle.getDatabase()).toBe(original);
  expect(
    lifecycle.getOwnedStore()!.protectedValues.read('private', 'secret', 1),
  ).toBe('fixture');
  expect(readFileSync(lifecycle.getPaths().token.path)).toEqual(token);
});
it.each(['finish', 'timeout', 'disconnect'])(
  'drains in-flight requests before switching (%s)',
  async (phase) => {
    const engine = lifecycle.getOwnedEngine()!;
    const doctor = engine.doctor.bind(engine);
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const started = vi
      .spyOn(engine, 'doctor')
      .mockImplementationOnce(async (input) => {
        await pending;
        return doctor(input);
      });
    const client = createClient(url);
    const controller = new AbortController();
    const request = client.system.doctor.query(
      { live: false },
      { signal: controller.signal },
    );
    try {
      await vi.waitFor(() => expect(started).toHaveBeenCalled());
      if (phase === 'disconnect') {
        controller.abort();
        await expect(request).rejects.toThrow();
      }
      change.select(folder);
      const switching = change.apply('copy', ready);
      const health = async () => {
        const response = await fetch(url + '/health');
        await response.text();
        return response.status;
      };
      expect(await health()).toBe(503);
      if (phase === 'finish') finish();
      await switching;
      if (phase === 'finish') {
        expect(change.status().outcome?.kind).toBe('success');
      } else {
        expect(change.status().outcome?.kind).toBe('blocked');
        expect(lifecycle.getOwnedEngine()).toBe(engine);
        expect(await health()).toBe(200);
        expect(readTransfer()).toBeUndefined();
        expect(readdirSync(folder)).toEqual([]);
      }
    } finally {
      finish();
      if (phase !== 'disconnect') await request;
    }
  },
);

it('blocks dirty windows and rejects unsafe targets without staging', async () => {
  change.select(folder);
  await change.apply('move', () => Promise.resolve(false));
  expect(change.status().outcome?.kind).toBe('blocked');
  expect(readdirSync(folder)).toEqual([]);
  expect(existsSync(desktopSettingsPath())).toBe(false);
  expect(() => change.select(home)).toThrow();
  symlinkSync(folder, join(home, 'alias'));
  expect(() => change.select(join(home, 'alias'))).toThrow();
  writeFileSync(join(folder, 'interlock.db.lock'), 'unrelated');
  expect(() => change.select(folder)).toThrow();
});
it.each(['copy', 'move', 'empty'] as const)(
  'rolls back a failed %s and retries from current source state',
  async (mode) => {
    const real = lifecycle.resume.bind(lifecycle);
    vi.spyOn(lifecycle, 'resume').mockImplementationOnce((paths, lease) =>
      real(paths, lease, () => {
        throw new Error('fixture activation failed');
      }),
    );
    change.select(folder);
    await change.apply(mode, ready);
    expect(
      change.status().outcome,
      JSON.stringify(change.status().outcome),
    ).toMatchObject({
      kind: 'failure',
    });
    expect(change.status().outcome?.message).toContain(
      'fixture activation failed',
    );

    expect(lifecycle.getDatabase()).toBe(original);
    expect(readdirSync(folder)).toEqual([]);
    lifecycle.getOwnedEngine()!.create('After failure', '', blankDefinition());
    await change.apply(mode, ready);
    expect(
      change.status().outcome,
      JSON.stringify(change.status().outcome),
    ).toMatchObject({ kind: 'success' });
    expect(lifecycle.getOwnedStore()!.list('workflows')).toHaveLength(
      mode === 'empty' ? 0 : 2,
    );
  },
);

it('keeps the shared legacy vault usable by a second database and a retained backup', async () => {
  const backup = join(original + '.backups', 'retained.db');
  mkdirSync(original + '.backups');
  const second = join(home, 'other.db');
  for (const file of [second, backup]) snapshotDatabase(original, file);
  change.select(folder);
  await change.apply('move', ready);
  expect(change.status().outcome?.kind).toBe('success');
  for (const file of [second, backup]) {
    const store = new Store(file);
    try {
      expect(store.protectedValues.read('private', 'secret', 1)).toBe(
        'fixture',
      );
    } finally {
      store.close();
    }
  }
});

it('leaves modified files on rollback and remembers an incomplete folder after dismissal', async () => {
  const real = lifecycle.resume.bind(lifecycle);
  vi.spyOn(lifecycle, 'resume').mockImplementationOnce((paths, lease) =>
    real(paths, lease, () => {
      writeFileSync(paths.token.path, 'replaced');
      throw new Error('Interrupted');
    }),
  );
  change.select(folder);
  await change.apply('copy', ready);
  expect(change.status().outcome?.message).toContain('credentials');
  expect(readFileSync(join(folder, 'keys/api-token'), 'utf8')).toBe('replaced');
  change.dismiss();
  expect(readTransfer()).toBeUndefined();
  mount.offset++;
  expect(() => change.select(folder)).toThrow(/unverified/);
  const next = join(home, 'another');
  mkdirSync(next);
  change.select(next);
  await change.apply('copy', ready);
  expect(change.status().outcome?.kind).toBe('success');
});

it('retry cleanup retains the new library and only removes unchanged originals', async () => {
  const real = lifecycle.resume.bind(lifecycle);
  vi.spyOn(lifecycle, 'resume').mockImplementationOnce(async (...args) => {
    await real(...args);
    writeFileSync(original + '-journal', 'unexpected');
  });
  change.select(folder);
  await change.apply('move', ready);
  expect(change.status().outcome?.kind).toBe('cleanup');
  const next = lifecycle.getOwnedEngine();
  change.cleanup();
  expect(change.status().outcome?.kind).toBe('cleanup');
  expect(existsSync(original)).toBe(true);
  rmSync(original + '-journal');
  mount.offset++;
  change.cleanup();
  expect(lifecycle.getOwnedEngine()).toBe(next);
  expect(change.status().outcome?.kind).toBe('success');
  expect(existsSync(original)).toBe(false);
});

it.each(['unmounted', 'deleted', 'denied', 'corrupt', 'replaced', 'settings'])(
  'offers recovery without initialization on %s Dock launch',
  async (fault) => {
    change.select(folder);
    await change.apply('copy', ready);
    const db = lifecycle.getDatabase();
    await lifecycle.stop();
    if (fault === 'unmounted') renameSync(folder, folder + '-offline');
    if (fault === 'deleted') rmSync(db);
    if (fault === 'denied') chmodSync(db, 0);
    if (fault === 'replaced') {
      renameSync(db, db + '.original');
      copyFileSync(db + '.original', db);
    }
    if (fault === 'corrupt') writeFileSync(db, 'corrupt');
    if (fault === 'settings') writeFileSync(desktopSettingsPath(), '{');
    const before = readFileSync(desktopSettingsPath());
    const result = await launch(dialog, {
      port: 0,
      ui: home,
      probeHealth: () => Promise.resolve(false),
    });
    expect(result).toBeUndefined();
    expect(dialog.showMessageBoxSync.mock.calls[0][0].detail).toContain(
      fault === 'settings' ? desktopSettingsPath() : folder,
    );
    if (fault === 'replaced')
      expect(dialog.showMessageBoxSync.mock.calls[0][0].detail).toContain(
        'replaced',
      );
    expect(readFileSync(desktopSettingsPath())).toEqual(before);
    if (fault === 'deleted' || fault === 'unmounted')
      expect(existsSync(db)).toBe(false);
    if (fault === 'unmounted') {
      const device = lstatSync(folder + '-offline', { bigint: true }).dev;
      dialog.showMessageBoxSync.mockImplementationOnce(() => {
        renameSync(folder + '-offline', folder);
        mount.offset++;
        return 0;
      });
      const retried = await launch(dialog, {
        port: 0,
        ui: home,
        probeHealth: () => Promise.resolve(false),
      });
      try {
        expect(lstatSync(folder, { bigint: true }).dev).not.toBe(device);
        expect(retried?.lifecycle.getDatabase()).toBe(db);
      } finally {
        await retried?.lifecycle.stop();
      }
    }
  },
);

it('refuses credential-bearing requests to a protected listener even with a saved choice', async () => {
  change.select(folder);
  await change.apply('copy', ready);
  await lifecycle.stop();
  const before = readFileSync(desktopSettingsPath());
  vi.stubEnv('INTERLOCK_API_TOKEN', 'fixture-override');
  const requests: string[] = [];
  const server = createServer((req, res) => {
    requests.push(JSON.stringify([req.url, req.headers]));
    res.writeHead(req.url === '/health' ? 200 : 401);
    res.end('{}');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    if (!address || typeof address === 'string')
      throw new Error('Missing fixture port');
    expect(
      await launch(dialog, {
        port: address.port,
        ui: home,
        probeHealth: ready,
      }),
    ).toBeUndefined();
    expect(requests.join()).toContain('system.doctor');
    expect(requests.join()).not.toMatch(
      /authorization|fixture-override|token=/i,
    );
    expect(dialog.showMessageBoxSync.mock.calls[0][0].detail).toContain(
      'Stop the CLI',
    );
    expect(readFileSync(desktopSettingsPath())).toEqual(before);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

it('blocks pending workspace states and unfinished trials even without active runs', () => {
  const store = lifecycle.getOwnedStore()!;
  for (const state of [
    'preparing',
    'ready',
    'failed',
    'removing',
    'retained',
    'removed',
  ]) {
    store.put('workspaces', { id: 'test', state });
    expect(store.restartBlockers().busy).toBe(
      !['retained', 'removed'].includes(state),
    );
  }
  for (const cleanup of ['pending', 'running', 'blocked', 'complete']) {
    store.put('comparisons', {
      id: 'check',
      status: 'completed',
      trialSetup: {},
      samples: [{ trial: { cleanup } }],
    });
    expect(store.restartBlockers().busy).toBe(cleanup !== 'complete');
  }
});

it.each(['copy', 'empty', 'move'] as const)(
  'recovers an interrupted %s before commit and retries from the current library',
  async (mode) => {
    const source = lifecycle.getPaths();
    const roots = lifecycle.getOwnedEngine()!.getAllowedRoots();
    const target = selectFolder(folder, source, roots);
    const record = beginTransfer(source, target, mode);
    const lease = await lifecycle.suspend();
    if (!lease) throw new Error('Unexpected restart blocker');
    try {
      const unlock = prepare(record, source, target, roots);
      unlock();
      expect(existsSync(target.paths.token.path)).toBe(true);
    } finally {
      await lifecycle.resume(source, lease);
    }
    mount.offset++;
    const recovered = new LocationChange(lifecycle);
    recovered.recover();
    expect(recovered.status().outcome?.kind).toBe('failure');
    expect(readdirSync(folder)).toEqual([]);
    expect(existsSync(original)).toBe(true);
    lifecycle.getOwnedEngine()!.create('Later', '', blankDefinition());
    await recovered.apply(mode, ready);
    expect(recovered.status().outcome?.kind).toBe('success');
    expect(lifecycle.getOwnedStore()!.list('workflows')).toHaveLength(
      mode === 'empty' ? 0 : 2,
    );
  },
);

it('does not replace an existing library or its token on a failed reopen', async () => {
  change.select(folder);
  await change.apply('empty', ready);
  change.dismiss();
  const current = lifecycle.getDatabase();
  const token = readFileSync(join(interlockConfigDir(), 'keys/api-token'));
  const real = lifecycle.resume.bind(lifecycle);
  vi.spyOn(lifecycle, 'resume').mockImplementationOnce((paths, lease) =>
    real(paths, lease, () => {
      throw new Error('fixture failure');
    }),
  );
  change.select(join(home, '.interlock'));
  await change.apply('open', ready);
  expect(change.status().outcome?.kind).toBe('failure');
  expect(lifecycle.getDatabase()).toBe(current);
  expect(readFileSync(join(interlockConfigDir(), 'keys/api-token'))).toEqual(
    token,
  );
  change.dismiss();
  expect(change.select(join(home, '.interlock')).existing).toBe(true);
  await change.apply('open', ready);
  expect(lifecycle.getDatabase()).toBe(original);
  expect(lifecycle.getOwnedStore()!.list('workflows')).toHaveLength(1);
});

it('offers an explicit existing library after preferences are damaged and saves it outside the library', async () => {
  change.select(folder);
  await change.apply('copy', ready);
  await lifecycle.stop();
  writeFileSync(desktopSettingsPath(), '{');
  dialog.showMessageBoxSync.mockReturnValueOnce(1).mockReturnValueOnce(1);
  dialog.showOpenDialog.mockResolvedValueOnce({
    canceled: false,
    filePaths: [folder],
  });
  const result = await launch(dialog, {
    port: 0,
    ui: home,
    probeHealth: () => Promise.resolve(false),
  });
  try {
    expect(result?.lifecycle.getDatabase()).toBe(join(folder, 'interlock.db'));
    expect(readDesktopSettings().dataDirectory).toBe(folder);
    const damaged = readdirSync(interlockConfigDir()).find((name) =>
      name.includes('.damaged-'),
    );
    expect(readFileSync(join(interlockConfigDir(), damaged!), 'utf8')).toBe(
      '{',
    );
  } finally {
    await result?.lifecycle.stop();
  }
});

it.each(['copy', 'move'] as const)(
  'leaves run files with their original library on %s',
  async (mode) => {
    const source = lifecycle.getOwnedEngine()!;
    const workflow = source.create('Run files', '', blankDefinition());
    source.publish(workflow.id);
    const { run, runFolder } = source.start(workflow.id, null);
    if (runFolder?.state !== 'available') throw Error('Missing source folder');
    writeFileSync(join(runFolder.path, 'note'), 'original');
    source.cancel(run.id);
    change.select(folder);
    await change.apply(mode, ready);
    expect(change.status().outcome?.kind).toBe('success');
    const target = lifecycle.getOwnedEngine()!;
    expect(target.inspect(run.id).runFolder).toEqual({ state: 'unavailable' });
    expect(existsSync(join(folder, 'runs', run.id))).toBe(false);
    const next = target.start(workflow.id, null);
    expect(next.runFolder).toMatchObject({
      state: 'available',
      path: join(realpathSync(folder), 'runs', next.run.id),
    });
    target.cancel(next.run.id);
    expect(readFileSync(join(runFolder.path, 'note'), 'utf8')).toBe('original');
  },
);
it('keeps retained workspace and trial paths while moving only known spool receipts', async () => {
  const paths = lifecycle.getPaths();
  const workspace = {
    id: 'checkout',
    path: join(paths.workspaces.path, 'checkout'),
    state: 'retained',
  };
  const trial = {
    id: 'trial',
    directory: join(paths.trialRoot, 'trial'),
    cleanup: 'complete',
    preparation: 'ready',
  };
  const comparison = {
    id: 'comparison',
    status: 'completed',
    trialSetup: {},
    samples: [{ id: 'sample', trial }],
  };
  const spool = join(paths.spool.path, 'job');
  for (const path of [workspace.path, trial.directory, spool]) {
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, 'keep'), 'untouched');
  }
  writeFileSync(join(spool, 'result'), 'receipt');
  const store = lifecycle.getOwnedStore()!;
  store.put('backgroundJobs', { id: 'job', runId: 'finished' });
  store.put('workspaces', workspace);
  store.put('comparisons', comparison);
  change.select(folder);
  await change.apply('move', ready);
  expect(change.status().outcome?.kind).toBe('success');
  const opened = lifecycle.getOwnedStore()!;
  expect(opened.get('workspaces', 'checkout')).toEqual(workspace);
  expect(opened.get('comparisons', 'comparison')).toEqual(comparison);
  for (const path of [workspace.path, trial.directory, spool])
    expect(readFileSync(join(path, 'keep'), 'utf8')).toBe('untouched');
  expect(
    readFileSync(join(opened.paths.spool.path, 'job/result'), 'utf8'),
  ).toBe('receipt');
  expect(existsSync(join(spool, 'result'))).toBe(false);
  expect(existsSync(join(opened.paths.spool.path, 'job/keep'))).toBe(false);
});

it('rejects a change in operator protections during review before stopping the engine', async () => {
  change.select(folder);
  const originalEngine = lifecycle.getOwnedEngine();
  writeFileSync(lifecycle.getPaths().configFile.path, '{}');
  await change.apply('empty', ready);
  expect(change.status().outcome?.message).toContain(
    'Operator settings changed',
  );
  expect(lifecycle.getOwnedEngine()).toBe(originalEngine);
  expect(readdirSync(folder)).toEqual([]);
});
