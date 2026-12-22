import {
  chmodSync,
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { DataPaths } from '@interlock/core/dataPaths';

export interface BackupResult {
  destination: string;
  createdAt: string;
  database: { source: string; bytes: number };
  keys: string[];
  spool: { included: boolean; files: number };
  configFile: boolean;
}

function canonicalize(path: string): string {
  const abs = resolve(path);
  try {
    return realpathSync(abs);
  } catch {
    const parent = dirname(abs);
    if (parent === abs) return abs;
    return join(canonicalize(parent), basename(abs));
  }
}

function isSameOrInside(candidate: string, ancestor: string): boolean {
  const rel = relative(ancestor, candidate);
  return rel === '' || (!rel.startsWith('..') && !rel.startsWith('/'));
}

function pathExists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

export function copyRegularFile(
  source: string,
  destination: string,
  mode = 0o600,
): number {
  let srcFd: number | undefined;
  let dstFd: number | undefined;
  try {
    srcFd = openSync(
      source,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    const info = fstatSync(srcFd);
    if (!info.isFile())
      throw new Error(`Expected a regular file at ${JSON.stringify(source)}.`);
    const content = readFileSync(srcFd);
    mkdirSync(dirname(destination), { recursive: true, mode: 0o700 });
    dstFd = openSync(
      destination,
      constants.O_WRONLY |
        constants.O_CREAT |
        constants.O_EXCL |
        constants.O_NOFOLLOW,
      mode,
    );
    writeFileSync(dstFd, content);
    fsyncSync(dstFd);
    return content.byteLength;
  } finally {
    if (srcFd !== undefined) closeSync(srcFd);
    if (dstFd !== undefined) closeSync(dstFd);
  }
}

function copyDirectoryTree(source: string, destination: string): number {
  let count = 0;
  mkdirSync(destination, { recursive: true, mode: 0o700 });
  chmodSync(destination, 0o700);
  for (const entry of readdirSync(source)) {
    const srcPath = join(source, entry);
    const dstPath = join(destination, entry);
    const info = lstatSync(srcPath);
    if (info.isSymbolicLink())
      throw new Error(
        `Refusing to back up symbolic link at ${JSON.stringify(srcPath)}.`,
      );
    if (info.isDirectory()) {
      count += copyDirectoryTree(srcPath, dstPath);
    } else if (info.isFile()) {
      copyRegularFile(srcPath, dstPath, 0o600);
      count += 1;
    }
  }
  return count;
}

export function snapshotDatabase(
  sourceDb: string,
  snapshotPath: string,
): { bytes: number; vaultId: string | null } {
  const source = new DatabaseSync(sourceDb);
  try {
    source.exec('PRAGMA busy_timeout = 10000;');
    closeSync(openSync(snapshotPath, 'wx', 0o600));
    source.prepare('VACUUM INTO ?').run(snapshotPath);
  } finally {
    source.close();
  }
  const verify = new DatabaseSync(snapshotPath, { readOnly: true });
  try {
    const integrity = verify
      .prepare('PRAGMA quick_check')
      .all()
      .map((row) => String(Object.values(row)[0] ?? ''));
    if (integrity.length !== 1 || integrity[0].toLowerCase() !== 'ok') {
      throw new Error(
        `Backup SQLite integrity check failed: ${integrity.join(', ')}.`,
      );
    }
    let vaultId: string | null = null;
    try {
      const row = verify
        .prepare(
          "SELECT json_extract(value, '$.vaultId') AS vaultId FROM documents WHERE collection = 'variableVault' AND id = 'default'",
        )
        .get() as { vaultId?: unknown } | undefined;
      if (typeof row?.vaultId === 'string' && row.vaultId.length > 0) {
        vaultId = row.vaultId;
      }
    } catch {
      // Unmigrated or non-Interlock databases without a documents table have no vault.
    }
    return { bytes: statSync(snapshotPath).size, vaultId };
  } finally {
    verify.close();
  }
}

/**
 * Create an atomic, INTERLOCK_DATA_DIR-compatible backup snapshot of an
 * Interlock instance while the engine is running or stopped.
 */
export function createBackup(
  paths: DataPaths,
  rawDestination: string,
): BackupResult {
  if (!rawDestination.trim()) {
    throw new Error('Backup destination path is required.');
  }
  if (paths.database.path === ':memory:') {
    throw new Error('Cannot back up an in-memory database.');
  }
  const sourceDb = resolve(paths.database.path);
  let dbStat: ReturnType<typeof lstatSync>;
  try {
    dbStat = lstatSync(sourceDb);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error(
        `Database not found at ${JSON.stringify(sourceDb)} (${paths.database.source}).`,
        { cause: error },
      );
    }
    throw error;
  }
  if (!dbStat.isFile()) {
    throw new Error(
      `Expected a regular database file at ${JSON.stringify(sourceDb)}.`,
    );
  }

  const destination = resolve(rawDestination);
  if (pathExists(destination)) {
    throw new Error(
      `Backup destination already exists: ${JSON.stringify(destination)}. Choose a new directory path.`,
    );
  }

  const canonicalDest = canonicalize(destination);
  const protectedDirs = [
    paths.dataDir,
    paths.keysDir.path,
    paths.spool.path,
  ].filter((dir): dir is string => Boolean(dir));
  for (const dir of protectedDirs) {
    if (isSameOrInside(canonicalDest, canonicalize(dir))) {
      throw new Error(
        `Backup destination ${JSON.stringify(destination)} cannot be inside engine state directory ${JSON.stringify(dir)}.`,
      );
    }
  }
  if (canonicalDest === canonicalize(dirname(sourceDb))) {
    throw new Error(
      `Backup destination ${JSON.stringify(destination)} cannot be the database directory itself.`,
    );
  }

  mkdirSync(dirname(destination), { recursive: true });
  const staging = mkdtempSync(join(dirname(destination), '.interlock-backup-'));
  chmodSync(staging, 0o700);
  try {
    const snapshotPath = join(staging, 'interlock.db');
    const { bytes, vaultId } = snapshotDatabase(sourceDb, snapshotPath);

    const backedUpKeys = new Set<string>();
    const copyKeyTo = (src: string, name: string) => {
      const target = join(staging, 'keys', name);
      if (backedUpKeys.has(name)) return;
      mkdirSync(join(staging, 'keys'), { recursive: true, mode: 0o700 });
      chmodSync(join(staging, 'keys'), 0o700);
      copyRegularFile(src, target, 0o600);
      backedUpKeys.add(name);
    };

    // Prefer an explicit INTERLOCK_SECRET_KEY_FILE under the canonical <vaultId>.key name
    // so restoring onto a fresh INTERLOCK_DATA_DIR works without extra overrides.
    if (paths.keyFile && pathExists(paths.keyFile.path)) {
      const targetName = vaultId
        ? `${vaultId}.key`
        : basename(paths.keyFile.path);
      copyKeyTo(paths.keyFile.path, targetName);
    }

    if (pathExists(paths.keysDir.path)) {
      const keysInfo = lstatSync(paths.keysDir.path);
      if (keysInfo.isDirectory()) {
        for (const entry of readdirSync(paths.keysDir.path).sort()) {
          const src = join(paths.keysDir.path, entry);
          const entryInfo = lstatSync(src);
          if (entryInfo.isSymbolicLink()) {
            throw new Error(
              `Refusing to back up symbolic link in keys directory: ${JSON.stringify(src)}.`,
            );
          }
          if (entryInfo.isFile()) {
            copyKeyTo(src, entry);
          }
        }
      }
    }

    // Legacy INTERLOCK_SECRET_KEY_FILE places api-token beside the key file instead of keysDir.
    if (
      !backedUpKeys.has('api-token') &&
      pathExists(paths.token.path) &&
      lstatSync(paths.token.path).isFile()
    ) {
      copyKeyTo(paths.token.path, 'api-token');
    }

    if (vaultId && !backedUpKeys.has(`${vaultId}.key`)) {
      const expected =
        paths.keyFile?.path ?? join(paths.keysDir.path, `${vaultId}.key`);
      throw new Error(
        `Database vault ${vaultId} requires encryption key ${JSON.stringify(expected)}, which is missing or unreadable. Restore the key file before backing up.`,
      );
    }

    let spoolIncluded = false;
    let spoolFiles = 0;
    if (
      pathExists(paths.spool.path) &&
      lstatSync(paths.spool.path).isDirectory()
    ) {
      spoolIncluded = true;
      spoolFiles = copyDirectoryTree(
        paths.spool.path,
        join(staging, 'script-spool'),
      );
    }

    let configFile = false;
    if (
      pathExists(paths.configFile.path) &&
      lstatSync(paths.configFile.path).isFile()
    ) {
      copyRegularFile(
        paths.configFile.path,
        join(staging, 'config.json'),
        0o600,
      );
      configFile = true;
    }

    renameSync(staging, destination);
    return {
      destination,
      createdAt: new Date().toISOString(),
      database: { source: sourceDb, bytes },
      keys: [...backedUpKeys].sort().map((name) => `keys/${name}`),
      spool: { included: spoolIncluded, files: spoolFiles },
      configFile,
    };
  } catch (error) {
    rmSync(staging, { recursive: true, force: true });
    throw error;
  }
}
