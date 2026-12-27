import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  copyFileSync,
  readFileSync,
  writeFileSync,
  chmodSync,
} from 'node:fs';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
const source = resolve(
  import.meta.dirname,
  '../packages/runtime/native/run-fs.c',
);
const platform =
  process.platform === 'darwin' ? 'darwin' : 'linux-' + process.arch;
export function compile(dir, open = false) {
  mkdirSync(dir, { recursive: true });
  const name = open ? 'interlock-open-run' : 'interlock-run-fs';
  const output = join(dir, name);
  const mac = process.platform === 'darwin';
  execFileSync(mac ? '/usr/bin/clang' : 'cc', [
    '-Wall',
    '-Werror',
    '-O2',
    ...(mac ? ['-arch', 'x86_64', '-arch', 'arm64'] : ['-static']),
    ...(open
      ? ['-DOPEN_RUN', '-x', 'objective-c', '-framework', 'AppKit']
      : []),
    source,
    '-o',
    output,
  ]);
  if (mac)
    execFileSync('/usr/bin/codesign', [
      '--force',
      '--sign',
      '-',
      '--identifier',
      'com.typeof.' + name,
      output,
    ]);
}
const hash = (file) =>
  createHash('sha256').update(readFileSync(file)).digest('hex');
export function bundle() {
  const stage = process.env.INTERLOCK_NATIVE_STAGE;
  if (!stage) {
    if (process.env.INTERLOCK_REQUIRE_TESTED_NATIVE === '1')
      throw Error('Missing tested native staging directory');
    compile('dist/native/' + platform);
    return;
  }
  const manifest = {};
  for (const arch of ['darwin', 'linux-x64', 'linux-arm64']) {
    const file = join(stage, arch, 'interlock-run-fs');
    const digest = hash(file);
    if (readFileSync(file + '.sha256', 'utf8') !== digest)
      throw Error('Invalid run helper checksum');
    const dir = 'dist/native/' + arch;
    mkdirSync(dir, { recursive: true });
    copyFileSync(file, join(dir, 'interlock-run-fs'));
    chmodSync(join(dir, 'interlock-run-fs'), 0o755);
    manifest[arch] = digest;
  }
  const tested = join(stage, 'manifest.json');
  if (
    (process.env.INTERLOCK_REQUIRE_TESTED_NATIVE === '1' ||
      existsSync(tested)) &&
    readFileSync(tested, 'utf8') !== JSON.stringify(manifest)
  )
    throw Error('Native manifest differs from tested archive');
  writeFileSync('dist/native/manifest.json', JSON.stringify(manifest));
}
if (process.argv[2] === 'stage') {
  const dir = 'native-stage/' + platform;
  compile(dir);
  writeFileSync(
    dir + '/interlock-run-fs.sha256',
    hash(dir + '/interlock-run-fs'),
  );
}
