import { execFileSync } from 'node:child_process';
import { createServer, type RequestListener, type Server } from 'node:http';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  blankDefinition,
  definitionSchema,
  InterlockError,
  nodeSchema,
  type FetchNode,
  type PollCheck,
  type StartupSettings,
  type WorkflowDefinition,
} from '@interlock/core';
import { resolveDataPaths } from '@interlock/core/dataPaths';
import { Engine } from '@interlock/runtime';
import { Store } from '@interlock/storage';
import {
  executeFetch,
  privateNetworkTarget,
  redirectPolicy,
} from '../packages/runtime/src/fetch';
import { operatorConfigChecks } from '../packages/runtime/src/startupSettings';
import {
  connectionResponse,
  developmentConnection,
} from '../packages/server/src/connection';
import {
  loadOperatorConfig,
  type StartupOptions,
} from '../packages/server/src/operatorConfig';
import { appRouter } from '../packages/server/src/router';

type SafetyOverrides = Partial<
  Pick<
    StartupOptions,
    | 'enforceMinimalScriptEnv'
    | 'requireAgentScriptApproval'
    | 'blockPrivateFetch'
  >
>;

const safetyKeys = [
  ['enforceMinimalScriptEnv', 'INTERLOCK_ENFORCE_MINIMAL_SCRIPT_ENV'],
  ['requireAgentScriptApproval', 'INTERLOCK_REQUIRE_AGENT_SCRIPT_APPROVAL'],
  ['blockPrivateFetch', 'INTERLOCK_BLOCK_PRIVATE_FETCH'],
] as const;

let root: string;
let configPath: string;
const engines: Engine[] = [];
const servers: Server[] = [];

const resolveSettings = (
  env: NodeJS.ProcessEnv = {},
  options: StartupOptions = {},
): StartupSettings =>
  loadOperatorConfig(resolveDataPaths({ home: root, env }), options, env);

const hostedSettings = (overrides: SafetyOverrides = {}) =>
  resolveSettings(
    {},
    { publicUrl: 'https://interlock.example.test', ...overrides },
  );

const localSettings = (overrides: SafetyOverrides = {}) =>
  resolveSettings({}, overrides);

function createEngine(
  startupSettings?: StartupSettings,
  store = new Store(':memory:'),
  cwd = root,
) {
  const engine = new Engine(store, cwd, { startupSettings });
  engines.push(engine);
  return engine;
}

function writeConfig(value: unknown) {
  writeFileSync(configPath, JSON.stringify(value));
  return { INTERLOCK_CONFIG: configPath };
}

async function startHttpServer(handler: RequestListener): Promise<string> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('Missing test listener');
  return `http://127.0.0.1:${address.port}`;
}

async function publishAndRun(
  engine: Engine,
  name: string,
  definition: WorkflowDefinition,
) {
  const wf = engine.create(name, '', definition);
  engine.publish(wf.id);
  const runId = engine.start(wf.id, {}).run.id;
  await vi.waitFor(() => {
    engine.pump();
    expect(['completed', 'failed', 'cancelled']).toContain(
      engine.run(runId).status,
    );
  });
  return engine.run(runId);
}

function replaceAgentNode(
  replacement: (node: WorkflowDefinition['nodes'][number]) => unknown,
  extra: Partial<WorkflowDefinition> = {},
): WorkflowDefinition {
  const blank = blankDefinition();
  return definitionSchema.parse({
    ...blank,
    ...extra,
    nodes: blank.nodes.map((node) =>
      node.kind === 'agent' ? replacement(node) : node,
    ),
  });
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'interlock-safety-')));
  configPath = join(root, 'config.json');
  for (const name of [
    'INTERLOCK_CONFIG',
    'INTERLOCK_HOST',
    'INTERLOCK_PUBLIC_URL',
    'INTERLOCK_ALLOW_INSECURE_PUBLIC_URL',
    'INTERLOCK_REQUIRE_TOKEN',
    'INTERLOCK_ALLOWED_ROOTS',
    'INTERLOCK_LOG_LEVEL',
    'INTERLOCK_SYNC_DIR',
    'INTERLOCK_ENFORCE_MINIMAL_SCRIPT_ENV',
    'INTERLOCK_REQUIRE_AGENT_SCRIPT_APPROVAL',
    'INTERLOCK_BLOCK_PRIVATE_FETCH',
    'TEST_SECRET_HOST_VAR',
  ])
    vi.stubEnv(name, undefined);
});

