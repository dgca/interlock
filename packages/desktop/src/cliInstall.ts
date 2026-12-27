import {
  accessSync,
  constants,
  lstatSync,
  readFileSync,
  readlinkSync,
  statSync,
} from 'node:fs';
import { dirname, join, resolve, isAbsolute } from 'node:path';
import type { CliStatus, CliReview, CliAction } from '@interlock/core/desktop';
import { interlockConfigDir } from '@interlock/core/dataPaths';

export interface ResolveBundledCliOptions {
  isPackaged?: boolean;
  resourcesPath?: string;
  moduleDir?: string;
}

export function resolveBundledCliWrapper(
  options?: ResolveBundledCliOptions,
): string {
  const isPackaged =
    options?.isPackaged ??
    (typeof process !== 'undefined' &&
      (process as unknown as { resourcesPath?: string }).resourcesPath !==
        undefined);

  if (isPackaged) {
    const resourcesPath =
      options?.resourcesPath ??
      (process as unknown as { resourcesPath: string }).resourcesPath;
    return join(resourcesPath, 'bin', 'interlock');
  }

  const moduleDir = options?.moduleDir ?? resolve(import.meta.dirname, '..');
  return join(moduleDir, 'bin', 'interlock');
}

export const cliTarget = '/usr/local/bin/interlock';
export const adminReceipts = '/private/var/db/com.typeof.interlock.cli';
export interface CliPaths {
  target: string;
  launcher: string;
  receipts: string;
  systemReceipts: string;
}
export function cliPaths(launcher: string): CliPaths {
  return {
    target: cliTarget,
    launcher,
    receipts: join(interlockConfigDir(), 'cli-links'),
    systemReceipts: adminReceipts,
  };
}

function metadata(path: string) {
  return lstatSync(path, { bigint: true, throwIfNoEntry: false });
}
function identity(s: NonNullable<ReturnType<typeof metadata>>) {
  return [s.dev, s.ino, s.birthtimeNs].join('-');
}
function executable(path: string) {
  try {
    if (!statSync(path, { throwIfNoEntry: false })?.isFile()) return false;
    accessSync(path, constants.X_OK);
    return true;
  } catch (e) {
    if (
      ['ENOENT', 'ENOTDIR', 'EACCES', 'ELOOP'].includes(
        (e as NodeJS.ErrnoException).code ?? '',
      )
    )
      return false;
    throw e;
  }
}
function receipt(
  dir: string,
  owner: bigint,
  key: string,
  target: string,
  destination: string,
) {
  const folder = metadata(dir);
  if (
    !folder?.isDirectory() ||
    folder.uid !== owner ||
    (folder.mode & 0o022n) !== 0n
  )
    return false;
  const file = join(dir, key);
  const info = metadata(file);
  const value = target + '\n' + destination;
  return (
    info?.isFile() &&
    info.uid === owner &&
    (info.mode & 0o022n) === 0n &&
    info.size === BigInt(Buffer.byteLength(value)) &&
    readFileSync(file, 'utf8') === value
  );
}

export interface LinkSnapshot {
  status: CliStatus;
  parent: string;
  key: string;
}
export function inspectLink(paths: CliPaths): LinkSnapshot {
  const { target, launcher } = paths;
  const folder = dirname(target);
  let parent = 'missing';
  for (let path = folder; path !== '/'; path = dirname(path)) {
    const info = metadata(path);
    if (info && !info.isDirectory())
      throw new Error('Cannot use the redirected or invalid folder ' + path);
    if (info && (info.mode & 0o1002n) === 0o002n)
      throw new Error('Cannot use the world-writable folder ' + path);
    if (path === folder && info) parent = identity(info);
  }
  const info = metadata(target);
  const status: CliStatus = {
    target,
    launcher,
    state: info ? 'conflict' : 'absent',
  };
  const key = info ? identity(info) : 'missing';
  const user = BigInt(process.getuid!());
  for (const uid of [user, 0n]) {
    const stage = join(folder, '.interlock-link-' + uid);
    if (metadata(stage)) status.recovery = stage;
  }
  if (!metadata(launcher)?.isFile() || !executable(launcher))
    status.unavailable =
      'The bundled launcher is missing or cannot run. Check the app location.';
  if (info?.isSymbolicLink()) {
    const raw = readlinkSync(target);
    status.destination = raw;
    status.entry = 'symbolic link';
    const direct =
      raw === launcher ||
      (!isAbsolute(raw) &&
        join(folder, raw) === launcher &&
        !raw.split('/').includes('..'));
    if (direct && !status.unavailable) status.state = 'installed';
    else if (
      isAbsolute(raw) &&
      !metadata(raw) &&
      ((info.uid === user && receipt(paths.receipts, user, key, target, raw)) ||
        (info.uid === 0n &&
          receipt(paths.systemReceipts, 0n, key, target, raw)))
    )
      status.state = 'broken';
  } else if (info) status.entry = info.isDirectory() ? 'directory' : 'file';
  return { parent, key, status };
}

