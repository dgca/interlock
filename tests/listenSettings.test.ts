import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { request } from 'node:http';
import { createServer } from 'node:net';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import {
  blankDefinition,
  definitionSchema,
  doctorReportSchema,
} from '@interlock/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createClient } from '@interlock/client';
import { DesktopEngineLifecycle } from '../packages/desktop/src/lifecycle';
import { developmentConnection } from '../packages/server/src/connection';
import { internalEngineUrl, startServer } from '../packages/server/src/start';
import { checkPort } from '../packages/server/src/startup';
import { createApp } from '../packages/server/src/app';
import { canonicalHostHeader } from '../packages/server/src/listenAddress';

const exec = promisify(execFile);
let root: string;
let dataDir: string;
let config: string;
let server: Awaited<ReturnType<typeof startServer>> | undefined;

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'interlock-operator-')));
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
    await stop();
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  }
});

async function stop() {
  await server?.stop();
  server = undefined;
}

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

/** Runs a Script that reports its INTERLOCK_URL and whether the engine answers there. */
async function scriptUrl(engine: Awaited<ReturnType<typeof start>>['engine']) {
  const workflow = engine.create(
    'Check internal URL',
    '',
    definitionSchema.parse({
      nodes: [
        { id: 'entry', label: 'Entry', kind: 'entry' },
        {
          id: 'script',
          label: 'Health',
          kind: 'script',
          language: 'javascript',
          command:
            'const url = process.env.INTERLOCK_URL; return { url, ok: (await fetch(url + "/health")).ok };',
        },
        { id: 'exit', label: 'Exit', kind: 'exit' },
      ],
      edges: [
        { id: 'first', source: 'entry', target: 'script' },
        { id: 'last', source: 'script', target: 'exit' },
      ],
    }),
  );
  engine.publish(workflow.id);
  const run = engine.start(workflow.id, {}).run;
  await vi.waitFor(() => {
    engine.pump();
    expect(engine.run(run.id).output).not.toBeUndefined();
  });
  return engine.run(run.id).output;
}

it("keeps today's address, checks and URLs when neither setting is supplied", async () => {
  const { engine, url, connection, server: listener } = await start();
  expect(listener.address()).toMatchObject({ address: '127.0.0.1' });
  expect(connection.engineUrl).toBe(url);
  expect(connection.hosted).toBe(false);
  expect(connection.requireToken).toBe(false);
  expect(connection.publicUrlConfigured).toBeUndefined();
  expect(engine.executors.mcpUrl).toBe(`${url}/mcp/execute`);
  expect(engine.executors.publicMcpUrl).toBeUndefined();
  expect(await scriptUrl(engine)).toEqual({ url, ok: true });
  expect(console.log).toHaveBeenCalledWith(`Interlock is running at ${url}`);
  expect((await fetch(`${url}/api/workflows`)).status).toBe(200);
  expect(await createClient(url).connection.query()).toMatchObject({
    engineUrl: url,
    hosted: false,
    mcpUrl: `${url}/mcp`,
  });
  expect(await postMcp(url, { Origin: url })).toMatchObject({ status: 200 });
  expect(
    await postMcp(url, { Origin: 'https://public.example.test' }),
  ).toMatchObject({ status: 403 });
  expect(await postMcp(url, { Host: 'public.example.test' })).toMatchObject({
    status: 403,
  });
  const rows = (await engine.doctor()).checks;
  expect(rows.find(({ name }) => name === 'mode')).toMatchObject({
    status: 'ok',
    message: 'local',
    details: { value: 'local' },
  });
  expect(rows.find(({ name }) => name === 'host')?.details).toEqual({
    value: '127.0.0.1',
    source: 'default',
  });
  expect(
    rows.find(({ name }) => name === 'allowInsecurePublicUrl'),
  ).toMatchObject({
    status: 'ok',
    message: 'false (default)',
    details: { value: false, source: 'default' },
  });
  expect(
    rows.find(({ name }) => name === 'requireToken')?.details,
  ).toMatchObject({ value: false });
});

it('refuses a wildcard listener when another process holds the loopback port', async () => {
  const other = createServer();
  other.listen(0, '127.0.0.1');
  await once(other, 'listening');
  const { port } = other.address() as { port: number };
  try {
    // macOS lets the wildcard bind succeed; Linux refuses it outright.
    await expect(start({ hostname: '0.0.0.0', port })).rejects.toThrow(
      /Another process is using port|already in use/,
    );
    // The failed start released the database lock.
    await start();
  } finally {
    other.close();
  }
});