afterEach(async () => {
  for (const engine of engines.splice(0)) {
    engine.stop();
    engine.store.close();
  }
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await new Promise((resolve) => setTimeout(resolve, 20));
  rmSync(root, { recursive: true, force: true });
});

describe('operator config safety defaults', () => {
  it('defaults all three safety settings to false in local mode and true in hosted mode', () => {
    const local = resolveSettings();
    expect(local.mode).toEqual({ value: 'local' });
    for (const [key] of safetyKeys) {
      expect(local[key]).toEqual({ value: false, source: 'default' });
    }

    const hostedCases = [
      {
        resolved: resolveSettings({}, { hostname: '0.0.0.0' }),
        reason: 'non-loopback listener' as const,
      },
      {
        resolved: resolveSettings(
          {},
          { publicUrl: 'https://interlock.example.test' },
        ),
        reason: 'public URL' as const,
      },
    ];
    for (const { resolved, reason } of hostedCases) {
      expect(resolved.mode).toEqual({ value: 'hosted', reason });
      for (const [key] of safetyKeys) {
        expect(resolved[key]).toEqual({
          value: true,
          source: 'hosted default',
        });
      }
    }
  });

  it.each(safetyKeys)(
    'relaxes %s individually in hosted mode and supports loopback opt-in with option > env > file precedence',
    (key, envName) => {
      const hostedFile = writeConfig({
        publicUrl: 'https://interlock.example.test',
        [key]: false,
      });
      const relaxedByFile = resolveSettings(hostedFile);
      expect(relaxedByFile[key]).toEqual({
        value: false,
        source: 'config file',
      });
      for (const [other] of safetyKeys) {
        if (other !== key)
          expect(relaxedByFile[other]).toEqual({
            value: true,
            source: 'hosted default',
          });
      }

      expect(
        resolveSettings({ ...hostedFile, [envName]: 'true' })[key],
      ).toEqual({
        value: true,
        source: envName,
      });
      expect(
        resolveSettings({
          INTERLOCK_PUBLIC_URL: 'https://interlock.example.test',
          [envName]: '0',
        })[key],
      ).toEqual({ value: false, source: envName });
      expect(
        resolveSettings(
          {
            INTERLOCK_PUBLIC_URL: 'https://interlock.example.test',
            [envName]: 'false',
          },
          { [key]: true },
        )[key],
      ).toEqual({ value: true, source: 'startup option' });

      // Opt-in on loopback works via config file or env var.
      const localFile = resolveSettings(writeConfig({ [key]: true }));
      expect(localFile.mode).toEqual({ value: 'local' });
      expect(localFile[key]).toEqual({ value: true, source: 'config file' });

      const localEnv = resolveSettings({ [envName]: '1' });
      expect(localEnv.mode).toEqual({ value: 'local' });
      expect(localEnv[key]).toEqual({ value: true, source: envName });
    },
  );

  it.each(safetyKeys)(
    'fails fast on invalid boolean values for %s',
    (key, envName) => {
      for (const bad of ['', ' ', 'maybe']) {
        expect(() => resolveSettings({ [envName]: bad })).toThrow(
          `${envName}: ${key}: Expected true or false (1 or 0).`,
        );
      }
      expect(() => resolveSettings(writeConfig({ [key]: 'true' }))).toThrow(
        new RegExp(`${key}: Expected boolean`),
      );
    },
  );
});

