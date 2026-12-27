import {
  type BigIntStats,
  closeSync,
  fstatSync,
  openSync,
  readSync,
  accessSync,
  constants,
  existsSync,
  lstatSync,
  readdirSync,
  realpathSync,
  readFileSync,
  statSync,
} from 'node:fs';
import { dirname, relative, isAbsolute, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import {
  resolveDataPaths,
  interlockConfigDir,
  type DataPaths,
} from '@interlock/core/dataPaths';
import { readApiToken } from '@interlock/core/apiToken';
import { inspectLibrary } from '@interlock/storage';
import { loadOperatorConfig } from '@interlock/server/start';
import type { FolderChoice } from '@interlock/core/desktop';
import { desktopSettingsPath, type DesktopSettings } from './settings.js';

export function incompletePath(folderId: string) {
  return (
    desktopSettingsPath() +
    '.incomplete-' +
    createHash('sha256').update(folderId).digest('hex')
  );
}

export function reviewDigest(selection: Selection) {
  return createHash('sha256').update(JSON.stringify(selection)).digest('hex');
}

// macOS can assign a different device number to the same volume after a remount.
// Compare devices during an open read, but never persist that mount number.
function stableIdentity(stat: BigIntStats) {
  return [stat.ino, stat.birthtimeNs].join(':');
}

export function identity(path: string) {
  const stat = lstatSync(path, { bigint: true });
  if (stat.isSymbolicLink())
    throw new Error('Choose a folder without symbolic links.');
  return stableIdentity(stat);
}
export function fingerprint(path: string) {
  const info = lstatSync(path);
  if (!info.isFile() || info.nlink !== 1 || info.uid !== process.getuid?.())
    throw new Error('Expected a private regular file at ' + path);
  const fd = openSync(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const before = fstatSync(fd, { bigint: true });
    const hash = createHash('sha256');
    const buffer = Buffer.allocUnsafe(128 * 1024);
    let count: number;
    while ((count = readSync(fd, buffer, 0, buffer.length, null)) > 0)
      hash.update(buffer.subarray(0, count));
    const after = lstatSync(path, { bigint: true });
    if (
      !before.isFile() ||
      before.dev !== after.dev ||
      before.ino !== after.ino ||
      before.ctimeNs !== after.ctimeNs
    )
      throw new Error('File changed during verification: ' + path);
    return [
      stableIdentity(before),
      before.uid,
      before.mode,
      hash.digest('hex'),
    ].join(':');
  } finally {
    closeSync(fd);
  }
}
export function location(paths: DataPaths) {
  return paths.dataDir ?? dirname(resolve(paths.database.path));
}
export function override() {
  return process.env.INTERLOCK_DATA_DIR !== undefined
    ? 'INTERLOCK_DATA_DIR'
    : process.env.INTERLOCK_DB !== undefined
      ? 'INTERLOCK_DB'
      : undefined;
}
export function savedPaths(settings: DesktopSettings) {
  return resolveDataPaths({ desktopDirectory: settings.dataDirectory });
}
export function validateSaved(paths: DataPaths, settings: DesktopSettings) {
  if (override() || (!settings.dataDirectory && !settings.libraryIdentity))
    return;
  if (
    settings.libraryIdentity &&
    identity(paths.database.path) !== settings.libraryIdentity
  )
    throw new Error(
      'The saved database has been replaced. Select the library again to confirm it.',
    );
  validateExisting(paths, false);
}
export function validateExisting(paths: DataPaths, current = true) {
  const db = paths.database.path;
  for (const path of [
    db,
    db + '.lock',
    db + '-wal',
    db + '-shm',
    db + '-journal',
    paths.token.path,
    paths.keysDir.path,
    paths.configFile.path,
    paths.spool.path,
    paths.runs.path,
    paths.workspaces.path,
    paths.trialRoot,
    paths.logRoot,
  ]) {
    try {
      identity(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  for (const folder of [
    paths.spool.path,
    paths.keysDir.path,
    paths.logRoot,
    paths.runs.path,
    paths.workspaces.path,
    paths.trialRoot,
  ]) {
    if (existsSync(folder) && !lstatSync(folder).isDirectory())
      throw new Error('Expected a directory at ' + folder);
  }
  if (!lstatSync(db).isFile() || lstatSync(db).nlink !== 1)
    throw new Error('The selected database is unavailable.');
  accessSync(db, constants.W_OK | constants.R_OK);
  if (!readApiToken(paths.token.path, {}))
    throw new Error(
      'Restore the original private API token at ' + paths.token.path,
    );
  const result = inspectLibrary(paths, current);
  if (result.blockers?.runs || result.blockers?.busy)
    throw new Error(
      'Finish outstanding work in the selected library before reopening it.',
    );
  return result;
}
function operator(paths: DataPaths) {
  return loadOperatorConfig(paths, { hostname: '127.0.0.1', publicUrl: null });
}
export function policy(
  paths: DataPaths,
  roots: string[],
  config = operator(paths),
) {
  const effective = config.allowedRoots.controlledByConfig
    ? config.allowedRoots.value
    : [...config.allowedRoots.value, ...roots];
  return {
    requireToken: config.requireToken.value,
    enforceMinimalScriptEnv: config.enforceMinimalScriptEnv.value,
    requireAgentScriptApproval: config.requireAgentScriptApproval.value,
    blockPrivateFetch: config.blockPrivateFetch.value,
    allowedRoots: [...new Set(effective)].sort(),
    syncDir: config.syncDir.value,
  };
}
export function emptyConfig(paths: DataPaths, roots: string[]) {
  const settings = operator(paths);
  if (
    process.env.INTERLOCK_SYNC_DIR ||
    (process.env.INTERLOCK_CONFIG && settings.syncDir.value)
  )
    throw new Error(
      'Disable the workflow sync override before starting empty.',
    );
  if (process.env.INTERLOCK_CONFIG) {
    if (
      !settings.allowedRoots.controlledByConfig &&
      roots.some((root) => !settings.allowedRoots.value.includes(root))
    )
      throw new Error(
        'Set allowedRoots in INTERLOCK_CONFIG before starting empty.',
      );
    return;
  }
  const original = settings.configFile.found
    ? (JSON.parse(readFileSync(paths.configFile.path, 'utf8')) as Record<
        string,
        unknown
      >)
    : {};
  delete original.syncDir;
  if (roots.length && !original.allowedRoots) original.allowedRoots = roots;
  return original;
}
export interface Selection extends FolderChoice {
  paths: DataPaths;
  folderId: string;
  databaseId?: string;
  signature: string;
}
function inside(path: string, root: string) {
  const part = relative(root, path);
  return (
    !part || (part !== '..' && !part.startsWith('../') && !isAbsolute(part))
  );
}
export function selectFolder(
  raw: string,
  source?: DataPaths,
  roots: string[] = [],
): Selection {
  if (override())
    throw new Error('Unset ' + override() + ' to change the data location.');
  if (!isAbsolute(raw) || !lstatSync(raw).isDirectory())
    throw new Error('Choose a local folder.');
  const path = realpathSync(raw);
  accessSync(path, constants.R_OK | constants.W_OK | constants.X_OK);
  const stat = statSync(path);
  if (stat.uid !== process.getuid?.() || stat.mode & 0o022)
    throw new Error('Choose a folder you own that others cannot write to.');
  const legacy = resolveDataPaths();
  const legacyRoot = location(legacy);
  const settingsRoot = interlockConfigDir();
  for (const root of [
    settingsRoot,
    ...(source
      ? [
          location(source),
          source.keysDir.path,
          source.spool.path,
          source.token.path,
          source.keyFile?.path,
          source.configFile.path,
        ]
      : []),
  ]) {
    if (!root) continue;
    const absolute = existsSync(root) ? realpathSync(root) : resolve(root);
    if (inside(path, absolute) || inside(absolute, path))
      throw new Error(
        'Choose a folder separate from the current library and app settings.',
      );
  }
  if (existsSync(incompletePath(identity(path))))
    throw new Error(
      'A previous transfer left unverified files here, possibly including credentials. Inspect them and choose another folder.',
    );
  const names = readdirSync(path);
  const existing = names.includes('interlock.db');
  const paths =
    existing &&
    existsSync(legacyRoot) &&
    !lstatSync(legacyRoot).isSymbolicLink() &&
    realpathSync(legacyRoot) === path &&
    !names.includes('keys')
      ? legacy
      : resolveDataPaths({ desktopDirectory: path });
  let notice: string | undefined;
  let emptyBlocked: string | undefined;
  let signature = '';
  if (existing) {
    if (names.some((name) => name.startsWith('.interlock-transfer-')))
      throw new Error('This folder contains an unfinished transfer.');
    const info = validateExisting(paths);
    const selected = policy(paths, info.roots);
    const before = source ? policy(source, roots) : undefined;
    const changes = Object.entries(selected).filter(
      ([name, value]) =>
        JSON.stringify(before?.[name as keyof typeof selected]) !==
        JSON.stringify(value),
    );
    notice = changes
      .map(
        ([name, value]) =>
          name +
          ' → ' +
          (Array.isArray(value)
            ? value.join(', ') || 'unrestricted'
            : typeof value === 'boolean'
              ? value
                ? 'on'
                : 'off'
              : (value ?? 'off')),
      )
      .join(' · ');
    signature = JSON.stringify([
      selected,
      fingerprint(paths.token.path),
      info.vaultId,
    ]);
  } else {
    if (!source)
      throw new Error(
        'Choose a folder containing an existing Interlock library.',
      );
    if (
      names.some((name) =>
        /^(interlock\.db($|[.-])|keys$|script-spool$|config\.json$|logs$|runs$|workspaces$|evaluation-trials$|\.interlock-transfer)/i.test(
          name,
        ),
      )
    )
      throw new Error(
        'This folder contains Interlock files but no complete library. Choose a new subfolder or another folder.',
      );
    try {
      signature = JSON.stringify(emptyConfig(source, roots)) ?? '';
    } catch (error) {
      emptyBlocked = String(error);
    }
  }
  return {
    path,
    existing,
    paths,
    notice,
    emptyBlocked,
    folderId: identity(path),
    databaseId: existing ? identity(paths.database.path) : undefined,
    signature,
  };
}
