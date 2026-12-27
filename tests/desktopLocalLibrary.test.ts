import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ensureApiToken } from '@interlock/core/apiToken';
import { Store } from '@interlock/storage';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  desktopSettingsPath,
  writeDesktopSettings,
} from '../packages/desktop/src/settings';
import { identity, savedPaths } from '../packages/desktop/src/libraryFolders';
import { lockDatabase } from '../packages/server/src/startup';
import {
  checkLaunchEnvironment,
  currentSchema,
  preflightLibrary,
  prepareLibrary,
} from '../scripts/desktop-local/library';

let home: string;

beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'local-desktop-')));
  vi.stubEnv('HOME', home);
  vi.stubEnv('XDG_CONFIG_HOME', join(home, '.config'));
  for (const key of Object.keys(process.env))
    if (key.startsWith('INTERLOCK_')) vi.stubEnv(key, undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true, force: true });
});

function library(custom = false) {
  const dataDirectory = custom ? join(home, 'selected') : undefined;
  const paths = savedPaths({ dataDirectory });
  const database = paths.database.path;
  expect(database.startsWith(home + '/')).toBe(true);
  expect(paths.keysDir.path.startsWith(home + '/')).toBe(true);
  const store = new Store(database, { paths });
  try {
    store.protectedValues.write('secret', 'secret', 1, 'fixture');
  } finally {
    store.close();
  }
  ensureApiToken(paths.token.path);
  if (custom)
    writeDesktopSettings({
      dataDirectory,
      libraryIdentity: identity(database),
    });
  return {
    paths,
    database,
    options: {
      targetSchema: currentSchema(),
      backupDir: join(home, 'snapshot'),
    },
  };
}

it.each([false, true])(
  'preserves a restorable library and protects activation under the engine lock (custom path %s)',
  (custom) => {
    const { paths, database, options } = library(custom);
    const { backupDir } = options;
    expect(preflightLibrary(currentSchema())).toEqual({
      database,
      schema: currentSchema(),
    });
    expect(existsSync(backupDir)).toBe(false);
    mkdirSync(paths.spool.path);
    writeFileSync(join(paths.spool.path, 'sample'), 'output');
    writeFileSync(paths.configFile.path, '{}');
    const activate = vi.fn(() => {
      expect(() => lockDatabase(database)).toThrow('already using database');
      expect(existsSync(join(backupDir, 'interlock.db'))).toBe(true);
    });
    expect(prepareLibrary({ ...options, activate })).toEqual({
      database,
      schema: currentSchema(),
    });
    expect(activate).toHaveBeenCalledOnce();
    lockDatabase(database)();
    expect(statSync(backupDir).mode & 0o777).toBe(0o700);
    const backup = savedPaths({ dataDirectory: backupDir });
    expect(readFileSync(backup.token.path)).toEqual(
      readFileSync(paths.token.path),
    );
    expect(readFileSync(backup.configFile.path, 'utf8')).toBe('{}');
    expect(readFileSync(join(backup.spool.path, 'sample'), 'utf8')).toBe(
      'output',
    );
    if (custom)
      expect(readFileSync(join(backupDir, 'desktop-settings.json'))).toEqual(
        readFileSync(desktopSettingsPath()),
      );
    const restored = new Store(backup.database.path, { paths: backup });
    try {
      expect(restored.protectedValues.read('secret', 'secret', 1)).toBe(
        'fixture',
      );
    } finally {
      restored.close();
    }
  },
);

it('never downgrades or migrates in preflight, even after explicit approval', () => {
  const { database, options } = library();
  const targetSchema = currentSchema() + 1;
  expect(() =>
    prepareLibrary({
      ...options,
      targetSchema: currentSchema() - 1,
      allowMigration: true,
    }),
  ).toThrow('newer');
  expect(() => prepareLibrary({ ...options, targetSchema })).toThrow(
    '--allow-migration',
  );
  expect(existsSync(options.backupDir)).toBe(false);
  expect(
    prepareLibrary({ ...options, targetSchema, allowMigration: true }).schema,
  ).toBe(currentSchema());
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    expect(db.prepare('SELECT version FROM migrations').all()).toHaveLength(
      currentSchema(),
    );
  } finally {
    db.close();
  }
});