describe('doctor and connectionResponse safety reporting', () => {
  it('keeps local Operator config summary compact and reports hosted and relaxed safety settings', () => {
    const localChecks = operatorConfigChecks(localSettings());
    expect(localChecks).toHaveLength(1);
    for (const [key] of safetyKeys) {
      expect(localChecks[0].message).not.toContain(key);
    }
    expect(localChecks[0].details).toMatchObject({
      enforceMinimalScriptEnv: { value: false, source: 'default' },
      requireAgentScriptApproval: { value: false, source: 'default' },
      blockPrivateFetch: { value: false, source: 'default' },
    });

    const hostedChecks = operatorConfigChecks(hostedSettings());
    expect(hostedChecks).toHaveLength(1);
    for (const [key] of safetyKeys) {
      expect(hostedChecks[0].message).toContain(`${key} true (hosted default)`);
    }
    expect(hostedChecks[0].details).toMatchObject({
      enforceMinimalScriptEnv: { value: true, source: 'hosted default' },
      requireAgentScriptApproval: { value: true, source: 'hosted default' },
      blockPrivateFetch: { value: true, source: 'hosted default' },
    });

    const relaxed = resolveSettings(
      writeConfig({
        publicUrl: 'https://interlock.example.test',
        blockPrivateFetch: false,
      }),
    );
    const relaxedChecks = operatorConfigChecks(relaxed);
    expect(relaxedChecks).toHaveLength(1);
    expect(relaxedChecks[0].message).toContain(
      'enforceMinimalScriptEnv true (hosted default)',
    );
    expect(relaxedChecks[0].message).toContain(
      'blockPrivateFetch false (config file)',
    );
    expect(relaxedChecks[0].details).toMatchObject({
      blockPrivateFetch: { value: false, source: 'config file' },
    });
  });

  it('includes safety flags in connectionResponse when startupSettings is provided', () => {
    const baseConn = { ...developmentConnection(), token: 'secret-token' };

    const hostedRes = connectionResponse(baseConn, hostedSettings());
    expect(hostedRes.hosted).toBe(true);
    expect('token' in hostedRes).toBe(false);
    expect(hostedRes.mcpUrl).toBe('http://127.0.0.1:4310/mcp');
    expect(hostedRes.safety).toEqual({
      enforceMinimalScriptEnv: true,
      requireAgentScriptApproval: true,
      blockPrivateFetch: true,
    });

    const localRes = connectionResponse(baseConn, localSettings());
    expect(localRes.hosted).toBe(false);
    expect(localRes.token).toBe('secret-token');
    expect(localRes.safety).toEqual({
      enforceMinimalScriptEnv: false,
      requireAgentScriptApproval: false,
      blockPrivateFetch: false,
    });

    const withoutSettings = connectionResponse(baseConn, undefined);
    expect('safety' in withoutSettings).toBe(false);
  });
});

