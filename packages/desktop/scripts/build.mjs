import { execFileSync } from 'node:child_process';
import { compile } from '../../../scripts/run-helpers.mjs';
import { build } from 'esbuild';
import { chmod, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

const desktopRoot = resolve(import.meta.dirname, '..');
const distDir = resolve(desktopRoot, 'dist');
const binInterlock = resolve(desktopRoot, 'bin/interlock');

await mkdir(distDir, { recursive: true });

await build({
  entryPoints: [resolve(desktopRoot, 'src/main.ts')],
  outfile: resolve(distDir, 'main.js'),
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  external: ['electron'],
  define: {
    INTERLOCK_SIGNING_TEAM: JSON.stringify(process.env.APPLE_TEAM_ID ?? ''),
  },
  banner: {
    js: "import { createRequire as interlockCreateRequire } from 'node:module'; const require = interlockCreateRequire(import.meta.url);",
  },
});

await build({
  entryPoints: ['preload', 'cliPreload', 'quitPreload'].map((name) =>
    resolve(desktopRoot, 'src', name + '.ts'),
  ),
  outdir: distDir,
  outExtension: { '.js': '.cjs' },
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'cjs',
  external: ['electron'],
});

try {
  await chmod(binInterlock, 0o755);
} catch {
  // Ignore chmod error if already executable or unavailable
}

if (process.platform === 'darwin') {
  compile(distDir);
  compile(distDir, true);
  const helper = resolve(distDir, 'interlock-link');
  execFileSync('/usr/bin/clang', [
    '-Wall',
    '-Werror',
    '-arch',
    'arm64',
    '-arch',
    'x86_64',
    '-O2',
    resolve(desktopRoot, 'native/interlock-link.c'),
    '-o',
    helper,
  ]);
  if (
    execFileSync('/usr/bin/lipo', ['-archs', helper], { encoding: 'utf8' })
      .trim()
      .split(/\s+/)
      .sort()
      .join(' ') !== 'arm64 x86_64'
  )
    throw new Error('Expected a universal CLI helper');
  execFileSync('/usr/bin/codesign', [
    '--force',
    '--sign',
    '-',
    '--identifier',
    'com.typeof.interlock.link',
    helper,
  ]);
}
