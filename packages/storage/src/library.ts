import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import type { DataPaths } from '@interlock/core/dataPaths';
import { ProtectedValues } from './protectedValues.js';
import { migrations } from './migrations.js';

export function restartBlockers(db: DatabaseSync) {
  const runs = Number(
    db
      .prepare(
        `SELECT count(*) n FROM documents WHERE collection='runs' AND json_extract(value,'$.status') IN ('queued','running','waiting')`,
      )
      .get()?.n,
  );
  const busy = Boolean(
    db
      .prepare(
        `SELECT 1 WHERE EXISTS(SELECT 1 FROM active_background_runs)
    OR EXISTS(SELECT 1 FROM documents WHERE collection='pendingRunFolders')
    OR EXISTS(SELECT 1 FROM documents WHERE collection='runFolderSettings' AND id='activity'
      AND json_extract(value,'$.until') > ?)
    OR EXISTS(SELECT 1 FROM comparison_schedule WHERE trial_pending=1)
    OR EXISTS(SELECT 1 FROM documents d, json_each(d.value,'$.samples') s
      WHERE d.collection='comparisons' AND json_extract(s.value,'$.trial.cleanup')='blocked')
    OR EXISTS(SELECT 1 FROM documents WHERE collection='workspaces' AND json_extract(value,'$.state') NOT IN ('removed','retained'))`,
      )
      .get(Date.now()),
  );
  return { runs, busy };
}

/** Inspect without initializing a missing database, migrating, or creating a vault. */
export function inspectLibrary(paths: DataPaths, requireCurrent = true) {
  const file = paths.database.path;
  // Avoid creating WAL sidecars when inspecting a closed, checkpointed snapshot.
  const hasJournal = ['-wal', '-journal'].some((suffix) =>
    existsSync(file + suffix),
  );
  const db = new DatabaseSync(
    hasJournal ? file : pathToFileURL(file).href + '?immutable=1',
    { readOnly: true },
  );
  try {
    if (db.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok')
      throw new Error('SQLite integrity check failed.');
    const history = db
      .prepare('SELECT version FROM migrations ORDER BY version')
      .all();
    if (
      !history.length ||
      history.some((row, i) => row.version !== i + 1) ||
      history.length > migrations.length ||
      (requireCurrent && history.length !== migrations.length)
    )
      throw new Error(
        'Open this library with its matching Interlock version before switching.',
      );
    const documents = {
      get<T>(collection: string, id: string) {
        const row = db
          .prepare('SELECT value FROM documents WHERE collection=? AND id=?')
          .get(collection, id);
        return row ? (JSON.parse(String(row.value)) as T) : undefined;
      },
      list<T>(collection: string) {
        return db
          .prepare('SELECT value FROM documents WHERE collection=?')
          .all(collection)
          .map((row) => JSON.parse(String(row.value)) as T);
      },
      put() {
        throw new Error('Read-only library');
      },
    };
    const vault = new ProtectedValues(
      documents,
      file,
      paths.keysDir.path,
      paths.keyFile?.path,
    );
    const info = vault.info();
    if (info.vaultId && !/^[\w-]+$/.test(info.vaultId))
      throw new Error('Invalid vault identifier.');
    vault.verifyAccess();
    return {
      ...info,
      roots:
        documents.get<{ allowedRoots?: string[] }>('executorSettings', 'shared')
          ?.allowedRoots ?? [],
      jobs: db
        .prepare("SELECT id FROM documents WHERE collection='backgroundJobs'")
        .all()
        .map((row) => String(row.id)),
      blockers: requireCurrent ? restartBlockers(db) : undefined,
    };
  } finally {
    db.close();
  }
}
