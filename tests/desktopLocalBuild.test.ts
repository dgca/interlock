import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const fake = vi.hoisted(() => ({
  command:
    vi.fn<
      (
        program: string,
        args: string[],
        options: { cwd: string; env: NodeJS.ProcessEnv },
      ) => string
    >(),
  verify: vi.fn(),
}));
vi.mock('node:child_process', () => ({ execFileSync: fake.command }));
vi.mock('../scripts/desktop-local/signature.mjs', () => ({
  verifyApp: fake.verify,
}));
const modulePath = '../scripts/desktop-local/build.mjs';
const { buildLocal } = (await import(modulePath)) as {
  buildLocal: (opts: {
    repo: string;
    output: string;
    ref?: string;
  }) => Promise<{ commit: string; version: string }>;
};

const commit = 'abcdef1234'.repeat(4);
const version = '0.3.9-local.gabcdef1234ab';
let repo: string;
let output: string;
let checkout: string;
let hasRunFolderSource: boolean;

beforeEach(() => {
  hasRunFolderSource = true;
  repo = mkdtempSync(join(tmpdir(), 'local build '));
  output = join(repo, 'Interlock.app');
  copyFileSync('packages/desktop/src/main.ts', join(repo, 'main.ts'));
  fake.verify.mockReset().mockReturnValue({ team: 'SAME', version });
  fake.command.mockReset().mockImplementation((bin, args, { cwd }) => {
    if (bin === 'git') {
      if (args[0] === 'rev-parse') return commit;
      if (args[1] === 'add') {
        checkout = args[3];
        const dir = join(checkout, 'packages/desktop/src');
        mkdirSync(dir, { recursive: true });
        copyFileSync(join(repo, 'main.ts'), join(dir, 'main.ts'));
        writeFileSync(join(checkout, 'package.json'), '{"version":"0.3.9"}');
        if (hasRunFolderSource) {
          const native = join(checkout, 'packages/runtime/native');
          mkdirSync(native, { recursive: true });
          writeFileSync(join(native, 'run-fs.c'), '');
        }
      }
    } else {
      expect(bin).toBe('pnpm');
      expect(cwd).toBe(checkout);
      expect(readFileSync(join(cwd, 'package.json'), 'utf8')).toContain(
        version,
      );
      if (args.includes('electron-builder'))
        mkdirSync(
          join(cwd, 'packages/desktop/release/mac-arm64/Interlock.app'),
          {
            recursive: true,
          },
        );
    }
    return '';
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(repo, { recursive: true, force: true });
});

it('builds an unpacked local version from the fetched commit without release credentials', async () => {
  vi.stubEnv('APPLE_APP_SPECIFIC_PASSWORD', 'fixture');
  vi.stubEnv('CSC_LINK', 'fixture');
  await expect(buildLocal({ repo, output })).resolves.toEqual({
    commit,
    version,
  });
  const calls = fake.command.mock.calls;
  expect(calls[0][1]).toContain('fetch');
  expect(calls[1][1]).toContain('refs/remotes/origin/main^{commit}');
  expect(calls[2][1]).toEqual([
    'worktree',
    'add',
    '--detach',
    checkout,
    commit,
  ]);
  expect(calls[3][1]).toEqual(['install', '--frozen-lockfile']);
  const [, packaging, { env }] = calls.at(-2)!;
  expect(packaging).toEqual(
    expect.arrayContaining(['--mac', '--dir', '--arm64', '--publish', 'never']),
  );
  expect(env.APPLE_TEAM_ID).toBe('SAME');
  expect(env.CSC_NAME).toBe('SAME');
  expect(env.APPLE_APP_SPECIFIC_PASSWORD).toBeUndefined();
  expect(env.CSC_LINK).toBeUndefined();
  expect(fake.verify).toHaveBeenNthCalledWith(1, '/Applications/Interlock.app');
  expect(fake.verify).toHaveBeenLastCalledWith(
    join(checkout, 'packages/desktop/release/mac-arm64/Interlock.app'),
    { requireRunFolderHelpers: true },
  );
  expect(readdirSync(repo)).toEqual(['Interlock.app', 'main.ts']);
});

it('can still stage a trusted revision that predates run folders', async () => {
  hasRunFolderSource = false;
  await buildLocal({ repo, output, ref: '243242ebe1ef' });
  expect(fake.verify).toHaveBeenLastCalledWith(
    join(checkout, 'packages/desktop/release/mac-arm64/Interlock.app'),
    { requireRunFolderHelpers: false },
  );
});

it('refuses a revision without local updater support and cleans up the checkout', async () => {
  writeFileSync(join(repo, 'main.ts'), '');
  await expect(buildLocal({ repo, output, ref: 'HEAD' })).rejects.toThrow(
    'updater guard',
  );
  expect(fake.command.mock.calls[0][1]).toContain('HEAD^{commit}');
  expect(fake.command.mock.lastCall?.[1]).toEqual([
    'worktree',
    'remove',
    '--force',
    checkout,
  ]);
  expect(readdirSync(repo)).toEqual(['main.ts']);
});

it('refuses to stage a bundle signed by another team', async () => {
  fake.verify.mockReturnValueOnce({ team: 'OTHER', version: '0.3.8' });
  await expect(buildLocal({ repo, output })).rejects.toThrow('signing team');
  expect(readdirSync(repo)).toEqual(['main.ts']);
});
