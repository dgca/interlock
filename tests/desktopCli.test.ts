import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import {
  CliManager,
  diagnosePath,
  inspectLink,
  type LinkOperation,
} from '../packages/desktop/src/cliInstall';
import { resolveLoginShellEnv } from '../packages/desktop/src/shellEnv';
import { nativeOperation } from '../packages/desktop/src/cliOperation';

let root: string;
afterEach(() => rmSync(root, { recursive: true, force: true }));
function fixture() {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'cli-test-')));
  const bin = join(root, 'bin');
  mkdirSync(bin);
  const target = join(bin, 'interlock');
  const launcher = join(root, "$app's launcher");
  writeFileSync(launcher, '#!/bin/sh\nexit 7\n', { mode: 0o755 });
  const paths = {
    target,
    launcher,
    receipts: join(root, 'receipts'),
    systemReceipts: join(root, 'system'),
  };
  mkdirSync(paths.receipts, { mode: 0o700 });
  const current = () => inspectLink(paths);
  const write: LinkOperation = (snapshot, action) => {
    if (current().key !== snapshot.key) throw new Error('changed');
    if (action !== 'install') unlinkSync(target);
    if (action !== 'remove') {
      symlinkSync(paths.launcher, target);
      writeFileSync(
        join(paths.receipts, current().key),
        target + '\n' + paths.launcher,
      );
    }
    return Promise.resolve(current().key);
  };
  const manager = (op = write) => new CliManager(paths, op, () => bin);
  return { bin, target, launcher, paths, current, write, manager };
}
it('preserves existing installers, repairs a recorded move, and forgets old approvals', async () => {
  const { manager, paths, target, launcher, current } = fixture();
  const op = vi.fn<LinkOperation>(() =>
    Promise.reject(new Error('unexpected write')),
  );
  symlinkSync(launcher, target);
  const legacy = manager(op);
  expect(legacy.status().state).toBe('installed');
  await legacy.apply(legacy.inspect().id, 'install');
  expect(op).not.toHaveBeenCalled();
  unlinkSync(target);
  const m = manager();
  const id = m.inspect().id;
  await m.apply(id, 'install');
  await expect(m.apply(id, 'remove')).rejects.toThrow('changed');
  paths.launcher = join(root, 'new launcher');
  renameSync(launcher, paths.launcher);
  expect(manager().status().state).toBe('broken');
  await m.apply(m.inspect().id, 'repair');
  expect(readlinkSync(target)).toBe(paths.launcher);
  await m.apply(m.inspect().id, 'remove');
  expect(current().status.state).toBe('absent');
  expect(readFileSync(paths.launcher, 'utf8')).toContain('exit 7');
});
it('protects files, directories, foreign and dangling links, and rejects a stale or malformed receipt', async () => {
  const { manager, paths, target, launcher, current } = fixture();
  const m = manager();
  for (const entry of [
    () => mkdirSync(target),
    () => writeFileSync(target, 'other'),
    () => symlinkSync('unknown', target),
    () =>
      symlinkSync(launcher + '.app/Contents/Resources/bin/interlock', target),
  ]) {
    entry();
    expect(m.status().state).toBe('conflict');
    for (const action of ['install', 'repair', 'remove'] as const)
      await expect(m.apply(m.inspect().id, action)).rejects.toThrow();
    if (lstatSync(target).isDirectory()) rmdirSync(target);
    else unlinkSync(target);
  }
  symlinkSync(launcher + '-gone', target);
  writeFileSync(join(paths.receipts, current().key), target + '\nforged');
  expect(m.status().state).toBe('conflict');
  chmodSync(launcher, 0o600);
  unlinkSync(target);
  await expect(m.apply(m.inspect().id, 'install')).rejects.toThrow(
    'cannot run',
  );
});
it('detects an earlier or later executable before fallback augments PATH, without running it', () => {
  const { bin, target } = fixture();
  const fnm = join(root, 'fnm');
  mkdirSync(fnm);
  const other = join(fnm, 'interlock');
  writeFileSync(other, '#!/bin/sh\ntouch "' + target + '"', { mode: 0o755 });
  let observed: string | undefined;
  const resolved = resolveLoginShellEnv({
    platform: 'darwin',
    env: {},
    runShell: () =>
      '__INTERLOCK_ENV_START__PATH=' + fnm + '\0__INTERLOCK_ENV_END__',
    observePath: (value) => {
      observed = value;
    },
  });
  expect(resolved.PATH).toContain('/usr/local/bin');
  expect(diagnosePath(observed, target)).toEqual({
    missing: true,
    first: other,
    predicted: other,
  });
  expect(diagnosePath(undefined, target)).toBeUndefined();
  expect(diagnosePath(bin + ':' + fnm, target)).toEqual({
    missing: false,
    first: other,
    predicted: target,
  });
  expect(diagnosePath(fnm + ':' + bin, target)?.predicted).toBe(other);
  expect(diagnosePath(bin, target)?.first).toBeUndefined();
});
it.each(['parent', 'entry', 'same destination'])(
  'rejects a changed %s before elevation',
  async (kind) => {
    const { manager, bin, target, launcher } = fixture();
    symlinkSync(launcher, target);
    const op = vi.fn<LinkOperation>(() => {
      if (kind === 'parent') {
        renameSync(bin, bin + 'old');
        mkdirSync(bin);
      } else renameSync(target, target + 'old');
      if (kind === 'entry') writeFileSync(target, 'foreign');
      else symlinkSync(launcher, target);
      return Promise.reject(
        Object.assign(new Error('permission'), { code: 'NEEDS_ADMIN' }),
      );
    });
    const m = manager(op);
    await expect(m.apply(m.inspect().id, 'remove')).rejects.toThrow('changed');
    expect(op).toHaveBeenCalledTimes(1);
    if (kind === 'entry') expect(readFileSync(target, 'utf8')).toBe('foreign');
    else expect(readlinkSync(target)).toBe(launcher);
  },
);
it('preserves a competing command during authorization and refuses to reapply after failure', async () => {
  const { manager, write, target } = fixture();
  const op = vi.fn<LinkOperation>(async (snapshot, action, admin) => {
    if (!admin)
      throw Object.assign(new Error('permission'), { code: 'NEEDS_ADMIN' });
    writeFileSync(target, 'npm');
    return write(snapshot, action, admin);
  });
  const m = manager(op);
  const { id } = m.inspect();
  await expect(m.apply(id, 'install')).rejects.toThrow('changed');
  await expect(m.apply(id, 'install')).rejects.toThrow('changed');
  expect(op).toHaveBeenCalledTimes(2);
  expect(readFileSync(target, 'utf8')).toBe('npm');
});
it('preserves both names on rollback collision and suppresses concurrent and stale actions', async () => {
  const { manager, target, launcher, bin } = fixture();
  symlinkSync(launcher, target);
  const stage = join(bin, '.interlock-link-' + process.getuid!());
  const op = vi.fn<LinkOperation>(async () => {
    mkdirSync(stage);
    renameSync(target, join(stage, 'link'));
    writeFileSync(target, 'other');
    await Promise.resolve();
    throw new Error('recovery');
  });
  const m = manager(op);
  const { id } = m.inspect();
  const pending = m.apply(id, 'remove');
  await expect(m.apply(id, 'remove')).rejects.toThrow();
  await expect(pending).rejects.toThrow('recovery');
  expect(op).toHaveBeenCalledOnce();
  expect(manager().status().recovery).toBe(stage);
  expect(readlinkSync(join(stage, 'link'))).toBe(launcher);
  expect(readFileSync(target, 'utf8')).toBe('other');
});
it('rechecks after a lost reply or a helper that reports success without writing', async () => {
  const { manager, write, paths } = fixture();
  const missing = manager(nativeOperation(paths, join(root, 'missing')));
  await expect(missing.apply(missing.inspect().id, 'install')).rejects.toThrow(
    'unavailable',
  );
  const noop = manager(() => Promise.resolve('missing'));
  await expect(noop.apply(noop.inspect().id, 'install')).rejects.toThrow(
    'confirm',
  );
  const uncertain = manager(async (...args) => {
    await write(...args);
    throw new Error('lost reply');
  });
  await expect(
    uncertain.apply(uncertain.inspect().id, 'install'),
  ).rejects.toThrow('lost reply');
  expect(manager().status().state).toBe('installed');
});

