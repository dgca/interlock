import { execFile } from 'node:child_process';
import { once } from 'node:events';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { resolveDataPaths } from '@interlock/core/dataPaths';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { operatorConfigChecks } from '../packages/runtime/src/startupSettings';
import { developmentConnection } from '../packages/server/src/connection';
import { loadOperatorConfig } from '../packages/server/src/operatorConfig';
import { startServer } from '../packages/server/src/start';

const exec = promisify(execFile);
let root: string;
let dataDir: string;
let config: string;
let server: Awaited<ReturnType<typeof startServer>> | undefined;

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'interlock-hosted-')));
  dataDir = join(root, 'data');
  config = join(root, 'operator.json');
  vi.stubEnv('HOME', root);
  vi.stubEnv('INTERLOCK_DATA_DIR', dataDir);
  for (const name of [
    'INTERLOCK_CONFIG',
    'INTERLOCK_HOST',
    'INTERLOCK_PUBLIC_URL',
    'INTERLOCK_ALLOW_INSECURE_PUBLIC_URL',
    'INTERLOCK_REQUIRE_TOKEN',
    'INTERLOCK_ALLOWED_ROOTS',
    'INTERLOCK_LOG_LEVEL',
    'INTERLOCK_SYNC_DIR',
    'INTERLOCK_DB',
    'INTERLOCK_SECRET_KEY_FILE',
  ])
    vi.stubEnv(name, undefined);
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(async () => {
  try {
    await server?.stop();
    server = undefined;
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  }
});

async function start(options: Partial<Parameters<typeof startServer>[0]> = {}) {
  server = await startServer({
    workdir: root,
    ui: root,
    port: 0,
    connection: developmentConnection(),
    handleSignals: false,
    ...options,
  });
  if (!server.server.listening) await once(server.server, 'listening');
  const address = server.server.address();
  if (!address || typeof address === 'string')
    throw new Error('Missing test listener');
  return { ...server, url: `http://127.0.0.1:${address.port}` };
}

function setConfig(value: unknown) {
  vi.stubEnv('INTERLOCK_CONFIG', config);
  writeFileSync(config, JSON.stringify(value));
}

function runCli(args: string[], env = process.env) {
  return exec(
    process.execPath,
    ['--import', 'tsx', 'packages/cli/src/bin.ts', ...args],
    {
      env,
      timeout: 8000,
    },
  );
}

it('resolves allowInsecurePublicUrl with startup option over env over file over default', () => {
  const get = (env: NodeJS.ProcessEnv = {}, options = {}) =>
    loadOperatorConfig(resolveDataPaths({ home: root, env }), options, env);

  expect(get().allowInsecurePublicUrl).toEqual({
    value: false,
    source: 'default',
  });

  writeFileSync(
    config,
    JSON.stringify({
      publicUrl: 'http://interlock.example.test',
      allowInsecurePublicUrl: true,
    }),
  );
  const withFile = { INTERLOCK_CONFIG: config };
  expect(get(withFile).allowInsecurePublicUrl).toEqual({
    value: true,
    source: 'config file',
    warning: true,
  });

  // Environment false overrides file true and restores the HTTPS rejection.
  expect(() =>
    get({ ...withFile, INTERLOCK_ALLOW_INSECURE_PUBLIC_URL: 'false' }),
  ).toThrow(/publicUrl \(config file\).*allowInsecurePublicUrl/);

  // Environment true overrides file false.
  writeFileSync(
    config,
    JSON.stringify({
      publicUrl: 'http://interlock.example.test',
      allowInsecurePublicUrl: false,
    }),
  );
  expect(
    get({ ...withFile, INTERLOCK_ALLOW_INSECURE_PUBLIC_URL: 'TRUE' })
      .allowInsecurePublicUrl,
  ).toEqual({
    value: true,
    source: 'INTERLOCK_ALLOW_INSECURE_PUBLIC_URL',
    warning: true,
  });

  // Startup option overrides environment variable.
  expect(() =>
    get(
      { ...withFile, INTERLOCK_ALLOW_INSECURE_PUBLIC_URL: '1' },
      { allowInsecurePublicUrl: false },
    ),
  ).toThrow(/publicUrl \(config file\)/);
  expect(
    get(
      { ...withFile, INTERLOCK_ALLOW_INSECURE_PUBLIC_URL: '0' },
      { allowInsecurePublicUrl: true },
    ).allowInsecurePublicUrl,
  ).toEqual({
    value: true,
    source: 'startup option',
    warning: true,
  });
});