export function diagnosePath(
  path: string | undefined,
  target: string,
): CliReview['path'] {
  if (path === undefined) return;
  const entries = path.split(':');
  if (entries.some((dir) => !isAbsolute(dir))) return;
  const candidates = entries.map((dir) => join(dir, 'interlock'));
  const result: NonNullable<CliReview['path']> = {
    missing: !candidates.includes(target),
  };
  try {
    for (const file of candidates) {
      if (file === target) result.predicted ??= target;
      if (executable(file)) {
        result.first = file;
        result.predicted ??= file;
        break;
      }
    }
    return result;
  } catch {
    return;
  }
}

export type LinkOperation = (
  review: LinkSnapshot,
  action: CliAction,
  admin: boolean,
) => Promise<string>;
const changed = 'The link or folder changed. Check again before continuing.';
export class CliManager {
  private generation = 0;
  private review?: { id: string; snapshot: LinkSnapshot };
  busy = false;
  constructor(
    private paths: CliPaths,
    private operation: LinkOperation,
    private loginPath: string | undefined,
    private probePath: () => Promise<string | undefined>,
  ) {}
  status() {
    return inspectLink(this.paths).status;
  }
  async inspect(refresh = false): Promise<CliReview> {
    if (this.busy) throw new Error('A change is in progress.');
    this.invalidate();
    if (refresh) {
      const generation = this.generation;
      this.loginPath = undefined;
      const path = await this.probePath();
      // Another inspection or a closed window supersedes both PATH and review.
      if (generation !== this.generation) throw new Error(changed);
      this.loginPath = path;
    }
    const snapshot = inspectLink(this.paths);
    const id = crypto.randomUUID();
    this.review = { id, snapshot };
    return {
      ...snapshot.status,
      id,
      path: diagnosePath(this.loginPath, this.paths.target),
    };
  }
  invalidate() {
    this.generation++;
    this.review = undefined;
  }
  async apply(id: string, action: CliAction) {
    const review = this.review;
    if (this.busy || !review || id !== review.id) throw new Error(changed);
    this.invalidate();
    const { snapshot } = review;
    const { status } = snapshot;
    const verify = () => {
      const next = inspectLink(this.paths);
      if (
        snapshot.key !== next.key ||
        snapshot.parent !== next.parent ||
        next.status.destination !== status.destination ||
        next.status.state !== status.state ||
        next.status.recovery
      )
        throw new Error(changed);
      if (action !== 'remove' && next.status.unavailable)
        throw new Error(next.status.unavailable);
    };
    verify();
    if (action === 'install' && status.state === 'installed')
      return 'The link is already installed.';
    if (!(
      (action === 'install' && status.state === 'absent') ||
      (action === 'repair' && status.state === 'broken') ||
      (action === 'remove' &&
        (status.state === 'installed' || status.state === 'broken'))
    ))
      throw new Error(changed);
    this.busy = true;
    try {
      let key: string;
      try {
        key = await this.operation(snapshot, action, false);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'NEEDS_ADMIN')
          throw error;
        verify();
        key = await this.operation(snapshot, action, true);
      }
      const current = inspectLink(this.paths);
      if (
        current.key !== key ||
        current.status.state !== (action === 'remove' ? 'absent' : 'installed')
      )
        throw new Error('Could not confirm the change. Check again.');
      return action === 'remove'
        ? 'Removed the app link.'
        : action === 'install'
          ? 'Installed the app link.'
          : 'Repaired the app link.';
    } finally {
      this.busy = false;
    }
  }
}