it.each([
  ['User cancelled. (-128)', 'cancelled'],
  ['Not authorized (-60005)', 'denied'],
  ['I/O failure', 'operation failed'],
])(
  'keeps the original on authorization error %s and requires fresh confirmation',
  async (stderr, reason) => {
    const { manager, paths, launcher, target } = fixture();
    symlinkSync(launcher, target);
    const helper = join(
      root,
      'Interlock.app/Contents/Resources/bin/interlock-link',
    );
    const run = vi.fn((file: string, args: string[]) => {
      if (file === helper)
        return Promise.reject(
          Object.assign(new Error('failed'), { stdout: 'permission' }),
        );
      if (file === '/usr/bin/osascript') {
        const script = args.at(-1)!;
        expect(script).toContain('=anchor apple generic');
        expect(script).toContain('ABCDEFGHIJ');
        expect(script).toContain("app'\\''s launcher");
        expect(script.indexOf('codesign --verify')).toBeLessThan(
          script.indexOf('/usr/bin/env -i'),
        );
        return Promise.reject(
          Object.assign(new Error('osascript'), { stderr }),
        );
      }
      return Promise.resolve({
        stdout: 'a'.repeat(64),
        stderr: 'TeamIdentifier=ABCDEFGHIJ',
      });
    });
    const m = manager(nativeOperation(paths, helper, run, 'ABCDEFGHIJ'));
    const review = m.inspect();
    await expect(m.apply(review.id, 'remove')).rejects.toThrow(reason);
    await expect(m.apply(review.id, 'remove')).rejects.toThrow('changed');
    expect(readlinkSync(target)).toBe(launcher);
    expect(manager().status().state).toBe('installed');
    expect(
      run.mock.calls.filter(([path]) => path === '/usr/bin/osascript'),
    ).toHaveLength(1);
  },
);
it('rejects a helper that fails signature verification without executing or elevating it', async () => {
  const { paths, manager } = fixture();
  const run = vi.fn(() => Promise.reject(new Error('untrusted')));
  const m = manager(nativeOperation(paths, '/fixture/helper', run));
  await expect(m.apply(m.inspect().id, 'install')).rejects.toThrow('untrusted');
  expect(run).toHaveBeenCalledOnce();
  expect(m.status().state).toBe('absent');
});

