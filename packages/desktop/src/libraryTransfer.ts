import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
  linkSync,
} from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { resolveDataPaths, type DataPaths } from '@interlock/core/dataPaths';
import { ensureApiToken } from '@interlock/core/apiToken';
import type { LibraryMode } from '@interlock/core/desktop';
import {
  copyRegularFile,
  inspectLibrary,
  snapshotDatabase,
  Store,
} from '@interlock/storage';
import { lockDatabase } from '@interlock/server/start';
import {
  atomicWrite,
  desktopSettingsPath,
  readDesktopSettings,
  writeDesktopSettings,
} from './settings.js';
import {
  incompletePath,
  reviewDigest,
  emptyConfig,
  identity,
  fingerprint,
  location,
  validateExisting,
  type Selection,
} from './libraryFolders.js';

type FileRecord = { path: string; proof?: string; directory?: boolean };
interface Transfer {
  id: string;
  mode: LibraryMode;
  from: string;
  to: string;
  folderId: string;
  sourceId: string;
  sourceDatabaseId: string;
  review: string;
  files: FileRecord[];
  originals: FileRecord[];
}
const recordPath = () => desktopSettingsPath() + '.transfer';
function save(record: Transfer) {
  atomicWrite(recordPath(), record);
}
export function readTransfer(): Transfer | undefined {
  if (!existsSync(recordPath())) return;
  const record = JSON.parse(readFileSync(recordPath(), 'utf8')) as Transfer;
  if (
    !record?.id ||
    !Array.isArray(record.files) ||
    !Array.isArray(record.originals) ||
    !['open', 'empty', 'move', 'copy'].includes(record.mode)
  )
    throw new Error(
      'Invalid library recovery record. Restore the original settings.',
    );
  return record;
}
// Dismissing a failure must not trigger another cleanup on next launch.
export function leaveResidue() {
  const record = readTransfer();
  if (!record || readDesktopSettings().committedSwitch === record.id) return;
  if (record.mode !== 'open' && record.files.length) {
    atomicWrite(incompletePath(record.folderId), {
      path: record.to,
      files: record.files.map((file) => file.path),
    });
  }
  forgetTransfer();
}
export function forgetTransfer() {
  if (existsSync(recordPath())) unlinkSync(recordPath());
}
function checked(root: string, path: string) {
  if (
    !relative(root, path) ||
    relative(root, path).startsWith('..') ||
    realpathSync(dirname(path)) !== dirname(path)
  )
    throw new Error('Folder changed during transfer: ' + path);
}
function remove(root: string, entry: FileRecord) {
  try {
    lstatSync(entry.path);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT';
  }
  try {
    checked(root, entry.path);
    if (
      !entry.proof ||
      entry.proof !==
        (entry.directory ? identity(entry.path) : fingerprint(entry.path))
    )
      return false;
    if (entry.directory) rmdirSync(entry.path);
    else unlinkSync(entry.path);
    return true;
  } catch {
    return false;
  }
}
export function rollback(record: Transfer) {
  if (readDesktopSettings().committedSwitch === record.id)
    throw new Error('The new library is already active.');
  if (identity(record.to) !== record.folderId)
    throw new Error(
      'Reconnect the original destination. It may contain credentials.',
    );
  const db = join(record.to, 'interlock.db');
  const lock = db + '.lock';
  const tracked = record.files.find((f) => f.path === lock);
  if (tracked && existsSync(lock) && fingerprint(lock) !== tracked.proof)
    throw new Error(
      'The destination lock changed. Check the folder for credentials.',
    );
  if (!record.files.length) {
    forgetTransfer();
    return;
  }
  if (!tracked || !existsSync(lock))
    throw new Error(
      'The transfer lock is unavailable. The destination may still contain credentials.',
    );
  const release = lockDatabase(db);
  try {
    for (const entry of [...record.files].reverse()) {
      if (entry.path === lock) continue;
      if (record.mode === 'open') continue;
      if (remove(record.to, entry))
        record.files.splice(record.files.indexOf(entry), 1);
    }
  } finally {
    release?.();
  }
  if (tracked && remove(record.to, tracked))
    record.files.splice(record.files.indexOf(tracked), 1);
  if (record.files.length) {
    save(record);
    throw new Error(
      'Unverified files may include credentials. Inspect ' +
        record.to +
        ' before choosing another folder.',
    );
  }
  forgetTransfer();
}
export function cleanOriginals(
  record: Transfer,
  active: DataPaths,
  locked = false,
) {
  const settings = readDesktopSettings();
  if (
    record.mode !== 'move' ||
    settings.committedSwitch !== record.id ||
    location(active) !== record.to ||
    identity(active.database.path) !== settings.libraryIdentity ||
    identity(record.from) !== record.sourceId
  )
    throw new Error('Library identity changed. No cleanup attempted.');
  const database = join(record.from, 'interlock.db');
  if (!lstatSync(database + '.lock').isFile())
    throw new Error('The source lock changed.');
  if (!locked) validateExisting(active, false);
  for (const entry of record.files) {
    if (
      entry.directory ||
      entry.path === active.database.path ||
      entry.path === active.database.path + '.lock'
    )
      continue;
    checked(record.to, entry.path);
    if (fingerprint(entry.path) !== entry.proof)
      throw new Error(
        'A transferred file changed. Original files were preserved.',
      );
  }
  const release = locked ? undefined : lockDatabase(database);
  try {
    const original = record.originals.find((entry) => entry.path === database);
    if (
      !original ||
      (existsSync(database) && fingerprint(database) !== original.proof) ||
      ['-wal', '-shm', '-journal'].some((s) => existsSync(database + s))
    )
      throw new Error('The old database changed or still has SQLite sidecars.');
    const remaining = record.originals.filter((entry) => {
      if (entry.path === database) return false;
      if (
        !/^(interlock\.db\.scripts|script-spool)\/[\w-]+\/(identity|result|progress|stop)$/.test(
          relative(record.from, entry.path),
        )
      )
        return true;
      return !remove(record.from, entry);
    });
    if (remaining.length || !remove(record.from, original)) {
      record.originals = [...remaining, original];
      save(record);
      throw new Error('Some original files changed or could not be removed.');
    }
    forgetTransfer();
  } finally {
    release?.();
  }
}

