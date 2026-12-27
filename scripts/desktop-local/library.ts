import { existsSync, lstatSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { resolveDataPaths } from '@interlock/core/dataPaths';
import { copyRegularFile, createBackup } from '@interlock/storage';
import {
  identity,
  incompletePath,
  location,
  savedPaths,
  validateExisting,
} from '../../packages/desktop/src/libraryFolders.js';
import { readTransfer } from '../../packages/desktop/src/libraryTransfer.js';
import {
  desktopSettingsPath,
  readDesktopSettings,
} from '../../packages/desktop/src/settings.js';
import { lockDatabase } from '../../packages/server/src/startup.js';
import { restartBlockers } from '../../packages/storage/src/library.js';
import { migrations } from '../../packages/storage/src/migrations.js';

export function currentSchema() {
  return migrations.length;
}

type Library = { database: string; schema: number };

function selectedLibrary() {
  for (const name of [
    'INTERLOCK_DATA_DIR',
    'INTERLOCK_DB',
    'INTERLOCK_SECRET_KEY_FILE',
    'INTERLOCK_CONFIG',
  ]) {
    if (process.env[name] !== undefined)
      throw new Error(`Unset ${name} to update the Mac app’s saved library.`);
  }
  const settings = readDesktopSettings();
  const paths = savedPaths(settings);
  if (readTransfer() || existsSync(incompletePath(identity(location(paths)))))
    throw new Error(
      'Finish the library transfer in Interlock before updating.',
    );
  const database = paths.database.path;
  const databaseId = identity(database);
  if (settings.libraryIdentity && databaseId !== settings.libraryIdentity)
    throw new Error(
      'The saved library has been replaced. Reopen it in Interlock first.',
    );
  const lock = lstatSync(database + '.lock', { throwIfNoEntry: false });
  if (lock && (!lock.isFile() || lock.nlink !== 1))
    throw new Error('Unexpected database lock file.');
  return { settings, paths, databaseId };
}

function checkSchema(
  database: string,
  target: number,
  allowMigration: boolean,
) {
  if (!Number.isSafeInteger(target) || target < 1)
    throw new Error('Unknown target app schema.');
  // Never instantiate Store here. Opening a store would migrate the live library.
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    const history = db
      .prepare('SELECT version FROM migrations ORDER BY version')
      .all();
    if (
      !history.length ||
      history.some((row, index) => row.version !== index + 1)
    )
      throw new Error('Invalid library migration history.');
    const schema = history.length;
    if (schema > target)
      throw new Error(
        `Library schema ${schema} is newer than the target app supports (${target}).`,
      );
    if (schema < target && !allowMigration)
      throw new Error(
        `Opening this library would migrate schema ${schema} to ${target}. Review the upgrade before retrying with --allow-migration.`,
      );
    const { runs, busy } = restartBlockers(db);
    if (runs || busy)
      throw new Error('Finish outstanding work in Interlock before updating.');
    return schema;
  } finally {
    db.close();
  }
}

/** Advisory check while the app is still open. Repeat under lock at activation. */
export function preflightLibrary(
  targetSchema: number,
  allowMigration = false,
): Library {
  const { paths } = selectedLibrary();
  const database = paths.database.path;
  return {
    database,
    schema: checkSchema(database, targetSchema, allowMigration),
  };
}

/** Hold the engine's normal lock through backup and the synchronous bundle switch. */
export function prepareLibrary({
  backupDir,
  targetSchema,
  allowMigration = false,
  activate,
}: {
  backupDir: string;
  targetSchema: number;
  allowMigration?: boolean;
  activate?: (library: Library) => void;
}): Library {
  if (!isAbsolute(backupDir))
    throw new Error('Expected an absolute backup directory.');
  const { paths, settings, databaseId } = selectedLibrary();
  const database = paths.database.path;
  const release = lockDatabase(database);
  try {
    // Validate SQLite, migration history, token and vault before trusting any data.
    validateExisting(paths, false);
    const schema = checkSchema(database, targetSchema, allowMigration);
    createBackup(paths, backupDir);
    if (existsSync(desktopSettingsPath()))
      copyRegularFile(
        desktopSettingsPath(),
        join(backupDir, 'desktop-settings.json'),
      );
    validateExisting(
      resolveDataPaths({ env: {}, desktopDirectory: backupDir }),
      false,
    );
    const selected = selectedLibrary();
    if (
      selected.databaseId !== databaseId ||
      JSON.stringify(selected.settings) !== JSON.stringify(settings)
    )
      throw new Error('The selected library changed during backup.');
    const library = { database, schema };
    activate?.(library);
    return library;
  } finally {
    release();
  }
}
