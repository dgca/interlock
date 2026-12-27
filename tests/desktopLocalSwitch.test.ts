import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
  cpSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { savedApp, switchApp } from '../scripts/desktop-local/switch';
import {
  launchApp,
  probeBundle,
  requireStopped,
  stopLocal,
} from '../scripts/desktop-local/mac';
import {
  prepareLibrary,
  preflightLibrary,
} from '../scripts/desktop-local/library';

vi.mock('node:child_process', () => ({
  execFileSync: (program: string, [from, to]: string[]) => {
    expect(program).toBe('/usr/bin/ditto');
    cpSync(from, to, { recursive: true });
  },
}));
vi.mock('../scripts/desktop-local/mac', () => ({
  launchApp: vi.fn(),
  probeBundle: vi.fn(),
  requireStopped: vi.fn(),
  stopLocal: vi.fn(),
  prepareSwap: () => (current: string, copy: string) => {
    const temp = copy + '.tmp';
    renameSync(current, temp);
    renameSync(copy, current);
    renameSync(temp, copy);
  },
}));
vi.mock('../scripts/desktop-local/library', () => ({
  preflightLibrary: vi.fn(),
  prepareLibrary: vi.fn(),
  currentSchema: () => 23,
}));

let root: string;
let installed: string;
const version = '0.3.9-local.g123456789abc';
const info = { database: '/saved/interlock.db', schema: 23 };
function bundle(name: string, version: string) {
  const path = join(root, name);
  mkdirSync(path);
  writeFileSync(join(path, 'version'), version);
  return path;
}
function verify(app: string) {
  return { version: readFileSync(join(app, 'version'), 'utf8'), team: 'team' };
}
function activate(source: string) {
  return switchApp({ installed, source, root, verify });
}
beforeEach(() => {
  vi.resetAllMocks();
  root = mkdtempSync(join(tmpdir(), 'local-switch-'));
  installed = bundle('Interlock.app', '0.3.9');
  vi.mocked(preflightLibrary).mockReturnValue(info);
  vi.mocked(probeBundle).mockResolvedValue(23);
  vi.mocked(prepareLibrary).mockImplementation(({ activate }) => {
    activate?.(info);
    return info;
  });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it('retains the original release and previous app independently while keeping the installed path', async () => {
  await activate(bundle('first', version));
  const release = savedApp(root, 'stable')!;
  expect(verify(release).version).toBe('0.3.9');
  expect(verify(installed).version).toBe(version);
  expect(stopLocal).toHaveBeenCalledWith(installed, 4310, info.database, false);
  await activate(bundle('next', '0.3.9-local.gabcdef123456'));
  expect(stopLocal).toHaveBeenLastCalledWith(
    installed,
    4310,
    info.database,
    true,
  );
  expect(savedApp(root, 'stable')).toBe(release);
  expect(verify(savedApp(root, 'rollback')!).version).toBe(version);
  await activate(release);
  expect(verify(installed).version).toBe('0.3.9');
  expect(launchApp).toHaveBeenLastCalledWith(installed, 4310, info.database);
});

it('refuses a newer schema or mismatched team before requesting shutdown', async () => {
  const source = bundle('next', version);
  await expect(
    switchApp({
      installed,
      source,
      root,
      verify: (app) => ({ ...verify(app), team: app }),
    }),
  ).rejects.toThrow('Signing teams');
  vi.mocked(probeBundle).mockResolvedValue(24);
  await expect(activate(source)).rejects.toThrow('checkout');
  expect(stopLocal).not.toHaveBeenCalled();
  expect(prepareLibrary).not.toHaveBeenCalled();
});
it('leaves the running app alone on a refused quit', async () => {
  vi.mocked(stopLocal).mockRejectedValue(new Error('unsaved edits'));
  await expect(activate(bundle('next', version))).rejects.toThrow('unsaved');
  expect(prepareLibrary).not.toHaveBeenCalled();
  expect(launchApp).not.toHaveBeenCalled();
  expect(savedApp(root, 'rollback')).toBeUndefined();
});
it('reopens only the app it stopped on backup failure', async () => {
  vi.mocked(stopLocal).mockResolvedValue(true);
  vi.mocked(prepareLibrary).mockImplementation(() => {
    throw new Error('backup failed');
  });
  await expect(activate(bundle('next', version))).rejects.toThrow(
    'backup failed',
  );
  expect(requireStopped).toHaveBeenCalled();
  expect(launchApp).toHaveBeenCalledOnce();
  expect(verify(installed).version).toBe('0.3.9');
  expect(savedApp(root, 'rollback')).toBeUndefined();
});
it('retains the previous app on health failure without switching back under a live engine', async () => {
  vi.mocked(launchApp).mockRejectedValue(new Error('unhealthy'));
  await expect(activate(bundle('next', version))).rejects.toThrow('unhealthy');
  expect(verify(installed).version).toBe(version);
  expect(existsSync(savedApp(root, 'rollback')!)).toBe(true);
  expect(prepareLibrary).toHaveBeenCalledOnce();
});