it('forces authentication off loopback and reports the reason', async () => {
  setConfig({ host: '0.0.0.0', requireToken: false });
  const { engine, url, connection, server: listener } = await start();
  expect(listener.address()).toMatchObject({ address: '0.0.0.0' });
  expect(connection.engineUrl).toBe(url);
  expect(connection.hosted).toBe(true);
  expect(console.log).toHaveBeenCalledWith(
    expect.stringContaining(
      '\nRunning in hosted mode (non-loopback listener).\n',
    ),
  );
  expect(
    await createClient(url, { token: connection.token }).connection.query(),
  ).toMatchObject({
    engineUrl: url,
    hosted: true,
  });
  await expect(checkPort(Number(new URL(url).port), '0.0.0.0')).rejects.toThrow(
    /already in use at 0\.0\.0\.0/,
  );
  expect(await scriptUrl(engine)).toEqual({ url, ok: true });
  const unrelatedHost = await postMcp(url, {
    Host: 'unexpected.example.test',
    Authorization: `Bearer ${connection.token}`,
  });
  expect(unrelatedHost.status).toBe(403);
  expect(unrelatedHost.body).toContain('Set publicUrl');
  for (const path of [
    '/api/workflows',
    '/trpc/connection',
    '/mcp',
    '/events',
  ]) {
    expect((await fetch(`${url}${path}`)).status).toBe(401);
    const allowed = await fetch(`${url}${path}`, {
      headers: { Authorization: `Bearer ${connection.token}` },
    });
    expect(allowed.status).toBe(path === '/mcp' ? 405 : 200);
    await allowed.body?.cancel();
  }
  const report = await engine.doctor();
  expect(report.checks.find((row) => row.name === 'mode')).toMatchObject({
    status: 'ok',
    message: 'hosted (non-loopback listener)',
    details: { value: 'hosted', reason: 'non-loopback listener' },
  });
  expect(
    report.checks.find((row) => row.name === 'allowInsecurePublicUrl'),
  ).toMatchObject({
    status: 'ok',
    message: 'false (default)',
    details: { value: false, source: 'default' },
  });
  const auth = report.checks.find((row) => row.name === 'requireToken');
  expect(auth?.details).toEqual({
    value: true,
    source: 'non-loopback listener',
    forced: true,
  });
  expect(auth?.message).toContain('Required on non-loopback');
  expect(JSON.stringify(report)).not.toContain(connection.token);
  await stop();
  rmSync(join(dataDir, 'keys', 'api-token'));
  mkdirSync(join(dataDir, 'keys', 'api-token'));
  await expect(start({ hostname: '0.0.0.0' })).rejects.toThrow(
    'Cannot use the API token file',
  );
});

function postMcp(url: string, headers: Record<string, string>) {
  return new Promise<{ status: number | undefined; body: string }>(
    (resolve, reject) => {
      const post = request(
        `${url}/mcp`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream',
            ...headers,
          },
        },
        (response) => {
          response.setEncoding('utf8');
          let body = '';
          response.on('data', (chunk: string) => {
            body += chunk;
          });
          response.once('error', reject);
          response.once('end', () =>
            resolve({ status: response.statusCode, body }),
          );
        },
      );
      post.once('error', reject);
      post.end(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-03-26',
            capabilities: {},
            clientInfo: { name: 'fixture', version: '1' },
          },
        }),
      );
    },
  );
}