it.each([
  { label: 'default install', file: {}, mode: { value: 'local' }, ok: true },
  {
    label: 'IPv6 loopback host',
    file: { host: '::1' },
    mode: { value: 'local' },
    ok: true,
  },
  {
    label: 'IPv4-mapped loopback host',
    file: { host: '::ffff:127.0.0.1' },
    mode: { value: 'local' },
    ok: true,
  },
  {
    label: 'localhost host',
    file: { host: 'localhost' },
    mode: { value: 'local' },
    ok: true,
  },
  {
    label: '0.0.0.0 without publicUrl',
    file: { host: '0.0.0.0' },
    mode: { value: 'hosted', reason: 'non-loopback listener' },
    ok: true,
  },
  {
    label: ':: without publicUrl',
    file: { host: '::' },
    mode: { value: 'hosted', reason: 'non-loopback listener' },
    ok: true,
  },
  {
    label: '::ffff:0.0.0.0 without publicUrl',
    file: { host: '::ffff:0.0.0.0' },
    mode: { value: 'hosted', reason: 'non-loopback listener' },
    ok: true,
  },
  {
    label: 'https publicUrl',
    file: { publicUrl: 'https://interlock.example.test' },
    mode: { value: 'hosted', reason: 'public URL' },
    ok: true,
  },
  {
    label: 'non-loopback host with https publicUrl',
    file: { host: '192.0.2.10', publicUrl: 'https://interlock.example.test' },
    mode: { value: 'hosted', reason: 'non-loopback listener' },
    ok: true,
  },
  {
    label: 'http publicUrl on loopback',
    file: { publicUrl: 'http://localhost:8080' },
    mode: { value: 'local' },
    ok: true,
  },
  {
    label: 'http publicUrl on IPv6 loopback',
    file: { publicUrl: 'http://[::1]:8080' },
    mode: { value: 'local' },
    ok: true,
  },
  {
    label: 'http publicUrl on IPv4-mapped loopback',
    file: { publicUrl: 'http://[::ffff:127.0.0.1]:8080' },
    mode: { value: 'local' },
    ok: true,
  },
  {
    label: 'http publicUrl off loopback',
    file: { publicUrl: 'http://interlock.example.test' },
    mode: { value: 'hosted', reason: 'public URL' },
    ok: false,
    setting: 'publicUrl',
  },
  {
    label: 'specific non-loopback IPv4 host without publicUrl',
    file: { host: '192.0.2.10' },
    mode: { value: 'hosted', reason: 'non-loopback listener' },
    ok: false,
    setting: 'host',
  },
  {
    label: 'specific non-loopback IPv6 host without publicUrl',
    file: { host: '2001:db8::1' },
    mode: { value: 'hosted', reason: 'non-loopback listener' },
    ok: false,
    setting: 'host',
  },
])(
  'derives mode and enforces HTTPS for $label',
  ({ file, mode, ok, setting }) => {
    setConfig(file);
    const paths = resolveDataPaths();
    if (ok) {
      const resolved = loadOperatorConfig(paths, {});
      expect(resolved.mode).toEqual(mode);
      expect(resolved.allowInsecurePublicUrl.warning).toBeUndefined();
      const checks = operatorConfigChecks(resolved);
      expect(checks.find(({ name }) => name === 'mode')).toMatchObject({
        status: 'ok',
        details: mode,
      });
      expect(
        checks.find(({ name }) => name === 'allowInsecurePublicUrl'),
      ).toMatchObject({
        status: 'ok',
        details: { value: false, source: 'default' },
      });
    } else {
      expect(() => loadOperatorConfig(paths, {})).toThrow(
        new RegExp(
          `${setting} \\(config file\\).*without HTTPS.*API token would be sent unencrypted.*https publicUrl.*allowInsecurePublicUrl`,
        ),
      );
      // With allowInsecurePublicUrl: true, the same case resolves in hosted mode with token forced and doctor warning.
      const allowed = loadOperatorConfig(paths, {
        allowInsecurePublicUrl: true,
        requireToken: false,
      });
      expect(allowed.mode).toEqual(mode);
      expect(allowed.requireToken).toMatchObject({ value: true, forced: true });
      expect(allowed.allowInsecurePublicUrl.warning).toBe(true);
      const checks = operatorConfigChecks(allowed);
      const insecureRow = checks.find(
        ({ name }) => name === 'allowInsecurePublicUrl',
      );
      expect(insecureRow).toMatchObject({
        status: 'warn',
        details: { value: true, source: 'startup option' },
      });
      expect(insecureRow?.message).toContain(
        'API token crosses the network unencrypted',
      );
      expect(insecureRow?.remediation).toContain('https publicUrl');
    }
  },
);