export function beginTransfer(
  source: DataPaths,
  target: Selection,
  mode: LibraryMode,
) {
  if (readTransfer()) throw new Error('Resolve the previous transfer first.');
  const record: Transfer = {
    id: crypto.randomUUID(),
    mode,
    from: location(source),
    sourceId: identity(location(source)),
    sourceDatabaseId: identity(source.database.path),
    review: reviewDigest(target),
    to: target.path,
    folderId: target.folderId,
    files: [],
    originals: [],
  };
  save(record);
  return record;
}

/** Journal intent before exclusive creation and seal it only after successful verification. */
export function prepare(
  record: Transfer,
  source: DataPaths,
  target: Selection,
  roots: string[],
) {
  if (identity(source.database.path) !== record.sourceDatabaseId)
    throw new Error('The original database changed.');
  const { paths } = target;
  if (identity(record.to) !== record.folderId)
    throw new Error('The destination folder changed.');
  const db = paths.database.path;
  function create(path: string, write: () => void, directory = false) {
    if (identity(record.to) !== record.folderId)
      throw new Error('Destination changed.');
    checked(record.to, path);
    const entry: FileRecord = { path, directory };
    record.files.push(entry);
    save(record);
    write();
    entry.proof = directory ? identity(path) : fingerprint(path);
    save(record);
  }
  const lock = db + '.lock';
  if (!existsSync(lock))
    create(lock, () => writeFileSync(lock, '', { flag: 'wx', mode: 0o600 }));
  else if (record.mode !== 'open' || !lstatSync(lock).isFile())
    throw new Error('The destination lock already exists.');
  const release = lockDatabase(db);
  try {
    if (record.mode === 'open') {
      if (identity(db) !== target.databaseId)
        throw new Error('The selected database changed.');
      validateExisting(paths);
      return release;
    }
    const stage = join(record.to, '.interlock-transfer-' + record.id);
    const mkdir = (path: string) =>
      create(path, () => mkdirSync(path, { mode: 0o700 }), true);
    mkdir(stage);
    const staged = resolveDataPaths({ desktopDirectory: stage });
    mkdir(staged.keysDir.path);
    const files: string[] = [];
    function produce(path: string, write: () => void) {
      create(path, write);
      files.push(path);
    }
    function copy(src: string, out: string, removeSource = false) {
      const proof = fingerprint(src);
      produce(out, () => copyRegularFile(src, out));
      if (
        fingerprint(src) !== proof ||
        fingerprint(out).split(':').at(-1) !== proof.split(':').at(-1)
      )
        throw new Error('File changed during transfer: ' + src);
      if (removeSource && record.mode === 'move')
        record.originals.push({ path: src, proof });
    }
    const stagedDb = staged.database.path;
    if (record.mode === 'empty') {
      const config = emptyConfig(source, roots);
      if (config)
        produce(staged.configFile.path, () =>
          writeFileSync(staged.configFile.path, JSON.stringify(config), {
            mode: 0o600,
            flag: 'wx',
            flush: true,
          }),
        );
      produce(staged.token.path, () => ensureApiToken(staged.token.path));
      produce(stagedDb, () => {
        writeFileSync(stagedDb, '', { flag: 'wx', mode: 0o600 });
        new Store(stagedDb, { paths: staged }).close();
      });
    } else {
      const info = inspectLibrary(source);
      const originalProof =
        record.mode === 'move' ? fingerprint(source.database.path) : undefined;
      if (info.blockers?.busy || info.blockers?.runs)
        throw new Error('The library still has active work.');
      produce(stagedDb, () => {
        snapshotDatabase(source.database.path, stagedDb);
        const snapshot = new DatabaseSync(stagedDb);
        try {
          snapshot.exec('PRAGMA journal_mode=WAL');
        } finally {
          snapshot.close();
        }
      });
      if (info.keyFile && info.vaultId && !source.keyFile)
        copy(info.keyFile, join(staged.keysDir.path, info.vaultId + '.key'));
      copy(source.token.path, staged.token.path);
      if (
        source.configFile.source !== 'INTERLOCK_CONFIG' &&
        existsSync(source.configFile.path)
      )
        copy(source.configFile.path, staged.configFile.path);
      if (existsSync(source.spool.path)) {
        if (!lstatSync(source.spool.path).isDirectory())
          throw new Error('Unsafe Script spool.');
        mkdir(staged.spool.path);
        for (const job of info.jobs) {
          if (!/^[\w-]+$/.test(job)) throw new Error('Invalid Script job.');
          const folder = join(source.spool.path, job);
          if (!existsSync(folder)) continue;
          if (!lstatSync(folder).isDirectory())
            throw new Error('Unsafe Script job folder.');
          mkdir(join(staged.spool.path, job));
          for (const name of readdirSync(folder)) {
            const file = join(folder, name);
            if (!lstatSync(file).isFile())
              throw new Error('Unsafe Script receipt.');
            if (['identity', 'result', 'progress', 'stop'].includes(name))
              copy(file, join(staged.spool.path, job, name), true);
          }
        }
      }
      if (originalProof) {
        if (fingerprint(source.database.path) !== originalProof)
          throw new Error(
            'The source changed while copying. No original files were removed.',
          );
        record.originals.push({
          path: source.database.path,
          proof: originalProof,
        });
      }
    }
    validateExisting(staged);
    // Publish without replacing an entry that appeared after the folder picker.
    for (const file of files) {
      const out = join(record.to, relative(stage, file));

      const parent = dirname(out);
      if (parent !== record.to) {
        for (const folder of [dirname(parent), parent]) {
          if (
            folder !== record.to &&
            !record.files.some((f) => f.path === folder && f.directory)
          )
            mkdir(folder);
        }
      }
      const entry = record.files.find((f) => f.path === file)!;
      if (fingerprint(file) !== entry.proof)
        throw new Error('Staged file changed.');
      create(out, () => {
        linkSync(file, out);
        unlinkSync(file);
      });
      record.files.splice(record.files.indexOf(entry), 1);
    }
    for (const entry of [...record.files].reverse()) {
      if (entry.path === stage || entry.path.startsWith(stage + '/')) {
        if (!remove(record.to, entry))
          throw new Error('Staging files changed.');
        record.files.splice(record.files.indexOf(entry), 1);
      }
    }
    save(record);
    validateExisting(paths);
    return release;
  } catch (error) {
    release();
    throw error;
  }
}
export function commitTransfer(record: Transfer, target: Selection) {
  if (
    identity(record.to) !== record.folderId ||
    (target.databaseId &&
      identity(target.paths.database.path) !== target.databaseId)
  )
    throw new Error('Library identity changed during startup.');
  for (const entry of record.files) {
    if (entry.directory || entry.path === target.paths.database.path + '.lock')
      continue;
    checked(record.to, entry.path);
    if (entry.path === target.paths.database.path) {
      if (!entry.proof?.startsWith(identity(entry.path) + ':'))
        throw new Error('The candidate database changed during startup.');
    } else if (fingerprint(entry.path) !== entry.proof)
      throw new Error('Transferred file changed during startup: ' + entry.path);
  }
  writeDesktopSettings({
    ...readDesktopSettings(),
    dataDirectory: target.paths.dataDir,
    libraryIdentity: identity(target.paths.database.path),
    committedSwitch: record.id,
  });
}