describe('enforceMinimalScriptEnv', () => {
  const scriptWorkflow = (
    patch: {
      command?: string;
      environmentMode?: 'inherit' | 'minimal';
      environmentPassthrough?: string[];
    } = {},
  ) =>
    replaceAgentNode((node) => ({
      id: node.id,
      kind: 'script',
      label: 'Inspect env',
      language: 'javascript',
      command:
        patch.command ??
        'return { val: process.env.TEST_SECRET_HOST_VAR ?? null };',
      ...(patch.environmentMode
        ? { environmentMode: patch.environmentMode }
        : {}),
      ...(patch.environmentPassthrough
        ? { environmentPassthrough: patch.environmentPassthrough }
        : {}),
      position: node.position,
    }));

  it('withholds server env from omitted and inherit Scripts when enforced, honours passthrough, and preserves local mode', async () => {
    vi.stubEnv('TEST_SECRET_HOST_VAR', 'top-secret-host-value');
    const hosted = createEngine(hostedSettings());

    for (const mode of [undefined, 'inherit' as const]) {
      const result = await publishAndRun(
        hosted,
        `Script ${mode ?? 'default'}`,
        scriptWorkflow({ environmentMode: mode }),
      );
      expect(result.status).toBe('completed');
      expect(result.output).toEqual({ val: null });
    }

    const passed = await publishAndRun(
      hosted,
      'Script passthrough',
      scriptWorkflow({
        environmentMode: 'inherit',
        environmentPassthrough: ['TEST_SECRET_HOST_VAR'],
      }),
    );
    expect(passed.status).toBe('completed');
    expect(passed.output).toEqual({ val: 'top-secret-host-value' });

    const failed = await publishAndRun(
      hosted,
      'Script missing env',
      scriptWorkflow({
        command:
          'if (!process.env.TEST_SECRET_HOST_VAR) throw new Error("missing TEST_SECRET_HOST_VAR"); return true;',
      }),
    );
    expect(failed.status).toBe('failed');
    expect(failed.error).toContain(
      'Minimal environment mode is enforced by operator config and did not pass TEST_SECRET_HOST_VAR from the server environment.',
    );
    expect(failed.error).not.toContain('set environmentMode to inherit');

    // Local default mode still inherits server env.
    const local = createEngine(localSettings());
    const localResult = await publishAndRun(
      local,
      'Local script',
      scriptWorkflow(),
    );
    expect(localResult.status).toBe('completed');
    expect(localResult.output).toEqual({ val: 'top-secret-host-value' });
  });

  it('enforces minimal env on polling Wait Script checks', async () => {
    vi.stubEnv('TEST_SECRET_HOST_VAR', 'poll-secret-value');
    const hosted = createEngine(hostedSettings());

    const makePoll = (environmentPassthrough?: string[]) =>
      replaceAgentNode((node) => ({
        id: node.id,
        kind: 'wait',
        label: 'Poll env',
        position: node.position,
        timing: {
          kind: 'poll',
          everyMs: 1000,
          check: {
            kind: 'script',
            language: 'javascript',
            environmentMode: 'inherit',
            ...(environmentPassthrough ? { environmentPassthrough } : {}),
            command:
              'return { ready: true, seen: process.env.TEST_SECRET_HOST_VAR ?? null };',
          },
          path: 'ready',
          equals: true,
        },
      }));

    const withheld = await publishAndRun(hosted, 'Poll withheld', makePoll());
    expect(withheld.status).toBe('completed');
    expect(withheld.output).toEqual({ ready: true, seen: null });

    const passed = await publishAndRun(
      hosted,
      'Poll passed',
      makePoll(['TEST_SECRET_HOST_VAR']),
    );
    expect(passed.status).toBe('completed');
    expect(passed.output).toEqual({ ready: true, seen: 'poll-secret-value' });
  });

  it('enforces minimal env on workspace hooks', async () => {
    vi.stubEnv('TEST_SECRET_HOST_VAR', 'hook-secret-value');
    const repo = join(root, 'repo');
    mkdirSync(repo);
    const git = (...args: string[]) =>
      execFileSync('git', args, {
        cwd: repo,
        env: {
          PATH: process.env.PATH,
          GIT_CONFIG_GLOBAL: '/dev/null',
          GIT_CONFIG_NOSYSTEM: '1',
        },
        encoding: 'utf8',
      });
    git('init', '-q', '-b', 'main');
    writeFileSync(join(repo, 'README.md'), 'hello\n');
    git('add', '.');
    git(
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.invalid',
      'commit',
      '-qm',
      'Initial',
    );

    const hosted = createEngine(
      hostedSettings(),
      new Store(join(root, 'workspace.db')),
      repo,
    );
    const seenFile = join(root, 'hook-seen.txt');
    const makeHookWorkflow = (command: string) =>
      replaceAgentNode(
        (node) => ({
          id: node.id,
          kind: 'script',
          label: 'Done',
          language: 'javascript',
          command: 'return { ok: true };',
          position: node.position,
        }),
        {
          workspace: {
            repository: repo,
            baseRef: 'HEAD',
            branch: 'interlock/{runId}',
            retention: 'remove',
            hooks: {
              afterCreate: {
                language: 'javascript',
                environmentMode: 'inherit',
                command,
                timeoutMs: 60_000,
              },
            },
          },
        },
      );

    const ok = await publishAndRun(
      hosted,
      'Hook withheld',
      makeHookWorkflow(
        `require('node:fs').writeFileSync(${JSON.stringify(seenFile)}, String(process.env.TEST_SECRET_HOST_VAR ?? 'missing')); return true;`,
      ),
    );
    expect(ok.status).toBe('completed');
    expect(readFileSync(seenFile, 'utf8')).toBe('missing');

    const failed = await publishAndRun(
      hosted,
      'Hook error hint',
      makeHookWorkflow(
        'if (!process.env.TEST_SECRET_HOST_VAR) { process.stderr.write("need TEST_SECRET_HOST_VAR"); process.exit(1); } return true;',
      ),
    );
    expect(failed.status).toBe('failed');
    expect(failed.error).toContain(
      'Minimal environment mode is enforced by operator config and did not pass TEST_SECRET_HOST_VAR',
    );
    expect(failed.error).not.toContain('or use inherit');
  });
});

