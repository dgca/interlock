import { execFileSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { verifyApp } from './signature.mjs';

function buildEnvironment(team) {
  const env = { ...process.env };
  // Use the matching local keychain identity, even from a release shell.
  for (const key of Object.keys(env)) {
    if (/^(APPLE_|CSC_|GH_TOKEN$|GITHUB_TOKEN$)/.test(key)) delete env[key];
  }
  return { ...env, APPLE_TEAM_ID: team, CSC_NAME: team };
}

export async function buildLocal({ repo, output, ref }) {
  if (lstatSync(output, { throwIfNoEntry: false }))
    throw new Error('Build output already exists.');
  const { team } = verifyApp('/Applications/Interlock.app');
  const git = (...args) =>
    execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
  if (!ref) git('fetch', 'origin', 'refs/heads/main:refs/remotes/origin/main');
  const commit = git(
    'rev-parse',
    '--verify',
    '--end-of-options',
    `${ref || 'refs/remotes/origin/main'}^{commit}`,
  );
  // Keep the temporary checkout and output on one volume for atomic staging.
  const temp = mkdtempSync(join(dirname(output), '.build-'));
  const cwd = join(temp, 'source');
  const env = buildEnvironment(team);
  const pnpm = (...args) =>
    execFileSync('pnpm', args, { cwd, env, stdio: 'inherit' });
  try {
    git('worktree', 'add', '--detach', cwd, commit);
    const desktop = join(cwd, 'packages/desktop');
    const main = readFileSync(join(desktop, 'src/main.ts'), 'utf8');
    if (!main.includes('localSuffix.test(VERSION)'))
      throw new Error('This revision lacks the local build updater guard.');
    const manifest = join(cwd, 'package.json');
    const pkg = JSON.parse(readFileSync(manifest, 'utf8'));
    if (!/^\d+\.\d+\.\d+$/.test(pkg.version))
      throw new Error('Expected a numeric Interlock release version.');
    const version = `${pkg.version}-local.g${commit.slice(0, 12)}`;
    writeFileSync(
      manifest,
      JSON.stringify({ ...pkg, version }, null, 2) + '\n',
    );
    pnpm('install', '--frozen-lockfile');
    pnpm('build');
    pnpm('--filter', '@interlock/desktop', 'build');
    pnpm(
      '--filter',
      '@interlock/desktop',
      'exec',
      'electron-builder',
      '--mac',
      '--dir',
      '--arm64',
      '-c',
      'electron-builder.mjs',
      '--publish',
      'never',
    );
    const app = join(desktop, 'release/mac-arm64/Interlock.app');
    const signed = verifyApp(app, {
      requireRunFolderHelpers: existsSync(
        join(cwd, 'packages/runtime/native/run-fs.c'),
      ),
    });
    if (signed.team !== team || signed.version !== version)
      throw new Error('Unexpected signing team or version in the local build.');
    renameSync(app, output);
    return { commit, version };
  } finally {
    if (lstatSync(cwd, { throwIfNoEntry: false }))
      git('worktree', 'remove', '--force', cwd);
    rmSync(temp, { recursive: true, force: true });
  }
}