it('accepts both origins on a custom port and forces a token for a public hostname on loopback', async () => {
  const publicUrl = 'https://public.example.test:8443';
  setConfig({ publicUrl, requireToken: false });
  const { engine, url, connection } = await start();
  expect(new URL(url).port).not.toBe('4310');
  const Host = 'PUBLIC.example.test:8443';
  const Authorization = `Bearer ${connection.token}`;
  for (const Origin of [url, publicUrl]) {
    expect(await postMcp(url, { Host, Origin, Authorization })).toMatchObject({
      status: 200,
    });
  }
  expect(await postMcp(url, { Origin: publicUrl })).toMatchObject({
    status: 401,
  });
  expect(
    await postMcp(url, {
      Host,
      Origin: publicUrl,
      Authorization: 'Bearer wrong',
    }),
  ).toMatchObject({ status: 401 });
  expect(
    await postMcp(url, {
      Host: 'wrong.example.test',
      'X-Forwarded-Host': Host,
      Authorization,
    }),
  ).toMatchObject({ status: 403 });
  for (const Origin of [
    'https://public.example.test',
    'http://public.example.test:8443',
  ]) {
    const mismatchedOrigin = await postMcp(url, {
      Host,
      Origin,
      'X-Forwarded-Proto': 'https',
      Authorization,
    });
    expect(mismatchedOrigin.status).toBe(403);
    expect(mismatchedOrigin.body).toContain('Untrusted origin');
  }
  expect(
    await createClient(url, { token: connection.token }).connection.query(),
  ).toMatchObject({
    engineUrl: publicUrl,
    hosted: true,
    mcpUrl: `${publicUrl}/mcp`,
    publicUrlConfigured: true,
    env: { INTERLOCK_URL: url },
  });
  expect(engine.executors.mcpUrl).toBe(`${url}/mcp/execute`);
  expect(engine.executors.publicMcpUrl).toBe(`${publicUrl}/mcp/execute`);
  expect(await scriptUrl(engine)).toEqual({ url, ok: true });
  const capture = join(root, 'launch.json');
  const launcher = join(root, 'launcher.mjs');
  writeFileSync(
    launcher,
    `
    import { readFileSync, writeFileSync } from 'node:fs';
    const payload = JSON.parse(readFileSync(0, 'utf8'));
    writeFileSync(${JSON.stringify(capture)}, JSON.stringify({ url: process.argv[2], mcpUrl: payload.mcpUrl }));
    console.log(JSON.stringify({ sessionId: 'fixture-session' }));
  `,
  );
  const profile = engine.executors.saveProfile({
    id: 'fixture',
    name: 'URL fixture',
    harness: 'custom',
    mode: 'launcher',
    expectedRevision: 0,
    enabled: true,
    transport: 'subprocess',
    launchCommand: `node '${launcher}' $INTERLOCK_MCP_URL`,
  });
  const workflow = engine.create('Launch fixture', '', {
    ...blankDefinition(),
    executor: profile.id,
  });
  engine.publish(workflow.id);
  const work = engine.start(workflow.id, {}).work[0];
  await vi.waitFor(() => {
    expect(engine.executors.inspect(work.id).items[0]?.state).toBe('running');
  });
  expect(JSON.parse(readFileSync(capture, 'utf8'))).toEqual({
    url: `${url}/mcp/execute`,
    mcpUrl: `${url}/mcp/execute`,
  });
  expect(console.log).toHaveBeenCalledWith(
    expect.stringContaining(`Interlock is running at ${url}/?token=`),
  );
  expect(console.log).toHaveBeenCalledWith(
    expect.stringContaining('\nRunning in hosted mode (public URL).\n'),
  );
  const doctorReport = await engine.doctor();
  expect(doctorReport.checks.find(({ name }) => name === 'mode')).toMatchObject(
    {
      status: 'ok',
      message: 'hosted (public URL)',
      details: { value: 'hosted', reason: 'public URL' },
    },
  );
  expect(
    doctorReport.checks.find(({ name }) => name === 'requireToken'),
  ).toMatchObject({
    details: { value: true, source: 'public URL', forced: true },
    message:
      'true (public URL). Required when the public URL has a non-loopback hostname.',
  });
  await stop();
  rmSync(join(dataDir, 'keys', 'api-token'));
  mkdirSync(join(dataDir, 'keys', 'api-token'));
  await expect(start()).rejects.toThrow('Cannot use the API token file');
});

it.each([
  ['0.0.0.0', '127.0.0.1', false],
  ['::', '[::1]', false],
  ['::ffff:0.0.0.0', '127.0.0.1', false],
  ['0:0:0:0:0:ffff:0:0', '127.0.0.1', false],
  ['192.0.2.1', '192.0.2.1', true],
  ['2001:0db8::1', '[2001:db8::1]', true],
  ['localhost', 'localhost', true],
])(
  'uses the internal URL and checks specific hosts for %s',
  async (host, address, specific) => {
    const internalOrigin = `http://${address}:5000`;
    expect(internalEngineUrl(host, 5000)).toBe(internalOrigin);
    const { engine } = await start();
    const app = createApp(engine, undefined, {
      host,
      internalOrigin,
      publicUrl: null,
    });
    expect((await app.request(`${internalOrigin}/health`)).status).toBe(200);
    // A wildcard listener adds no Host name of its own.
    const own = host.includes(':') ? `[${host}]:5000` : `${host}:5000`;
    expect(
      (
        await app.request(`${internalOrigin}/health`, {
          headers: { Host: canonicalHostHeader(own) },
        })
      ).status,
    ).toBe(specific ? 200 : 403);
    expect(
      (
        await app.request(`${internalOrigin}/health`, {
          headers: { Host: 'wrong.example.test' },
        })
      ).status,
    ).toBe(403);
  },
);