describe('requireAgentScriptApproval', () => {
  it('enforces imports_and_agents over saved DB modes, rejects relaxation, gates agent edits, and restores mutability when relaxed', async () => {
    const dbPath = join(root, 'approvals.db');
    const marker = join(root, 'marker.txt');

    // Start in local mode and persist 'off' in DB.
    const initial = createEngine(localSettings(), new Store(dbPath));
    expect(initial.scriptApprovals.saveSettings('off')).toEqual({
      mode: 'off',
    });
    initial.stop();
    initial.store.close();
    engines.pop();

    // Restart in hosted mode: mode is forced to imports_and_agents despite DB='off'.
    const hosted = createEngine(hostedSettings(), new Store(dbPath));
    expect(hosted.scriptApprovals.settings()).toEqual({
      mode: 'imports_and_agents',
      controlledByConfig: true,
      source: 'hosted default',
    });
    expect(() => hosted.scriptApprovals.saveSettings('off')).toThrow(
      InterlockError,
    );
    expect(() => hosted.scriptApprovals.saveSettings('imports')).toThrow(
      /enforced as imports_and_agents by the operator config/,
    );
    expect(hosted.scriptApprovals.saveSettings('imports_and_agents')).toEqual({
      mode: 'imports_and_agents',
      controlledByConfig: true,
      source: 'hosted default',
    });

    // Agent-authored Scripts are gated via recordAgentEdit and do not execute until approved.
    const agentCaller = appRouter.createCaller({
      engine: hosted,
      author: 'agent',
    });
    const created = await agentCaller.workflows.create({
      name: 'Agent script',
      definition: replaceAgentNode((node) => ({
        id: node.id,
        kind: 'script',
        label: 'Marker script',
        language: 'javascript',
        command: `require('node:fs').appendFileSync(${JSON.stringify(marker)}, 'ran'); return 7;`,
        position: node.position,
      })),
    });
    hosted.publish(created.id);
    const run = hosted.start(created.id, {}).run;
    await vi.waitFor(() => {
      hosted.pump();
      expect(hosted.run(run.id).status).toBe('waiting');
    });
    expect(hosted.run(run.id).executions.at(-1)?.scriptApproval).toBeDefined();
    expect(existsSync(marker)).toBe(false);

    hosted.stop();
    hosted.store.close();
    engines.pop();

    // Restart with requireAgentScriptApproval relaxed to false: DB mode & mutability return.
    const relaxed = createEngine(
      hostedSettings({ requireAgentScriptApproval: false }),
      new Store(dbPath),
    );
    expect(relaxed.scriptApprovals.settings()).toEqual({ mode: 'off' });
    expect(relaxed.scriptApprovals.saveSettings('imports')).toEqual({
      mode: 'imports',
    });
    expect(relaxed.scriptApprovals.saveSettings('off')).toEqual({
      mode: 'off',
    });
  });
});