it('refuses another engine, overrides and unresolved transfers before backup', () => {
  const { database, options } = library();
  const release = lockDatabase(database);
  try {
    expect(preflightLibrary(currentSchema()).database).toBe(database);
    expect(() => prepareLibrary(options)).toThrow('already using database');
  } finally {
    release();
  }
  vi.stubEnv('INTERLOCK_DB', database);
  expect(() => prepareLibrary(options)).toThrow('INTERLOCK_DB');
  vi.stubEnv('INTERLOCK_DB', undefined);
  writeDesktopSettings({ libraryIdentity: 'replaced' });
  expect(() => prepareLibrary(options)).toThrow('replaced');
  writeFileSync(
    desktopSettingsPath() + '.transfer',
    JSON.stringify({ id: 'x', mode: 'copy', files: [], originals: [] }),
  );
  expect(() => prepareLibrary(options)).toThrow('transfer');
  expect(existsSync(options.backupDir)).toBe(false);
});

it.each([
  [
    "INSERT INTO documents (collection, id, value) VALUES ('runs','one','{\"status\":\"waiting\"}')",
    'outstanding work',
  ],
  ["INSERT INTO active_background_runs VALUES ('one')", 'outstanding work'],
  ['DELETE FROM migrations WHERE version=1', 'matching Interlock version'],
])('blocks unsafe state before activation (%s)', (sql, message) => {
  const { database, options } = library();
  const db = new DatabaseSync(database);
  try {
    db.exec(sql);
  } finally {
    db.close();
  }
  const activate = vi.fn();
  expect(() => preflightLibrary(currentSchema())).toThrow();
  expect(() => prepareLibrary({ ...options, activate })).toThrow(message);
  expect(activate).not.toHaveBeenCalled();
  expect(existsSync(options.backupDir)).toBe(false);
  lockDatabase(database)();
});

it('does not activate when the snapshot cannot be created', () => {
  const { database, options } = library();
  mkdirSync(options.backupDir);
  const activate = vi.fn();
  expect(() => prepareLibrary({ ...options, activate })).toThrow(
    'already exists',
  );
  expect(activate).not.toHaveBeenCalled();
  lockDatabase(database)();
});

it('releases the lock on a failed activation and preserves the backup', () => {
  const { database, options } = library();
  expect(() =>
    prepareLibrary({
      ...options,
      activate: () => {
        throw new Error('Bundle exchange failed');
      },
    }),
  ).toThrow('Bundle exchange failed');
  expect(existsSync(join(options.backupDir, 'interlock.db'))).toBe(true);
  lockDatabase(database)();
});

it('rejects a different library set by Launch Services or the login shell before switching', () => {
  const shell = join(home, 'shell');
  vi.stubEnv('SHELL', shell);
  writeFileSync(
    shell,
    '#!/bin/sh\nexport INTERLOCK_DB=/other/library\nexec /bin/sh -c "$2"\n',
    { mode: 0o700 },
  );
  expect(() => checkLaunchEnvironment(() => '')).toThrow('INTERLOCK_DB');
  expect(() =>
    checkLaunchEnvironment((name) =>
      name === 'INTERLOCK_DATA_DIR' ? '/other' : '',
    ),
  ).toThrow('INTERLOCK_DATA_DIR');
  writeFileSync(shell, '#!/bin/sh\nexit 1\n');
  expect(() => checkLaunchEnvironment(() => '')).toThrow('login shell');
  writeFileSync(shell, '#!/bin/sh\nexec /bin/sh -c "$2"\n');
  expect(() => checkLaunchEnvironment(() => '')).not.toThrow();
});
