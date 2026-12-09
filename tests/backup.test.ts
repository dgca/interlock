import { execFile } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import {
  blankDefinition,
  nodeSchema,
  type SavedVariable,
} from '@interlock/core';
import { readApiToken } from '@interlock/core/apiToken';
import { resolveDataPaths } from '@interlock/core/dataPaths';
import { createBackup, Store, type BackupResult } from '@interlock/storage';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { developmentConnection } from '../packages/server/src/connection';
import { startServer } from '../packages/server/src/start';

const exec = promisify(execFile);
const cliArgs = ['--import', 'tsx', 'packages/cli/src/bin.ts'];

let root: string;
let handles: Awaited<ReturnType<typeof startServer>>[] = [];

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'interlock-backup-test-')));
  handles = [];
});

afterEach(async () => {
  try {
    for (const handle of handles) {
      await handle.stop();
    }
  } finally {
    handles = [];
    vi.restoreAllMocks();
    rmSync(root, { recursive: true, force: true });
  }
});

function runCli(args: string[], env: NodeJS.ProcessEnv) {
  return exec(process.execPath, [...cliArgs, ...args], { env, timeout: 10000 });
}

it('creates a consistent online backup while running and restores onto a fresh INTERLOCK_DATA_DIR', async () => {
  const sourceDir = join(root, 'source-data');
  const backupDir = join(root, 'snapshot-1');
  const restoreDir = join(root, 'fresh-volume');
  mkdirSync(sourceDir, { recursive: true, mode: 0o700 });
  writeFileSync(
    join(sourceDir, 'config.json'),
    JSON.stringify({ logLevel: 'warn' }),
  );

  const sourceEnv: NodeJS.ProcessEnv = {
    ...process.env,
    HOME: join(root, 'home'),
    INTERLOCK_DATA_DIR: sourceDir,
    INTERLOCK_DB: undefined,
    INTERLOCK_SECRET_KEY_FILE: undefined,
    INTERLOCK_CONFIG: undefined,
    INTERLOCK_REQUIRE_TOKEN: undefined,
    INTERLOCK_API_TOKEN: undefined,
  };
  mkdirSync(sourceEnv.HOME!, { recursive: true });

  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const sourcePaths = resolveDataPaths({ env: sourceEnv });
  const running = await startServer({
    paths: sourcePaths,
    workdir: root,
    ui: root,
    port: 0,
    connection: { ...developmentConnection(), engineUrl: 'http://127.0.0.1:0' },
    handleSignals: false,
  }).finally(() => log.mockRestore());
  handles.push(running);

  // Create a workflow with a background Script (produces encrypted script-spool files)
  // and a protected Secret variable (produces a vault key under keys/).
  const secret = running.engine.variables.mutate({
    action: 'create',
    name: 'deploy_secret',
    kind: 'secret',
    value: 'top-secret-backup-value',
  }) as SavedVariable;

  const definition = blankDefinition();
  definition.nodes[1] = nodeSchema.parse({
    id: 'agent',
    label: 'Background step',
    kind: 'script',
    executionMode: 'background',
    language: 'javascript',
    command: 'return { backedUp: true };',
    timeoutMs: 5000,
  });
  const workflow = running.engine.create('Backup fixture', '', definition);
  running.engine.publish(workflow.id);
  const runId = running.engine.start(workflow.id, null).run.id;
  await vi.waitFor(
    () => {
      running.engine.pump();
      expect(running.engine.run(runId).status).toBe('completed');
    },
    { timeout: 8000 },
  );

  const originalToken = readApiToken(undefined, sourceEnv);
  expect(originalToken).toBeTruthy();
  const vaultId = running.store.protectedValues.info().vaultId;
  expect(vaultId).toBeTruthy();

  // Run `interlock backup` while the engine is still running with WAL open.
  const cliResult = await runCli(['backup', backupDir, '--json'], sourceEnv);
  expect(cliResult.stdout).not.toContain('top-secret-backup-value');
  expect(cliResult.stdout).not.toContain(originalToken!);

  const summary = JSON.parse(cliResult.stdout) as BackupResult;
  expect(summary.destination).toBe(backupDir);
  expect(summary.database.bytes).toBeGreaterThan(0);
  expect(summary.keys).toEqual(
    [`keys/${vaultId}.key`, 'keys/api-token'].sort(),
  );
  expect(summary.spool.included).toBe(true);
  expect(summary.spool.files).toBeGreaterThan(0);
  expect(summary.configFile).toBe(true);

  // Verify strict permissions on snapshot files and directories.
  expect(statSync(backupDir).mode & 0o777).toBe(0o700);
  expect(statSync(join(backupDir, 'interlock.db')).mode & 0o777).toBe(0o600);
  expect(statSync(join(backupDir, 'keys')).mode & 0o777).toBe(0o700);
  expect(statSync(join(backupDir, 'keys', `${vaultId}.key`)).mode & 0o777).toBe(
    0o600,
  );
  expect(statSync(join(backupDir, 'keys', 'api-token')).mode & 0o777).toBe(
    0o600,
  );
  expect(statSync(join(backupDir, 'script-spool')).mode & 0o777).toBe(0o700);
  expect(statSync(join(backupDir, 'config.json')).mode & 0o777).toBe(0o600);

  // Also test human-readable output format to a second sibling directory.
  const backupTextDir = join(root, 'snapshot-text');
  const textResult = await runCli(['backup', backupTextDir], sourceEnv);
  expect(textResult.stdout).toContain(`Backup written to ${backupTextDir}`);
  expect(textResult.stdout).toContain('Database: interlock.db');
  expect(textResult.stdout).toContain(`keys/${vaultId}.key`);
  expect(textResult.stdout).toContain('Operator config: config.json');
  expect(textResult.stdout).not.toContain(originalToken!);

  // Stop original server and restore onto a fresh volume directory.
  await running.stop();
  handles = [];
  cpSync(backupDir, restoreDir, { recursive: true });

  const restoreEnv: NodeJS.ProcessEnv = {
    ...sourceEnv,
    INTERLOCK_DATA_DIR: restoreDir,
  };
  const restoreLog = vi.spyOn(console, 'log').mockImplementation(() => {});
  const restored = await startServer({
    paths: resolveDataPaths({ env: restoreEnv }),
    workdir: root,
    ui: root,
    port: 0,
    connection: { ...developmentConnection(), engineUrl: 'http://127.0.0.1:0' },
    handleSignals: false,
  }).finally(() => restoreLog.mockRestore());
  handles.push(restored);

  expect(restored.engine.workflow(workflow.id)).toMatchObject({
    name: 'Backup fixture',
    latestVersion: 1,
  });
  expect(restored.engine.run(runId).output).toEqual({ backedUp: true });
  expect(
    restored.store.protectedValues.read(
      secret.id,
      'secret',
      secret.valueRevision!,
    ),
  ).toBe('top-secret-backup-value');
  expect(readApiToken(undefined, restoreEnv)).toBe(originalToken);
  expect(restored.engine.startupSettings?.logLevel.value).toBe('warn');
}, 15000);