const interfaces = (['IPv4', 'IPv6'] as const).map(
  (family) =>
    [
      family,
      Object.values(networkInterfaces())
        .flat()
        .find(
          (entry) =>
            entry?.family === family &&
            // IPv6 uses the loopback address: other IPv6 addresses need a zone or may not route.
            (family === 'IPv4' ? !entry.internal : entry.internal),
        )?.address,
    ] as const,
);

for (const [family, host] of interfaces)
  // Reported as skipped, not passed, on a machine without the interface.
  it.skipIf(!host)(
    `binds a specific ${family} interface when available`,
    async (ctx) => {
      if (family === 'IPv4') {
        setConfig({ host });
        await expect(start()).rejects.toThrow(
          /host \(config file\).*without HTTPS.*API token would be sent unencrypted.*https publicUrl.*allowInsecurePublicUrl/,
        );
        expect(existsSync(dataDir)).toBe(false);
        setConfig({
          host,
          allowInsecurePublicUrl: true,
          requireToken: false,
        });
      } else {
        setConfig({ host });
      }
      let handle;
      try {
        handle = await start();
      } catch (error) {
        if (
          error instanceof Error &&
          ['EACCES', 'EADDRNOTAVAIL', 'EAFNOSUPPORT', 'EPERM'].includes(
            (error.cause as NodeJS.ErrnoException | undefined)?.code ?? '',
          )
        )
          ctx.skip();
        throw error;
      }
      expect(handle.server.address()).toMatchObject({ address: host });
      const cliUrl = handle.connection.engineUrl;
      expect((await fetch(`${cliUrl}/health`)).ok).toBe(true);
      expect((await fetch(`${cliUrl}/api/workflows`)).status).toBe(
        family === 'IPv4' ? 401 : 200,
      );
      expect(handle.connection.hosted).toBe(family === 'IPv4');
      const result = await runCli(['doctor', '--json'], {
        ...process.env,
        INTERLOCK_URL: cliUrl,
      });
      const report = doctorReportSchema.parse(JSON.parse(result.stdout));
      expect(
        report.checks.find(({ name }) => name === 'host')?.details,
      ).toEqual({
        value: host,
        source: 'config file',
      });
      expect(report.checks.find(({ name }) => name === 'mode')).toMatchObject(
        family === 'IPv4'
          ? {
              status: 'ok',
              message: 'hosted (non-loopback listener)',
              details: { value: 'hosted', reason: 'non-loopback listener' },
            }
          : {
              status: 'ok',
              message: 'local',
              details: { value: 'local' },
            },
      );
      const allowInsecure = report.checks.find(
        ({ name }) => name === 'allowInsecurePublicUrl',
      );
      if (family === 'IPv4') {
        expect(allowInsecure).toMatchObject({
          status: 'warn',
          details: { value: true, source: 'config file' },
        });
        expect(allowInsecure?.message).toContain(
          'API token crosses the network unencrypted',
        );
        expect(allowInsecure?.remediation).toContain('https publicUrl');
      } else {
        expect(allowInsecure).toMatchObject({
          status: 'ok',
          message: 'false (default)',
          details: { value: false, source: 'default' },
        });
      }
    },
  );

it('stays in local mode without an HTTPS check for a loopback http publicUrl', async () => {
  setConfig({ publicUrl: 'http://localhost:8080' });
  const { engine, url, connection } = await start();
  expect(connection.hosted).toBe(false);
  expect(connection.requireToken).toBe(false);
  expect(console.log).toHaveBeenCalledWith(`Interlock is running at ${url}`);
  expect(await createClient(url).connection.query()).toMatchObject({
    engineUrl: 'http://localhost:8080',
    hosted: false,
  });
  const report = await engine.doctor();
  expect(report.checks.find(({ name }) => name === 'mode')).toMatchObject({
    status: 'ok',
    message: 'local',
    details: { value: 'local' },
  });
  expect(
    report.checks.find(({ name }) => name === 'allowInsecurePublicUrl'),
  ).toMatchObject({
    status: 'ok',
    message: 'false (default)',
    details: { value: false, source: 'default' },
  });
});

