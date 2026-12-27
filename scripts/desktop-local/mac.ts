import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';

const host = '127.0.0.1';
const executable = (app: string) => join(app, 'Contents/MacOS/Interlock');
const launcher = (app: string) => join(app, 'Contents/Resources/bin/interlock');

async function healthy(port: number) {
  try {
    const response = await fetch(`http://${host}:${port}/health`, {
      redirect: 'error',
      signal: AbortSignal.timeout(750),
    });
    return response.ok && (await response.json()).ok === true;
  } catch {
    return false;
  }
}

// The original release may be older than the checkout. Measure the schema
// the actual signed CLI creates, without opening a copy of the user's data.
export async function probeBundle(app: string, version: string) {
  const server = createServer();
  server.listen(0, host);
  await once(server, 'listening');
  const address = server.address();
  server.close();
  if (!address || typeof address === 'string') throw new Error('Missing port.');
  const port = address.port;
  const dir = mkdtempSync(join(tmpdir(), 'interlock-probe-'));
  const env = {
    HOME: dir,
    CFFIXED_USER_HOME: dir,
    INTERLOCK_DATA_DIR: dir,
    PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
  };
  try {
    const cli = launcher(app);
    if (
      execFileSync(cli, ['--version'], {
        env,
        cwd: dir,
        encoding: 'utf8',
        timeout: 10000,
      }).trim() !== version
    )
      throw new Error('The bundled CLI version does not match the app.');
    const child = spawn(cli, ['--port', String(port), '--host', host], {
      env,
      cwd: dir,
      stdio: 'ignore',
    });
    const done = once(child, 'close').catch(() => {});
    try {
      const dbPath = join(dir, 'interlock.db');
      for (let i = 0; i < 100; i++) {
        if (!child.pid || child.exitCode !== null || child.signalCode) break;
        if ((await healthy(port)) && ownsEngine(child.pid, port, dbPath)) {
          const db = new DatabaseSync(dbPath, { readOnly: true });
          try {
            const schema = Number(
              db.prepare('SELECT max(version) AS version FROM migrations').get()
                ?.version,
            );
            if (Number.isSafeInteger(schema) && schema > 0) return schema;
          } finally {
            db.close();
          }
          break;
        }
        await delay(150);
      }
      throw new Error('Bundled engine failed its isolated startup check.');
    } finally {
      if (child.pid && child.exitCode === null && !child.signalCode)
        child.kill();
      await done;
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function runningPid(app: string) {
  const lines = execFileSync('/bin/ps', ['-axww', '-o', 'pid=,comm='], {
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
  })
    .trim()
    .split('\n');
  if (
    lines.some(
      (line) =>
        line.endsWith('/Contents/MacOS/Interlock') &&
        !line.endsWith(' ' + executable(app)),
    )
  )
    throw new Error(
      'Another Interlock app is running. Quit it normally before switching.',
    );
  const matches = lines
    .map((line) => line.trim().match(/^(\d+)\s+(.+)$/))
    .filter((m) => m?.[2] === executable(app));
  if (matches.length > 1)
    throw new Error('More than one Interlock process is running.');
  return matches.length ? Number(matches[0]![1]) : undefined;
}

function ownsEngine(pid: number, port: number, database: string) {
  const owns = (...args: string[]) =>
    spawnSync(
      '/usr/sbin/lsof',
      ['-nP', '-a', '-p', String(pid), '-t', ...args],
      { encoding: 'utf8', timeout: 3000 },
    ).stdout?.trim() === String(pid);
  return owns('-iTCP:' + port, '-sTCP:LISTEN') && owns(database + '.lock');
}

export async function checkRunning(
  app: string,
  port: number,
  database: string,
) {
  const pid = runningPid(app);
  if (!pid || !ownsEngine(pid, port, database) || !(await healthy(port)))
    throw new Error(
      'This build is installed, but its engine is not running with the selected library. Open the app and check the library before retrying.',
    );
}

export function requireStopped(app: string, port: number) {
  if (runningPid(app))
    throw new Error(
      'Interlock is still running. Quit it normally before retrying.',
    );
  const listener = spawnSync(
    '/usr/sbin/lsof',
    ['-nP', '-t', '-iTCP:' + port, '-sTCP:LISTEN'],
    { encoding: 'utf8', timeout: 3000 },
  );
  if (listener.status !== 1 || listener.stderr || listener.stdout)
    throw new Error(
      `Cannot verify port ${port} is free. Stop any separate engine before switching.`,
    );
}

export async function stopLocal(
  app: string,
  port: number,
  database: string,
  local: boolean,
) {
  const pid = runningPid(app);
  if (!pid) return false;
  if (!local)
    throw new Error(
      'Save edits and quit the official app normally when idle. Retry the requested switch. For an update, run pnpm desktop:local activate.',
    );
  if (!ownsEngine(pid, port, database))
    throw new Error(
      'The running app does not own the expected engine and library.',
    );
  execFileSync(executable(app), ['--interlock-local-quit'], {
    stdio: 'ignore',
    timeout: 8000,
    env: { HOME: process.env.HOME, PATH: '/usr/bin:/bin:/usr/sbin:/sbin' },
  });
  for (let i = 0; i < 40; i++) {
    if (!runningPid(app)) return true;
    await delay(200);
  }
  throw new Error(
    'Interlock stayed open. Save edits, close dialogs and wait for active work before retrying.',
  );
}

export async function launchApp(app: string, port: number, database: string) {
  execFileSync(
    '/usr/bin/open',
    [
      '-n',
      app,
      '--env',
      'SHELL=' + (process.env.SHELL || '/bin/zsh'),
      '--args',
      '--interlock-local-library=' + database,
    ],
    { timeout: 10000 },
  );
  for (let i = 0; i < 80; i++) {
    if (await healthy(port)) {
      const pid = runningPid(app);
      if (pid && ownsEngine(pid, port, database)) return;
    }
    await delay(250);
  }
  throw new Error(
    'Could not confirm that the new app owns the expected engine and library. Inspect the app before attempting rollback.',
  );
}

export function prepareSwap(dir: string) {
  const tool = join(dir, 'swap');
  execFileSync('/usr/bin/clang', [
    join(import.meta.dirname, 'swap.c'),
    '-o',
    tool,
  ]);
  return (a: string, b: string) => execFileSync(tool, [a, b]);
}
