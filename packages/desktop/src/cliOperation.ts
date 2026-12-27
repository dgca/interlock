import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join } from 'node:path';
import type { CliPaths, LinkOperation } from './cliInstall.js';

type Runner = (
  file: string,
  args: string[],
  options: { env: NodeJS.ProcessEnv },
) => Promise<{ stdout: string; stderr: string }>;
const execute = promisify(execFile);
const env = { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'C' };
const unavailable =
  'The CLI helper is unavailable or untrusted. Check the Interlock app and try again.';

function quote(value: string) {
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

// Never run a writable bundle path as root. Verify the private copy against
// the signed application's team and the exact helper reviewed before prompting.
function signingRequirement(team: string) {
  if (!/^[A-Z0-9]{10}$/.test(team)) throw new Error(unavailable);
  return (
    '=anchor apple generic and certificate leaf[subject.OU] = "' + team + '"'
  );
}

function helperRequirement(team: string) {
  // A leading '=' tells codesign to parse a literal requirement, not a file.
  const identifier =
    '(identifier "com.typeof.interlock.link" or identifier "interlock-link")';
  return (team ? signingRequirement(team) + ' and ' : '=') + identifier;
}

async function elevated(
  helper: string,
  args: string[],
  run: Runner,
  team: string,
) {
  const bundle = join(helper, '../../../..');
  const requirement = signingRequirement(team);
  await run(
    '/usr/bin/codesign',
    [
      '--verify',
      '--strict',
      '-R',
      requirement + ' and identifier "com.typeof.interlock"',
      bundle,
    ],
    { env },
  );
  const { stdout } = await run('/usr/bin/shasum', ['-a', '256', helper], {
    env,
  });
  const hash = stdout.match(/^[a-f0-9]{64}/)?.[0];
  if (!hash) throw new Error(unavailable);
  const script = [
    'set -eu',
    'd=$(/usr/bin/mktemp -d /private/var/tmp/interlock.XXXXXXXX)',
    'trap \'/bin/rm -f "$d/helper"; /bin/rmdir "$d"\' EXIT',
    '/usr/bin/install -m 500 ' + quote(helper) + ' "$d/helper"',
    '/usr/bin/codesign --verify --strict -R ' +
      quote(helperRequirement(team)) +
      ' "$d/helper"',
    'test "$(/usr/bin/shasum -a 256 "$d/helper" | /usr/bin/cut -c1-64)" = ' +
      hash,
    '/usr/bin/env -i PATH=/usr/bin:/bin "$d/helper" ' +
      args.map(quote).join(' ') +
      ' || exit 0',
  ].join('\n');
  try {
    return (
      await run(
        '/usr/bin/osascript',
        [
          '-e',
          'on run argv',
          '-e',
          'do shell script (item 1 of argv) with administrator privileges',
          '-e',
          'end run',
          '--',
          script,
        ],
        { env },
      )
    ).stdout;
  } catch (e) {
    const detail = String((e as { stderr?: string }).stderr ?? e);
    if (detail.includes('(-128)'))
      throw new Error('Authorization cancelled. The link was left unchanged.', {
        cause: e,
      });
    if (/-6000[5-7]|denied|not authorized/i.test(detail))
      throw new Error(
        'Authorization denied. Check your administrator permissions.',
        { cause: e },
      );
    throw new Error(
      'The administrator operation failed. Check the link again.',
      { cause: e },
    );
  }
}

export function nativeOperation(
  paths: CliPaths,
  helper: string,
  run: Runner = execute,
  team = '',
): LinkOperation {
  return async ({ parent, key, status }, action, admin) => {
    const args = [
      action,
      parent,
      key,
      status.destination ?? '',
      paths.launcher,
      paths.receipts,
    ];
    let output: string;
    try {
      const verify = ['--verify', '--strict'];
      verify.push('-R', helperRequirement(team));
      await run('/usr/bin/codesign', [...verify, helper], { env });
    } catch (cause) {
      throw new Error(unavailable, { cause });
    }
    if (admin) output = await elevated(helper, args, run, team);
    else {
      try {
        output = (await run(helper, args, { env })).stdout;
      } catch (e) {
        const result = e as { stdout?: string };
        if (!result.stdout) throw new Error(unavailable, { cause: e });
        output = result.stdout;
      }
    }
    const value = output.trim();
    if (value === 'permission' && !admin)
      throw Object.assign(new Error('Permission required.'), {
        code: 'NEEDS_ADMIN',
      });
    const committed = /^committed (missing|[0-9-]+)$/.exec(value);
    if (committed) return committed[1];
    if (value === 'changed')
      throw new Error(
        'The link or folder changed. Check again before continuing.',
      );
    if (value === 'recovery')
      throw new Error(
        'The previous entry was kept in the staging folder. Check again to review its location.',
      );
    if (value === 'launcher')
      throw new Error(
        'The bundled launcher cannot run. Check the app location.',
      );
    throw new Error(
      'Could not change the link. Check the folder and its permissions.',
    );
  };
}
