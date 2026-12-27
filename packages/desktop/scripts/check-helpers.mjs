import { execFileSync } from 'node:child_process';
import { accessSync, constants, existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const output = resolve(import.meta.dirname, '../release');
const expected = new Set(['arm64', 'x86_64']);
const archs = (file) =>
  execFileSync('/usr/bin/lipo', ['-archs', file], { encoding: 'utf8' })
    .trim()
    .split(/\s+/)
    .sort()
    .join(' ');
for (const dir of readdirSync(output)) {
  const app = join(output, dir, 'Interlock.app/Contents');
  const main = join(app, 'MacOS/Interlock');
  if (!existsSync(main)) continue;
  const arch = archs(main);
  if (!expected.delete(arch))
    throw new Error('Unexpected or duplicate architecture: ' + arch);
  const helper = join(app, 'Resources/bin/interlock-link');
  accessSync(helper, constants.X_OK);
  const slices = archs(helper);
  if (slices !== 'arm64 x86_64')
    throw new Error('Invalid helper slices: ' + slices);
  const args = ['--verify', '--strict'];
  let requirement = '=';
  if (process.argv.includes('--release')) {
    const team = process.env.APPLE_TEAM_ID ?? '';
    if (!/^[A-Z0-9]{10}$/.test(team))
      throw new Error('Missing Apple signing team');
    const signer =
      '=anchor apple generic and certificate leaf[subject.OU] = "' + team + '"';
    execFileSync('/usr/bin/codesign', [
      ...args,
      '-R',
      signer + ' and identifier "com.typeof.interlock"',
      join(app, '..'),
    ]);
    requirement = signer + ' and ';
  }
  execFileSync('/usr/bin/codesign', [
    ...args,
    '-R',
    requirement +
      '(identifier "com.typeof.interlock.link" or identifier "interlock-link")',
    helper,
  ]);
  for (const name of ['interlock-run-fs', 'interlock-open-run']) {
    const path = join(app, 'Resources/bin', name);
    accessSync(path, constants.X_OK);
    if (archs(path) !== 'arm64 x86_64') throw Error('Missing helper slice');
    execFileSync('/usr/bin/codesign', [
      ...args,
      '-R',
      requirement +
        '(identifier "com.typeof.' +
        name +
        '" or identifier "' +
        name +
        '")',
      path,
    ]);
  }
  console.log(arch, helper, slices, 'signature verified');
}
if (expected.size)
  throw new Error('Missing app for ' + [...expected].join(', '));