it('normalizes legacy INTERLOCK_SECRET_KEY_FILE overrides into keys/<vaultId>.key for fresh INTERLOCK_DATA_DIR restores', async () => {
  const legacyDir = join(root, 'legacy');
  const dbPath = join(legacyDir, 'custom.db');
  const keyFile = join(root, 'external-keys', 'secret.key');
  const backupDir = join(root, 'legacy-backup');
  mkdirSync(legacyDir, { recursive: true });

  const legacyEnv: NodeJS.ProcessEnv = {
    ...process.env,
    HOME: join(root, 'legacy-home'),
    INTERLOCK_DATA_DIR: undefined,
    INTERLOCK_DB: undefined,
    INTERLOCK_SECRET_KEY_FILE: keyFile,
  };
  mkdirSync(legacyEnv.HOME!, { recursive: true });

  const paths = resolveDataPaths({
    database: { path: dbPath, source: '--db' },
    resolveDatabasePath: true,
    env: legacyEnv,
  });
  const store = new Store(paths.database.path, { paths });
  store.protectedValues.write('var-1', 'secret', 1, 'legacy-secret-value');
  const vaultId = store.protectedValues.info().vaultId!;
  store.close();

  // Place a legacy api-token beside secret.key as well.
  writeFileSync(
    join(root, 'external-keys', 'api-token'),
    `${'A'.repeat(43)}\n`,
    { mode: 0o600 },
  );

  await runCli(['backup', backupDir, '--db', dbPath], legacyEnv);
  expect(existsSync(join(backupDir, 'keys', `${vaultId}.key`))).toBe(true);
  expect(existsSync(join(backupDir, 'keys', 'api-token'))).toBe(true);

  // Opening the backup as an INTERLOCK_DATA_DIR works without INTERLOCK_SECRET_KEY_FILE.
  const restoredPaths = resolveDataPaths({
    env: { INTERLOCK_DATA_DIR: backupDir },
  });
  const restoredStore = new Store(restoredPaths.database.path, {
    paths: restoredPaths,
  });
  try {
    expect(restoredStore.protectedValues.read('var-1', 'secret', 1)).toBe(
      'legacy-secret-value',
    );
  } finally {
    restoredStore.close();
  }
});