it('never requests administrator access for a build without a pinned signing team', async () => {
  const { manager, paths } = fixture();
  const run = vi.fn((file: string) =>
    file === '/usr/bin/codesign'
      ? Promise.resolve({ stdout: '', stderr: 'TeamIdentifier=UNTRUSTED1' })
      : Promise.reject(
          Object.assign(new Error('permission'), { stdout: 'permission' }),
        ),
  );
  const m = manager(nativeOperation(paths, '/fixture/helper', run));
  await expect(m.apply(m.inspect().id, 'install')).rejects.toThrow('untrusted');
  expect(run.mock.calls.flat()).not.toContain('/usr/bin/osascript');
  expect(m.status().state).toBe('absent');
});

it('blocks unsafe parents and launcher substitution before writing, then inspects from scratch', async () => {
  const { manager, bin, launcher, target } = fixture();
  const m = manager();
  const review = m.inspect();
  chmodSync(bin, 0o777);
  expect(() => m.inspect()).toThrow('world-writable');
  chmodSync(bin, 0o755);
  await expect(m.apply(review.id, 'install')).rejects.toThrow('changed');
  const next = m.inspect();
  renameSync(launcher, launcher + '.old');
  symlinkSync(launcher + '.old', launcher);
  await expect(m.apply(next.id, 'install')).rejects.toThrow('cannot run');
  expect(m.status().state).toBe('absent');
  unlinkSync(launcher);
  renameSync(launcher + '.old', launcher);
  await m.apply(m.inspect().id, 'install');
  expect(readlinkSync(target)).toBe(launcher);
});

it.each(['repair', 'remove'] as const)(
  'rejects a same-text replacement during authorization for %s',
  async (action) => {
    const { manager, paths, target, launcher, write } = fixture();
    const initial = manager();
    await initial.apply(initial.inspect().id, 'install');
    if (action === 'repair') {
      paths.launcher += '.moved';
      renameSync(launcher, paths.launcher);
    }
    const m = manager(async (snapshot, operation, admin) => {
      if (!admin)
        throw Object.assign(new Error('permission'), { code: 'NEEDS_ADMIN' });
      renameSync(target, target + '.original');
      symlinkSync(launcher, target);
      return write(snapshot, operation, admin);
    });
    await expect(m.apply(m.inspect().id, action)).rejects.toThrow('changed');
    expect(readlinkSync(target)).toBe(launcher);
    expect(readlinkSync(target + '.original')).toBe(launcher);
    expect(manager().status().state).toBe(
      action === 'repair' ? 'conflict' : 'installed',
    );
  },
);

it('accepts an authorized install only after verifying the resulting identity', async () => {
  const { paths, manager, current, target, launcher, write } = fixture();
  const helper = join(
    root,
    'Interlock.app/Contents/Resources/bin/interlock-link',
  );
  const run = vi.fn(async (file: string, args: string[]) => {
    if (file === helper)
      throw Object.assign(new Error('permission'), { stdout: 'permission' });
    if (file === '/usr/bin/osascript') {
      const key = await write(current(), 'install', true);
      return { stdout: 'committed ' + key, stderr: '' };
    }
    if (file === '/usr/bin/codesign')
      expect(args.join(' ')).toContain('ABCDEFGHIJ');
    return { stdout: 'a'.repeat(64), stderr: '' };
  });
  const m = manager(nativeOperation(paths, helper, run, 'ABCDEFGHIJ'));
  await expect(m.apply(m.inspect().id, 'install')).resolves.toMatch(
    /Installed/,
  );
  expect(readlinkSync(target)).toBe(launcher);
  expect(manager().status().state).toBe('installed');
  expect(
    run.mock.calls.filter(([path]) => path === '/usr/bin/osascript'),
  ).toHaveLength(1);
});