it('rejects insecure public URLs through the real CLI before writes and before already-running', async () => {
  const cases = [
    {
      args: ['--port', '45932'],
      env: { INTERLOCK_PUBLIC_URL: 'http://interlock.example.test' },
      setting: 'publicUrl (INTERLOCK_PUBLIC_URL)',
    },
    {
      args: ['--host', '192.0.2.10', '--port', '45932'],
      env: {},
      setting: 'host (--host)',
    },
  ];
  for (const testCase of cases) {
    const failed = runCli(testCase.args, { ...process.env, ...testCase.env });
    await expect(failed).rejects.toHaveProperty('code', 1);
    await expect(failed).rejects.toHaveProperty(
      'stderr',
      expect.stringContaining(testCase.setting),
    );
    await expect(failed).rejects.toHaveProperty(
      'stderr',
      expect.stringMatching(
        /API token would be sent unencrypted.*https publicUrl.*allowInsecurePublicUrl/,
      ),
    );
    expect(existsSync(dataDir)).toBe(false);
  }

  // With a config file inside an existing data directory, no db, token, lock, or log is created.
  mkdirSync(dataDir);
  writeFileSync(
    join(dataDir, 'config.json'),
    JSON.stringify({ host: '192.0.2.10' }),
  );
  const fromFile = runCli(['--port', '45932']);
  await expect(fromFile).rejects.toHaveProperty('code', 1);
  await expect(fromFile).rejects.toHaveProperty(
    'stderr',
    expect.stringContaining('host (config file)'),
  );
  expect(readdirSync(dataDir)).toEqual(['config.json']);

  // Even when a healthy engine is already listening on the port, validation wins.
  rmSync(dataDir, { recursive: true, force: true });
  const running = await start();
  const port = new URL(running.url).port;
  const freshDataDir = join(root, 'fresh-data');
  const blocked = runCli(['--port', port], {
    ...process.env,
    INTERLOCK_DATA_DIR: freshDataDir,
    INTERLOCK_PUBLIC_URL: 'http://interlock.example.test',
  });
  await expect(blocked).rejects.toHaveProperty('code', 1);
  await expect(blocked).rejects.toHaveProperty(
    'stderr',
    expect.stringContaining('publicUrl (INTERLOCK_PUBLIC_URL)'),
  );
  await expect(blocked).rejects.toHaveProperty(
    'stderr',
    expect.not.stringContaining('already running'),
  );
  expect(existsSync(freshDataDir)).toBe(false);
});
