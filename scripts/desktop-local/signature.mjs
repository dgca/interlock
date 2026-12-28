import { execFileSync, spawnSync } from 'node:child_process';
import { accessSync, constants, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { localSuffix } from '../../packages/desktop/src/localVersion.ts';

const codesign = '/usr/bin/codesign';
const read = (program, args) =>
  execFileSync(program, args, { encoding: 'utf8' }).trim();

export function verifyApp(app, { requireRunFolderHelpers = false } = {}) {
  if (!lstatSync(app).isDirectory()) throw new Error('Expected an app bundle.');
  const info = spawnSync(codesign, ['-dv', '--verbose=4', app], {
    encoding: 'utf8',
  });
  const team = info.stderr?.match(/^TeamIdentifier=([A-Z0-9]{10})$/m)?.[1];
  if (info.status !== 0 || !team) throw new Error('Missing app signing team.');

  // Match the Developer ID Application chain and team on both executables.
  const signer =
    '=anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6]' +
    ' and certificate leaf[field.1.2.840.113635.100.6.1.13]' +
    ` and certificate leaf[subject.OU] = "${team}" and `;
  const verify = (path, requirement) =>
    execFileSync(codesign, [
      '--verify',
      '--strict',
      '--deep',
      '-R',
      signer + requirement,
      path,
    ]);
  verify(app, 'identifier "com.typeof.interlock"');
  const contents = join(app, 'Contents');
  const version = read('/usr/bin/plutil', [
    '-extract',
    'CFBundleShortVersionString',
    'raw',
    join(contents, 'Info.plist'),
  ]);
  const launcher = join(contents, 'Resources/bin/interlock');
  accessSync(launcher, constants.X_OK);
  const helper = join(contents, 'Resources/bin/interlock-link');
  // 0.3.9 introduced the native helper. Older releases can be the initial install.
  if (!/^0\.3\.[0-8]$/.test(version)) {
    accessSync(helper, constants.X_OK);
    verify(
      helper,
      '(identifier "com.typeof.interlock.link" or identifier "interlock-link")',
    );
    const slices = read('/usr/bin/lipo', ['-archs', helper])
      .split(/\s+/)
      .sort();
    if (slices.join(' ') !== 'arm64 x86_64')
      throw new Error('The CLI helper must support both Mac architectures.');
  }
  const folderHelpers = ['interlock-run-fs', 'interlock-open-run'];
  const release = version.replace(localSuffix, '');
  // Local builds on the 0.3.9 base exist on both sides of the run folder change.
  // The outer signature has already been verified. If either helper is present,
  // both must be present and pass their individual signature and slice checks.
  if (
    requireRunFolderHelpers ||
    !/^0\.3\.[0-9]$/.test(release) ||
    folderHelpers.some((name) =>
      lstatSync(join(contents, 'Resources/bin', name), {
        throwIfNoEntry: false,
      }),
    )
  )
    for (const name of folderHelpers) {
      const path = join(contents, 'Resources/bin', name);
      accessSync(path, constants.X_OK);
      verify(
        path,
        '(identifier "com.typeof.' + name + '" or identifier "' + name + '")',
      );
      if (
        read('/usr/bin/lipo', ['-archs', path])
          .split(/\s+/)
          .sort()
          .join(' ') !== 'arm64 x86_64'
      )
        throw Error('Missing helper slice');
    }
  return { version, team };
}