it('allows an insecure http publicUrl only when allowInsecurePublicUrl is true, keeping token auth and doctor warning', async () => {
  const publicUrl = 'http://interlock.example.test';
  setConfig({ publicUrl, requireToken: false });
  await expect(start()).rejects.toThrow(
    /publicUrl \(config file\).*without HTTPS.*API token would be sent unencrypted.*https publicUrl.*allowInsecurePublicUrl/,
  );
  expect(existsSync(dataDir)).toBe(false);

  setConfig({
    publicUrl,
    allowInsecurePublicUrl: true,
    requireToken: false,
  });
  const { engine, url, connection } = await start();
  expect(connection.hosted).toBe(true);
  expect(connection.requireToken).toBe(true);
  expect((await fetch(`${url}/api/workflows`)).status).toBe(401);
  expect(
    (
      await fetch(`${url}/api/workflows`, {
        headers: { Authorization: `Bearer ${connection.token}` },
      })
    ).status,
  ).toBe(200);
  expect(console.log).toHaveBeenCalledWith(
    expect.stringContaining('\nRunning in hosted mode (public URL).\n'),
  );
  expect(
    await createClient(url, { token: connection.token }).connection.query(),
  ).toMatchObject({
    engineUrl: publicUrl,
    hosted: true,
  });
  const report = await engine.doctor();
  expect(report.status).toBe('warn');
  expect(report.checks.find(({ name }) => name === 'mode')).toMatchObject({
    status: 'ok',
    message: 'hosted (public URL)',
    details: { value: 'hosted', reason: 'public URL' },
  });
  const insecureRow = report.checks.find(
    ({ name }) => name === 'allowInsecurePublicUrl',
  );
  expect(insecureRow).toMatchObject({
    status: 'warn',
    message:
      'true (config file). The advertised URL is not HTTPS; the API token crosses the network unencrypted.',
    details: { value: true, source: 'config file' },
  });
  expect(insecureRow?.remediation).toContain('https publicUrl');
  await stop();

  // With an https publicUrl, allowInsecurePublicUrl: true is not a warning.
  setConfig({
    publicUrl: 'https://interlock.example.test',
    allowInsecurePublicUrl: true,
  });
  const secure = await start();
  expect(
    (await secure.engine.doctor()).checks.find(
      ({ name }) => name === 'allowInsecurePublicUrl',
    ),
  ).toMatchObject({
    status: 'ok',
    message: 'true (config file)',
    details: { value: true, source: 'config file' },
  });
});

it('pins the desktop listener while applying the configured public URL and HTTPS check', async () => {
  const publicUrl = 'https://desktop.example.test';
  setConfig({ host: '192.0.2.1', publicUrl, requireToken: false });
  vi.stubEnv('INTERLOCK_HOST', '0.0.0.0');
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const address = socket.address();
  await new Promise<void>((resolve) => socket.close(() => resolve()));
  if (!address || typeof address === 'string') throw new Error('Missing port');
  const desktop = new DesktopEngineLifecycle({
    port: address.port,
    workdir: root,
    ui: root,
    probeHealth: () => Promise.resolve(false),
    startServer: async (options) => (server = await startServer(options)),
  });
  try {
    const state = await desktop.start();
    expect(server?.server.address()).toMatchObject({ address: '127.0.0.1' });
    expect(new URL(state.uiUrl).origin).toBe(
      `http://127.0.0.1:${address.port}`,
    );
    expect(new URL(state.uiUrl).searchParams.has('token')).toBe(true);
    const client = createClient(state.engineUrl, {
      token: server?.connection.token,
    });
    expect(await client.connection.query()).toMatchObject({
      engineUrl: publicUrl,
      hosted: true,
      mcpUrl: `${publicUrl}/mcp`,
    });
    const doctorChecks = (await client.system.doctor.query({})).checks;
    expect(doctorChecks).toContainEqual(
      expect.objectContaining({
        name: 'host',
        details: { value: '127.0.0.1', source: 'startup option' },
      }),
    );
    expect(doctorChecks).toContainEqual(
      expect.objectContaining({
        name: 'mode',
        status: 'ok',
        message: 'hosted (public URL)',
        details: { value: 'hosted', reason: 'public URL' },
      }),
    );
  } finally {
    await desktop.stop();
    server = undefined;
  }

  // A shared http publicUrl still fails the HTTPS check on a desktop-owned engine.
  const freshDataDir = join(root, 'desktop-insecure');
  vi.stubEnv('INTERLOCK_DATA_DIR', freshDataDir);
  setConfig({ publicUrl: 'http://desktop.example.test' });
  const rejected = new DesktopEngineLifecycle({
    port: address.port,
    workdir: root,
    ui: root,
    probeHealth: () => Promise.resolve(false),
    startServer: async (options) => (server = await startServer(options)),
  });
  try {
    await expect(rejected.start()).rejects.toThrow(
      /publicUrl \(config file\).*without HTTPS.*allowInsecurePublicUrl/,
    );
    expect(existsSync(freshDataDir)).toBe(false);
  } finally {
    await rejected.stop();
    server = undefined;
  }
});
