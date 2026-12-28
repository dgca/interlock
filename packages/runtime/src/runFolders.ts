import { randomUUID } from 'node:crypto';
import {
  lstatSync,
  mkdirSync,
  opendirSync,
  realpathSync,
  linkSync,
  rmSync,
  writeFileSync,
  constants,
  openSync,
  closeSync,
  readSync,
  fstatSync,
} from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import {
  InterlockError,
  type Run,
  type RunFolder,
  folderUpdateSchema,
} from '@interlock/core';
import type { Store } from '@interlock/storage';
import { terminal } from './engineHelpers.js';

const registry = 'runFolders',
  pending = 'pendingRunFolders',
  removals = 'removingRunFolders',
  settings = 'runFolderSettings';
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
interface Anchor {
  id: string;
  db: string;
  parent: string;
  root: string;
  library: string;
  path: string;
}
interface Folder {
  id: string;
  generation: string;
  state: 'pending' | 'failed' | 'ready' | 'removing' | 'removed' | 'preserved';
  anchor?: Anchor;
  identity?: string;
  finished?: number;
  settled?: boolean;
  jobs?: string[];
}
interface Policy {
  id: string;
  days: number | null;
  revision: number;
}
const read = (store: Store, id: string) => store.get<Folder>(registry, id);
function requireSafe(test: unknown): asserts test {
  if (!test)
    throw new InterlockError('Run folder identity could not be verified.');
}
function identity(path: string, directory = true) {
  const info = lstatSync(path, { bigint: true });
  requireSafe(directory ? info.isDirectory() : info.isFile());
  return [info.dev, info.ino, info.birthtimeNs].join(':');
}
export function readLabel(path: string) {
  const fd = openSync(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const data = Buffer.alloc(37);
    requireSafe(fstatSync(fd).isFile() && readSync(fd, data, 0, 37, 0) === 36);
    const label = data.subarray(0, 36).toString();
    requireSafe(uuid.test(label));
    return label;
  } finally {
    closeSync(fd);
  }
}
function mark(path: string, label: string) {
  const staged = join(dirname(dirname(path)), '.folder-marker-' + randomUUID());
  writeFileSync(staged, label, { mode: 0o600, flag: 'wx' });
  try {
    try {
      linkSync(staged, path);
    } catch (error) {
      if (
        !['ENOTSUP', 'EOPNOTSUPP', 'EPERM', 'EXDEV'].includes(
          (error as NodeJS.ErrnoException).code ?? '',
        )
      )
        throw error;
      // Some supported library volumes lack hard links.
      writeFileSync(path, label, { mode: 0o600, flag: 'wx' });
    }
  } finally {
    rmSync(staged, { force: true });
  }
}
function location(store: Store) {
  // SQLite follows a selected database alias. Never follow a later retarget.
  const db = identity(realpathSync(store.path), false);
  requireSafe(db === store.databaseIdentity);
  const parent = realpathSync(dirname(store.paths.runs.path));
  return {
    path: join(parent, 'runs'),
    parent: identity(parent),
    db,
  };
}
function checkRoot(store: Store, a: Anchor) {
  const loc = location(store);
  requireSafe(
    a.db === loc.db &&
      loc.parent === a.parent &&
      loc.path === a.path &&
      identity(a.path) === a.root &&
      readLabel(join(a.path, '.interlock-library')) === a.library,
  );
}
function root(store: Store) {
  const loc = location(store);
  const id = loc.db + '@' + resolve(store.paths.runs.path);
  let a = store.get<Anchor>('runFolderRoots', id);
  if (!a) {
    try {
      mkdirSync(loc.path, { mode: 0o700 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    const root = identity(loc.path);
    const marker = join(loc.path, '.interlock-library');
    let library: string;
    try {
      library = readLabel(marker);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      // A crash after mkdir can leave an empty root. Existing files and roots
      // outside the current user's private directory are never adopted.
      const stat = lstatSync(loc.path);
      requireSafe(process.getuid?.() === stat.uid && (stat.mode & 0o077) === 0);
      const entries = opendirSync(loc.path);
      try {
        requireSafe(entries.readSync() === null);
      } finally {
        entries.closeSync();
      }
      requireSafe(identity(loc.path) === root);
      mark(marker, randomUUID());
      library = readLabel(marker);
    }
    a = { ...loc, id, root, library };
    store.put('runFolderRoots', a);
  }
  checkRoot(store, a);
  return a;
}
function verified(store: Store, f: Folder) {
  const a = f.anchor;
  requireSafe(a && uuid.test(f.id) && uuid.test(f.generation) && f.identity);
  checkRoot(store, a);
  const path = join(a.path, f.id);
  requireSafe(
    identity(path) === f.identity &&
      readLabel(join(path, '.interlock-generation')) === f.generation,
  );
  return { path, library: a.library, generation: f.generation, runId: f.id };
}
export function inspectFolder(store: Store, id: string): RunFolder | undefined {
  const f = read(store, id);
  if (!f) return;
  if (f.id === id && f.state === 'removed') return { state: 'removed' };
  try {
    requireSafe(f.id === id && f.state === 'ready');
    return { state: 'available', scope: 'engine-host', ...verified(store, f) };
  } catch {
    return { state: 'unavailable' };
  }
}
export function registerFolder(store: Store, id: string) {
  if (store.path === ':memory:') return;
  requireSafe(uuid.test(id));
  store.put<Folder>(registry, {
    id,
    state: 'pending',
    generation: randomUUID(),
  });
  store.put(pending, { id });
}
export function guardFolder(
  store: Store,
  id: string,
  job: string,
  active: boolean,
) {
  const f = read(store, id);
  if (!f) return;
  const jobs = new Set(f.jobs);
  if (active) jobs.add(job);
  else jobs.delete(job);
  store.put(registry, { ...f, jobs: [...jobs] });
}
export function hasFolderGuard(store: Store, id: string, executionId: string) {
  return read(store, id)?.jobs?.includes(executionId) ?? false;
}
export function retainFolders(
  store: Store,
  ids: Set<string>,
  settled: boolean,
) {
  for (const id of ids) {
    const f = read(store, id);
    if (!f) continue;
    if (f.state === 'removed' || f.state === 'preserved')
      store.remove(registry, id);
    else
      store.put(registry, {
        ...f,
        settled: settled && !f.jobs?.length,
      });
  }
}
function helper() {
  const resources = (process as NodeJS.Process & { resourcesPath?: string })
    .resourcesPath;
  if (resources && process.versions.electron)
    return join(resources, 'bin/interlock-run-fs');
  const dir = import.meta.dirname;
  if (dirname(dir).endsWith('/Contents/Resources'))
    return resolve(dir, '../bin/interlock-run-fs');
  return join(
    dir.endsWith('/runtime/src') ? resolve(dir, '../../../dist') : dir,
    'native',
    process.platform === 'darwin' ? 'darwin' : 'linux-' + process.arch,
    'interlock-run-fs',
  );
}
function native(file: string, args: string[]) {
  const result = spawnSync(file, args, {
    encoding: 'utf8',
    timeout: 3000,
    maxBuffer: 1024,
    env: {},
  });
  requireSafe(result.status === 0);
  return result.stdout.trim();
}
function target(store: Store, f: Folder) {
  const a = f.anchor;
  requireSafe(a && f.identity && uuid.test(f.id) && uuid.test(f.generation));
  checkRoot(store, a);
  return [a.path, a.parent, a.root, f.id, f.identity, f.generation];
}
export class RunFolders {
  constructor(
    private store: Store,
    private now: () => number,
    private safe: (id: string) => boolean,
    private save: (run: Run) => void,
    private failed: (run: Run, error: string) => void,
  ) {}
  pending(id: string) {
    return this.store.path !== ':memory:' && !!this.store.get(pending, id);
  }
  track(run: Run) {
    const f = read(this.store, run.id);
    if (!f) return;
    if (terminal(run.status)) {
      if (f.finished === undefined)
        this.store.put(registry, { ...f, finished: this.now() });
    } else if (f.finished !== undefined) {
      if (f.state === 'removing')
        throw new InterlockError(
          'Run folder cleanup is incomplete. Resume cleanup or keep remaining files in Settings → Execution before retrying.',
        );
      if (
        f.state === 'failed' ||
        f.state === 'removed' ||
        f.state === 'preserved'
      ) {
        if (f.state !== 'failed')
          this.store.put('events', {
            id: randomUUID(),
            runId: run.id,
            at: new Date(this.now()).toISOString(),
            type: 'run.folder_recreated',
            message:
              f.state === 'preserved'
                ? 'Cleanup stopped. This retry requires a new empty folder.'
                : 'The previous run folder was cleaned up. This retry uses an empty folder.',
          });
        registerFolder(this.store, run.id);
      } else
        this.store.put(registry, { ...f, finished: undefined, settled: false });
    }
  }
  prepare() {
    if (this.store.inTransaction || this.store.path === ':memory:')
      return false;
    const page = this.store.documentPage<{ id: string }>(pending, '', 100);
    for (const { id } of page) {
      const f = read(this.store, id);
      const run = this.store.get<Run>('runs', id);
      if (!f || f.id !== id || !run || f.state !== 'pending') {
        this.store.remove(pending, id);
        continue;
      }
      try {
        requireSafe(uuid.test(id) && uuid.test(f.generation));
        const anchor = root(this.store);
        const path = join(anchor.path, id);
        try {
          mkdirSync(path, { mode: 0o700 });
          mark(join(path, '.interlock-generation'), f.generation);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
          // A pending record and its exact marker survive a crash before save.
          requireSafe(
            readLabel(join(path, '.interlock-generation')) === f.generation,
          );
        }
        f.anchor = anchor;
        f.identity = identity(path);
        verified(this.store, f);
        f.state = 'ready';
      } catch {
        f.state = 'failed';
      }
      this.store.transaction(() => {
        this.store.put(registry, f);
        this.store.remove(pending, id);
        if (f.state === 'failed' && !terminal(run.status)) {
          run.status = 'failed';
          run.error =
            'Could not create a private run folder. Check the library location, permissions and conflicting files before retrying.';
          this.save(run);
          this.failed(run, run.error);
        }
      });
    }
    return page.length > 0;
  }
  open(id: string, file: string) {
    const f = read(this.store, id);
    requireSafe(f?.id === id && f.state === 'ready');
    verified(this.store, f);
    requireSafe(native(file, ['open', ...target(this.store, f)]) === 'opened');
  }
  private policy(): Policy {
    return (
      this.store.get<Policy>(settings, 'policy') ?? {
        id: 'policy',
        revision: 0,
        days: null,
      }
    );
  }
  executable(this: void) {
    return helper();
  }
  private available() {
    try {
      return (
        this.store.path !== ':memory:' &&
        native(this.executable(), [
          'probe',
          realpathSync(dirname(this.store.paths.runs.path)),
        ]) === 'interlock-run-fs-v1'
      );
    } catch {
      return false;
    }
  }
  settings() {
    const { days, revision } = this.policy();
    const available = this.available();
    const [item] = this.store.documentPage<{ id: string }>(removals, '', 1);
    const f = item && read(this.store, item.id);
    return {
      days,
      revision,
      available,
      pending:
        f?.state === 'removing'
          ? { runId: f.id, generation: f.generation }
          : null,
      suspended: !available && days !== null,
      reason: available
        ? null
        : 'Cleanup unavailable on this host. Check the installed helper and library filesystem.',
      lastError:
        this.store.get<{ id: string; error?: string }>(settings, 'schedule')
          ?.error ?? null,
    };
  }
  configure(input: unknown) {
    const q = folderUpdateSchema.parse(input);
    if (q.days !== null && (!q.acknowledgeDeletion || !this.available()))
      throw new InterlockError(
        'Timed cleanup requires a supported host and acknowledgement of permanent deletion.',
      );
    this.store.transaction(() => {
      const p = this.policy();
      if (p.revision !== q.expectedRevision)
        throw new InterlockError(
          'Run folder settings changed. Reload before saving.',
        );
      if (q.preserve) {
        const { runId, generation } = q.preserve;
        const f = read(this.store, runId);
        if (
          p.days !== null ||
          q.days !== null ||
          f?.state !== 'removing' ||
          f.id !== runId ||
          f.generation !== generation ||
          !uuid.test(runId) ||
          !uuid.test(generation) ||
          !this.store.get(removals, runId)
        )
          throw new InterlockError(
            'Save Keep folders and reload the pending cleanup before preserving files.',
          );
        // Release only this generation. Never infer removal, move a staged
        // tree back, or adopt files found at the old path on retry.
        this.store.remove(removals, runId);
        if (this.store.get('runs', runId))
          this.store.put(registry, { ...f, state: 'preserved' });
        else this.store.remove(registry, runId);
      }
      this.store.remove(settings, 'activity');
      this.store.put(settings, {
        ...p,
        revision: p.revision + 1,
        days: q.days,
      });
      this.store.remove(settings, 'schedule');
    });
    return this.settings();
  }
  tick() {
    const p = this.policy();
    if (
      p.days === null ||
      !Number.isInteger(p.days) ||
      p.days < 1 ||
      p.days > 36500 ||
      this.store.inTransaction
    )
      return;
    const schedule = this.store.get<{
      id: string;
      next: number;
      cursor: string;
    }>(settings, 'schedule');
    if (schedule && schedule.next > this.now()) return;
    const start = Date.now();
    let continuing = false;
    let cursor = schedule?.cursor ?? '',
      error: string | undefined;
    const page = this.store.documentPage<Folder>(registry, cursor, 20);
    if (!this.available()) error = 'Cleanup unavailable on this host';
    else
      for (const f of page) {
        if (Date.now() - start > 200) break;
        cursor = f.id;
        try {
          if (
            !uuid.test(f.id) ||
            !uuid.test(f.generation) ||
            f.finished === undefined ||
            f.finished < 0 ||
            !Number.isFinite(f.finished) ||
            this.now() - f.finished < p.days * 86400000 ||
            f.jobs?.length ||
            !['ready', 'removing'].includes(f.state)
          )
            continue;
          const run = this.store.get<Run>('runs', f.id);
          if (
            run ? !terminal(run.status) || !this.safe(f.id) : f.settled !== true
          )
            continue;
          const current = this.policy();
          if (current.revision !== p.revision || current.days !== p.days) break;
          requireSafe(read(this.store, f.id)?.generation === f.generation);
          if (f.state === 'ready') {
            verified(this.store, f);
            f.state = 'removing';
            this.store.transaction(() => {
              this.store.put(registry, f);
              this.store.put(removals, { id: f.id });
            });
          }
          // The helper is synchronous and times out after 3 s. A durable
          // intent protects retries, but only active work blocks a restart.
          this.store.put(settings, {
            id: 'activity',
            until: Date.now() + 5000,
          });
          const result = native(this.executable(), [
            'remove',
            ...target(this.store, f),
          ]);
          if (result === 'more') {
            continuing = true;
            continue;
          }
          requireSafe(result === 'removed');
          this.store.transaction(() => {
            this.store.remove(removals, f.id);
            if (run)
              this.store.put(registry, {
                id: f.id,
                generation: f.generation,
                state: 'removed',
                finished: f.finished,
              });
            else this.store.remove(registry, f.id);
          });
        } catch {
          error =
            'Run folder cleanup incomplete. Verify the original library and folder before retrying.';
        }
      }
    if ((page.length < 20 && cursor === page.at(-1)?.id) || !page.length)
      cursor = '';
    if (continuing)
      this.store.put(settings, { id: 'activity', until: Date.now() + 2000 });
    else this.store.remove(settings, 'activity');
    this.store.put(settings, {
      id: 'schedule',
      cursor,
      error,
      next: this.now() + (continuing ? 1000 : 60000),
    });
  }
}