describe('blockPrivateFetch', () => {
  const fetchWorkflow = (url: string, patch: Partial<FetchNode> = {}) => {
    const blank = blankDefinition();
    blank.nodes[1] = nodeSchema.parse({
      id: 'agent',
      kind: 'fetch',
      label: 'Fetch target',
      url,
      ...patch,
    });
    return blank;
  };

  const pollFetchWorkflow = (url: string) =>
    replaceAgentNode((node) => ({
      id: node.id,
      kind: 'wait',
      label: 'Poll target',
      position: node.position,
      timing: {
        kind: 'poll',
        everyMs: 60_000,
        check: { kind: 'fetch', url, method: 'GET' },
        path: 'body.ready',
        equals: true,
      },
    }));

  it('blocks loopback, private, link-local, and IPv4-mapped IPv6 Fetch steps without blockPrivateNetwork when enforced', async () => {
    let hits = 0;
    const loopbackBase = await startHttpServer((_req, res) => {
      hits++;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ ok: true }));
    });
    const hosted = createEngine(hostedSettings());

    const targets = [
      { url: `${loopbackBase}/ping`, range: 'loopback', addr: '127.0.0.1' },
      { url: 'http://10.0.0.5/internal', range: 'private', addr: '10.0.0.5' },
      {
        url: 'http://169.254.169.254/latest/meta-data/',
        range: 'link-local',
        addr: '169.254.169.254',
      },
      {
        url: 'http://[::ffff:169.254.169.254]/latest/meta-data/',
        range: 'link-local',
        addr: '::ffff:a9fe:a9fe',
      },
    ];
    for (const target of targets) {
      const result = await publishAndRun(
        hosted,
        `Blocked ${target.range}`,
        fetchWorkflow(target.url),
      );
      expect(result.status).toBe('failed');
      expect(result.error).toContain(
        `Fetch blocks ${target.range} address ${target.addr}`,
      );
      expect(result.error).toContain(
        'because blockPrivateFetch is enabled in operator config',
      );
      expect(result.executions[1].privateNetwork).toMatchObject({
        range: target.range,
      });
    }
    expect(hits).toBe(0);
  });

  it('blocks polling Wait Fetch checks against private and link-local targets when enforced', async () => {
    let hits = 0;
    const loopbackBase = await startHttpServer((_req, res) => {
      hits++;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ ready: true }));
    });
    const hosted = createEngine(hostedSettings());

    for (const url of [
      `${loopbackBase}/status`,
      'http://169.254.169.254/latest/meta-data/',
    ]) {
      const wf = hosted.create('Poll blocked', '', pollFetchWorkflow(url));
      hosted.publish(wf.id);
      const run = hosted.start(wf.id, {}).run;
      await vi.waitFor(() => {
        hosted.pump();
        expect(hosted.run(run.id).executions.at(-1)?.check?.count).toBe(1);
      });
      const step = hosted.run(run.id).executions.at(-1)!;
      expect(step.check?.error).toContain(
        'because blockPrivateFetch is enabled in operator config',
      );
      expect(step.privateNetwork).toBeDefined();
    }
    expect(hits).toBe(0);
  });

  it('refuses HTTP redirects for both Fetch steps and polling Fetch checks when blockPrivateFetch is enabled', async () => {
    const base = await startHttpServer((req, res) => {
      if (req.url === '/redirect') {
        res.writeHead(302, { location: `${base}/final` }).end();
        return;
      }
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ ready: true }));
    });

    const fetchNode = nodeSchema.parse({
      id: 'f',
      kind: 'fetch',
      label: 'Fetch',
      url: `${base}/redirect`,
    }) as FetchNode;
    const pollCheck: PollCheck = {
      kind: 'fetch',
      url: `${base}/redirect`,
      method: 'GET',
      query: [],
      headers: [],
      body: { kind: 'none' },
      timeoutMs: 5000,
      failOnHttpError: true,
    };

    for (const op of [fetchNode, pollCheck]) {
      const policy = redirectPolicy(op, false, true);
      expect(policy).toEqual({ allowRedirects: 'blockPrivateFetch' });
      await expect(
        executeFetch(
          { url: `${base}/redirect`, method: 'GET', headers: {} },
          2000,
          new AbortController().signal,
          policy,
        ),
      ).rejects.toThrow(
        'Fetch with blockPrivateFetch cannot follow a redirect',
      );
    }

    // Without enforcement (and without secrets), redirects are still followed.
    const localPolicy = redirectPolicy(fetchNode, false, false);
    expect(localPolicy).toEqual({ allowRedirects: true });
    const followed = await executeFetch(
      { url: `${base}/redirect`, method: 'GET', headers: {} },
      2000,
      new AbortController().signal,
      localPolicy,
    );
    expect(followed.status).toBe(200);
    expect(followed.body).toEqual({ ready: true });
  });

  it('fails closed on DNS timeout when failClosedOnTimeout is enabled and keeps local mode unchanged', async () => {
    const slowDns = () => new Promise<string[]>(() => {});
    await expect(
      privateNetworkTarget('https://slow.example.test/', slowDns, {
        failClosedOnTimeout: true,
        timeoutMs: 25,
      }),
    ).rejects.toThrow(
      'Fetch could not verify address for slow.example.test (DNS lookup timed out) while blockPrivateFetch is enabled.',
    );

    await expect(
      privateNetworkTarget('https://slow.example.test/', slowDns, {
        failClosedOnTimeout: false,
        timeoutMs: 25,
      }),
    ).resolves.toBeUndefined();

    // Local mode Fetch and polling Fetch against loopback still succeed.
    const base = await startHttpServer((_req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ ready: true }));
    });
    const local = createEngine(localSettings());

    const fetchResult = await publishAndRun(
      local,
      'Local fetch',
      fetchWorkflow(`${base}/ok`),
    );
    expect(fetchResult.status).toBe('completed');
    expect(fetchResult.output).toMatchObject({
      status: 200,
      body: { ready: true },
    });

    const pollResult = await publishAndRun(
      local,
      'Local poll',
      pollFetchWorkflow(`${base}/ok`),
    );
    expect(pollResult.status).toBe('completed');
  });
});