it('rejects invalid destinations, missing databases, missing vault keys, and symlinks without leaving partial staging', () => {
  const dataDir = join(root, 'guarded');
  const paths = resolveDataPaths({ env: { INTERLOCK_DATA_DIR: dataDir } });

  expect(() => createBackup(paths, join(root, 'out'))).toThrow(
    'Database not found',
  );
  expect(() =>
    createBackup(
      resolveDataPaths({ database: { path: ':memory:', source: 'test' } }),
      join(root, 'mem-out'),
    ),
  ).toThrow('Cannot back up an in-memory database');

  const store = new Store(paths.database.path, { paths });
  store.protectedValues.write('var-2', 'secret', 1, 'must-have-key');
  const vaultId = store.protectedValues.info().vaultId!;
  store.close();

  const existing = join(root, 'already-exists');
  mkdirSync(existing);
  expect(() => createBackup(paths, existing)).toThrow(
    'Backup destination already exists',
  );
  expect(() => createBackup(paths, join(dataDir, 'inside'))).toThrow(
    'cannot be inside engine state directory',
  );

  // Symlink in keys directory is refused and staging is cleaned up.
  const linkPath = join(dataDir, 'keys', 'rogue.link');
  symlinkSync(join(dataDir, 'interlock.db'), linkPath);
  expect(() => createBackup(paths, join(root, 'with-symlink'))).toThrow(
    'Refusing to back up symbolic link',
  );
  rmSync(linkPath);

  // Missing vault key fails fast instead of creating an unrestorable backup.
  rmSync(join(dataDir, 'keys', `${vaultId}.key`));
  expect(() => createBackup(paths, join(root, 'missing-key'))).toThrow(
    `Database vault ${vaultId} requires encryption key`,
  );

  // No leftover .interlock-backup-* staging directories remain in root.
  expect(
    readdirSync(root).filter((name) => name.startsWith('.interlock-backup-')),
  ).toEqual([]);
});

it('documents backup in --help and rejects missing destination arguments', async () => {
  const help = await runCli(['--help'], process.env);
  expect(help.stdout).toContain(
    'interlock backup <destination> [--db PATH] [--json]',
  );
  const cmdHelp = await runCli(['backup', '--help'], process.env);
  expect(cmdHelp.stdout).toContain(
    'Usage: interlock backup <destination> [--db PATH] [--json]',
  );
  await expect(runCli(['backup'], process.env)).rejects.toThrow(
    'Usage: interlock backup <destination> [--db PATH] [--json]',
  );
});
