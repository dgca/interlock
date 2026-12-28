import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tools = vi.hoisted(() => ({
  exec: vi.fn<(command: string, args: string[]) => string>(),
  spawn: vi.fn(),
}));
vi.mock('node:child_process', () => ({
  execFileSync: tools.exec,
  spawnSync: tools.spawn,
}));

const modulePath = '../scripts/desktop-local/signature.mjs';
const { verifyApp } = (await import(modulePath)) as {
  verifyApp: (
    app: string,
    options?: { requireRunFolderHelpers?: boolean },
  ) => { version: string; team: string };
};

const localVersion = '0.3.9-local.g243242ebe1ef';
const folderHelperNames = ['interlock-run-fs', 'interlock-open-run'];
let app: string;
let bin: string;
let version: string;

function addExecutable(name: string) {
  writeFileSync(join(bin, name), '', { mode: 0o700 });
}

beforeEach(() => {
  app = mkdtempSync(join(tmpdir(), 'interlock-signatures-'));
  bin = join(app, 'Contents/Resources/bin');
  mkdirSync(bin, { recursive: true });
  addExecutable('interlock');
  addExecutable('interlock-link');
  version = localVersion;
  tools.spawn.mockReset().mockReturnValue({
    status: 0,
    stderr: 'TeamIdentifier=TEAMABCDE1\n',
  });
  tools.exec.mockReset().mockImplementation((command) => {
    if (command === '/usr/bin/plutil') return version;
    if (command === '/usr/bin/lipo') return 'x86_64 arm64';
    return '';
  });
});
afterEach(() => rmSync(app, { recursive: true, force: true }));

it('verifies an installed or saved 0.3.9 local build that predates run folders', () => {
  expect(verifyApp(app)).toEqual({
    version: localVersion,
    team: 'TEAMABCDE1',
  });
  for (const path of [app, join(bin, 'interlock-link')])
    expect(tools.exec).toHaveBeenCalledWith(
      '/usr/bin/codesign',
      expect.arrayContaining(['--verify', '--strict', '--deep', '-R', path]),
    );
});

it('requires both run folder helpers for a new local build even before the release bump', () => {
  expect(() => verifyApp(app, { requireRunFolderHelpers: true })).toThrow(
    'interlock-run-fs',
  );
  addExecutable('interlock-run-fs');
  expect(() => verifyApp(app, { requireRunFolderHelpers: true })).toThrow(
    'interlock-open-run',
  );
  addExecutable('interlock-open-run');
  expect(verifyApp(app, { requireRunFolderHelpers: true }).version).toBe(
    localVersion,
  );
});

it('verifies both helper signatures and slices when a 0.3.9 bundle has run folders', () => {
  addExecutable('interlock-run-fs');
  expect(() => verifyApp(app)).toThrow('interlock-open-run');
  addExecutable('interlock-open-run');
  expect(verifyApp(app).version).toBe(localVersion);
  for (const name of folderHelperNames) {
    const path = join(bin, name);
    expect(tools.exec).toHaveBeenCalledWith(
      '/usr/bin/codesign',
      expect.arrayContaining([
        '--verify',
        '--strict',
        '--deep',
        '-R',
        expect.stringContaining('identifier "com.typeof.' + name + '"'),
        path,
      ]),
    );
    expect(tools.exec).toHaveBeenCalledWith('/usr/bin/lipo', ['-archs', path], {
      encoding: 'utf8',
    });
  }
});

it('requires both helpers on newer releases and rejects a missing architecture', () => {
  version = '0.3.10';
  expect(() => verifyApp(app)).toThrow('interlock-run-fs');
  for (const name of folderHelperNames) addExecutable(name);
  tools.exec.mockImplementation((command, args) => {
    if (command === '/usr/bin/plutil') return version;
    if (command === '/usr/bin/lipo')
      return args[1].endsWith('interlock-open-run') ? 'arm64' : 'arm64 x86_64';
    return '';
  });
  expect(() => verifyApp(app)).toThrow('Missing helper slice');
});
