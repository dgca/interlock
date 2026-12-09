import { execFile } from 'node:child_process';
import { once } from 'node:events';
import {
  existsSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ensureApiToken, readApiToken } from '@interlock/core/apiToken';
import { developmentConnection } from '../packages/server/src/connection';
import { startServer } from '../packages/server/src/start';

const exec = promisify(execFile);

let root: string;
let serverDataDir: string;
let server: Awaited<ReturnType<typeof startServer>> | undefined;

function cleanChildEnv(
  overrides: Record<string, string | undefined>,
): Record<string, string> {
  const base: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !key.startsWith('INTERLOCK_')) {
      base[key] = value;
    }
  }
  base.HOME = root;
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete base[key];
    else base[key] = value;
  }
  return base;
}

function runCli(args: string[], env: Record<string, string>) {
  return exec(
    process.execPath,
    ['--import', 'tsx', 'packages/cli/src/bin.ts', ...args],
    {
      cwd: process.cwd(),
      env,
      timeout: 15000,
    },
  );
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'interlock-remote-auth-')));
  serverDataDir = join(root, 'server-data');
  vi.stubEnv('HOME', root);
  vi.stubEnv('INTERLOCK_DATA_DIR', serverDataDir);
  for (const name of [
    'INTERLOCK_API_TOKEN',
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
    'INTERLOCK_URL',
  ]) {
    vi.stubEnv(name, undefined);
  }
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

describe('readApiToken', () => {
  it('prefers trimmed INTERLOCK_API_TOKEN over an existing local api-token file', () => {
    const tokenPath = join(root, 'keys', 'api-token');
    const fileToken = ensureApiToken(tokenPath);
    const envToken = `${fileToken.slice(0, -4)}ENV1`;

    expect(
      readApiToken(tokenPath, { INTERLOCK_API_TOKEN: `  ${envToken}\n` }),
    ).toBe(envToken);
  });

  it('rejects empty and whitespace-only INTERLOCK_API_TOKEN without falling back to the local file', () => {
    const tokenPath = join(root, 'keys', 'api-token');
    ensureApiToken(tokenPath);

    for (const bad of ['', '   ', '\t\n']) {
      expect(() =>
        readApiToken(tokenPath, { INTERLOCK_API_TOKEN: bad }),
      ).toThrow(/INTERLOCK_API_TOKEN must not be empty/);
    }
  });

  it('falls back to the local api-token file when INTERLOCK_API_TOKEN is undefined', () => {
    const tokenPath = join(root, 'keys', 'api-token');
    const fileToken = ensureApiToken(tokenPath);

    expect(readApiToken(tokenPath, {})).toBe(fileToken);
    expect(readApiToken(tokenPath, { INTERLOCK_API_TOKEN: undefined })).toBe(
      fileToken,
    );
  });
});

describe('remote CLI and stdio MCP authentication', () => {
  it('authenticates CLI and stdio MCP clients against a hosted server using INTERLOCK_API_TOKEN', async () => {
    writeFileSync(join(root, 'index.html'), '<html><head></head></html>');
    server = await startServer({
      workdir: root,
      ui: root,
      port: 0,
      publicUrl: 'https://remote.example.test',
      connection: developmentConnection(),
      handleSignals: false,
    });
    if (!server.server.listening) await once(server.server, 'listening');
    const address = server.server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Missing test listener');
    }
    const internalUrl = `http://127.0.0.1:${address.port}`;
    const token = server.connection.token;
    if (!token) throw new Error('Expected hosted server to provision a token');

    const emptyClientDataDir = join(root, 'remote-client-data');
    const wrongToken = `${token.slice(0, -1)}${token.endsWith('a') ? 'b' : 'a'}`;

    // Real CLI succeeds with INTERLOCK_API_TOKEN and no local token file.
    const ok = await runCli(
      ['workflows'],
      cleanChildEnv({
        INTERLOCK_DATA_DIR: emptyClientDataDir,
        INTERLOCK_URL: internalUrl,
        INTERLOCK_API_TOKEN: token,
      }),
    );
    expect(JSON.parse(ok.stdout)).toEqual([]);
    expect(ok.stdout).not.toContain(token);
    expect(ok.stderr).not.toContain(token);
    expect(existsSync(emptyClientDataDir)).toBe(false);

    // Real CLI with a wrong INTERLOCK_API_TOKEN fails with 401 / auth error and never echoes the token.
    let wrongErr:
      { code?: number; stdout?: string; stderr?: string } | undefined;
    try {
      await runCli(
        ['workflows'],
        cleanChildEnv({
          INTERLOCK_DATA_DIR: emptyClientDataDir,
          INTERLOCK_URL: internalUrl,
          INTERLOCK_API_TOKEN: wrongToken,
        }),
      );
    } catch (error) {
      wrongErr = error as { code?: number; stdout?: string; stderr?: string };
    }
    expect(wrongErr?.code).toBe(1);
    expect(wrongErr?.stderr ?? '').toMatch(
      /401|Authentication required|API token required/i,
    );
    expect(wrongErr?.stdout ?? '').not.toContain(wrongToken);
    expect(wrongErr?.stderr ?? '').not.toContain(wrongToken);
    expect(wrongErr?.stdout ?? '').not.toContain(token);
    expect(wrongErr?.stderr ?? '').not.toContain(token);

    // Real CLI with empty INTERLOCK_API_TOKEN="" fails fast without creating files or falling back to a local token.
    for (const targetDataDir of [emptyClientDataDir, serverDataDir]) {
      let emptyErr:
        { code?: number; stdout?: string; stderr?: string } | undefined;
      try {
        await runCli(
          ['workflows'],
          cleanChildEnv({
            INTERLOCK_DATA_DIR: targetDataDir,
            INTERLOCK_URL: internalUrl,
            INTERLOCK_API_TOKEN: '',
          }),
        );
      } catch (error) {
        emptyErr = error as { code?: number; stdout?: string; stderr?: string };
      }
      expect(emptyErr?.code).toBe(1);
      expect(emptyErr?.stderr ?? '').toContain('INTERLOCK_API_TOKEN');
      expect(emptyErr?.stderr ?? '').not.toContain(token);
    }
    expect(existsSync(emptyClientDataDir)).toBe(false);

    // Real stdio MCP bridge succeeds with INTERLOCK_API_TOKEN and an empty INTERLOCK_DATA_DIR.
    const client = new Client({ name: 'remote-auth-stdio', version: '1.0.0' });
    try {
      await client.connect(
        new StdioClientTransport({
          command: process.execPath,
          args: ['--import', 'tsx', 'packages/mcp/src/index.ts'],
          cwd: process.cwd(),
          env: cleanChildEnv({
            INTERLOCK_DATA_DIR: emptyClientDataDir,
            INTERLOCK_URL: internalUrl,
            INTERLOCK_API_TOKEN: token,
          }),
          stderr: 'pipe',
        }),
      );

      const workflows = await client.callTool({
        name: 'list_workflows',
        arguments: {},
      });
      expect(workflows.isError).not.toBe(true);
      expect(JSON.stringify(workflows)).not.toContain(token);

      const doctor = await client.callTool({
        name: 'doctor',
        arguments: {},
      });
      expect(doctor.isError).not.toBe(true);
      expect(JSON.stringify(doctor)).not.toContain(token);
    } finally {
      await client.close();
    }
    expect(existsSync(emptyClientDataDir)).toBe(false);
  });

  it('documents INTERLOCK_API_TOKEN in CLI --help output', async () => {
    const help = await runCli(['--help'], cleanChildEnv({}));
    expect(help.stdout).toContain('INTERLOCK_API_TOKEN');
  });
});
