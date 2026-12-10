import { once } from 'node:events';
import { serve } from '@hono/node-server';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { describe, expect, it } from 'vitest';
import { blankDefinition } from '@interlock/core';
import { Engine } from '@interlock/runtime';
import { Store } from '@interlock/storage';
import { createApp } from '../packages/server/src/app';
import {
  developmentConnection,
  type ConnectionConfig,
} from '../packages/server/src/connection';
import { appRouter } from '../packages/server/src/router';
import {
  allowedScopesForProcedure,
  procedureScopes,
  scopeAllowsProcedure,
} from '../packages/server/src/scopes';
import {
  SESSION_COOKIE_NAME,
  SessionStore,
  SignInRateLimiter,
} from '../packages/server/src/sessions';

const BOOTSTRAP_TOKEN = 'bootstrap-test-api-token-1234567890';
const PUBLIC_ORIGIN = 'https://interlock.example.test';

function makeHostedConnection(
  overrides: Partial<ConnectionConfig> = {},
): ConnectionConfig {
  return {
    ...developmentConnection(),
    engineUrl: PUBLIC_ORIGIN,
    publicUrlConfigured: true,
    hosted: true,
    requireToken: true,
    token: BOOTSTRAP_TOKEN,
    ...overrides,
  };
}

function createFixture(options?: {
  connection?: Partial<ConnectionConfig>;
  hosted?: boolean;
  now?: () => number;
}) {
  const store = new Store(':memory:');
  const engine = new Engine(store, process.cwd(), {
    clock: options?.now ? { now: options.now } : undefined,
  });
  const hosted = options?.hosted ?? true;
  const connection = hosted
    ? makeHostedConnection(options?.connection)
    : { ...developmentConnection(), ...options?.connection };
  const origin = hosted ? connection.engineUrl : 'http://127.0.0.1:4310';
  const sessions = hosted ? new SessionStore(options?.now) : undefined;
  const rateLimiter = hosted ? new SignInRateLimiter(options?.now) : undefined;
  const app = createApp(
    engine,
    connection,
    hosted
      ? {
          host: '127.0.0.1',
          internalOrigin: 'http://127.0.0.1:4310',
          publicUrl: connection.engineUrl,
        }
      : undefined,
    hosted ? { sessions, rateLimiter } : undefined,
  );
  const close = () => {
    engine.stop();
    store.close();
  };
  const query = (
    path: string,
    input?: unknown,
    headers: Record<string, string> = {},
  ) => {
    const qs =
      input === undefined
        ? ''
        : `?input=${encodeURIComponent(JSON.stringify(input))}`;
    return app.request(`${origin}/trpc/${path}${qs}`, { headers });
  };
  const mutate = (
    path: string,
    input?: unknown,
    headers: Record<string, string> = {},
  ) =>
    app.request(`${origin}/trpc/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(input ?? {}),
    });
  const api = (
    path: string,
    init: {
      method?: string;
      headers?: Record<string, string>;
      body?: unknown;
    } = {},
  ) =>
    app.request(`${origin}${path}`, {
      method: init.method ?? 'GET',
      headers: {
        ...(init.body !== undefined
          ? { 'content-type': 'application/json' }
          : {}),
        ...init.headers,
      },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });
  return { store, engine, connection, origin, app, close, query, mutate, api };
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

function extractCookiePair(setCookie: string | null): string {
  expect(setCookie).toBeTruthy();
  const pair = setCookie!.split(';')[0].trim();
  expect(pair.startsWith(`${SESSION_COOKIE_NAME}=`)).toBe(true);
  return pair;
}

describe('procedure scope coverage', () => {
  it('lists every appRouter procedure in procedureScopes with no stale entries', () => {
    const routerProcedures = Object.keys(appRouter._def.procedures).sort();
    const scopedProcedures = Object.keys(procedureScopes).sort();
    expect(scopedProcedures).toEqual(routerProcedures);

    // Unknown procedures default-deny to admin only.
    expect(allowedScopesForProcedure('unknown.procedure')).toEqual(['admin']);
    expect(scopeAllowsProcedure('execute', 'unknown.procedure')).toBe(false);
    expect(scopeAllowsProcedure('author', 'unknown.procedure')).toBe(false);
    expect(scopeAllowsProcedure('operate', 'unknown.procedure')).toBe(false);
    expect(scopeAllowsProcedure('admin', 'unknown.procedure')).toBe(true);
  });
});

describe('named access token CRUD and security', () => {
  it('creates ilk_ secrets once, hides digests, throttles lastUsedAt, and revokes cleanly', () => {
    let now = 1_700_000_000_000;
    const fixture = createFixture({ now: () => now });
    try {
      const first = fixture.engine.tokens.create({
        name: 'Worker A',
        scope: 'execute',
      });
      expect(first.secret.startsWith('ilk_')).toBe(true);
      expect(first.token).toEqual({
        id: first.token.id,
        name: 'Worker A',
        scope: 'execute',
        createdAt: new Date(now).toISOString(),
        lastUsedAt: null,
        revokedAt: null,
      });
      expect('digest' in first.token).toBe(false);

      now += 1000;
      const second = fixture.engine.tokens.create({
        name: 'Author B',
        scope: 'author',
      });

      const listed = fixture.engine.tokens.list();
      expect(listed.map((item) => item.id)).toEqual([
        second.token.id,
        first.token.id,
      ]);
      for (const item of listed) {
        expect('digest' in item).toBe(false);
        expect('secret' in item).toBe(false);
      }

      // First verify updates lastUsedAt; within 60s it stays throttled; after 60s it updates again.
      now += 5000;
      const usedAt1 = new Date(now).toISOString();
      expect(fixture.engine.tokens.verify(first.secret)).toEqual({
        tokenId: first.token.id,
        name: 'Worker A',
        scope: 'execute',
      });
      const findFirst = () =>
        fixture.engine.tokens.list(true).find((t) => t.id === first.token.id);
      expect(findFirst()?.lastUsedAt).toBe(usedAt1);

      now += 30_000;
      expect(fixture.engine.tokens.verify(first.secret)?.tokenId).toBe(
        first.token.id,
      );
      expect(findFirst()?.lastUsedAt).toBe(usedAt1);

      now += 30_000;
      const usedAt2 = new Date(now).toISOString();
      expect(fixture.engine.tokens.verify(first.secret)?.tokenId).toBe(
        first.token.id,
      );
      expect(findFirst()?.lastUsedAt).toBe(usedAt2);

      expect(fixture.engine.tokens.verify(undefined)).toBeUndefined();
      expect(fixture.engine.tokens.verify('ilk_invalid')).toBeUndefined();

      now += 1000;
      const revoked = fixture.engine.tokens.revoke(first.token.id);
      expect(revoked.revokedAt).toBe(new Date(now).toISOString());
      expect(fixture.engine.tokens.verify(first.secret)).toBeUndefined();
      expect(fixture.engine.tokens.list().map((t) => t.id)).toEqual([
        second.token.id,
      ]);
      expect(fixture.engine.tokens.list(true).map((t) => t.id)).toEqual([
        second.token.id,
        first.token.id,
      ]);
      expect(() => fixture.engine.tokens.revoke('missing-id')).toThrow(
        /Access token not found/,
      );
    } finally {
      fixture.close();
    }
  });
});

describe('scope enforcement across tRPC, HTTP API, and MCP', () => {
  it('enforces execute, author, operate, and admin scopes across /trpc and /api', async () => {
    const fixture = createFixture();
    try {
      const wf = fixture.engine.create('Scoped WF', '', blankDefinition());
      fixture.engine.memory.manage({
        action: 'configure',
        workflowId: wf.id,
        enabled: true,
      });
      fixture.engine.publish(wf.id);
      const started = fixture.engine.start(wf.id, { task: 'test' });
      const [availableWork] = fixture.engine.available(started.run.id);
      expect(availableWork).toBeTruthy();

      const execute = fixture.engine.tokens.create({
        name: 'exec-worker',
        scope: 'execute',
      });
      const author = fixture.engine.tokens.create({
        name: 'author-bot',
        scope: 'author',
      });
      const operate = fixture.engine.tokens.create({
        name: 'ops-bot',
        scope: 'operate',
      });
      const admin = fixture.engine.tokens.create({
        name: 'admin-user',
        scope: 'admin',
      });

      const expectForbidden = async (
        token: string,
        calls: Array<['query' | 'mutate', string, unknown?]>,
      ) => {
        for (const [kind, path, input] of calls) {
          const res =
            kind === 'query'
              ? await fixture.query(path, input, bearer(token))
              : await fixture.mutate(path, input, bearer(token));
          expect(res.status, `${kind} ${path}`).toBe(403);
        }
      };

      // Execute scope: allowed on work lifecycle, briefing, memory.work, launcher.poll, and /api/runs/:id.
      expect(
        (await fixture.query('connection', undefined, bearer(execute.secret)))
          .status,
      ).toBe(200);
      expect(
        (
          await fixture.query(
            'work.list',
            { runId: started.run.id },
            bearer(execute.secret),
          )
        ).status,
      ).toBe(200);
      const claimRes = await fixture.mutate(
        'work.claim',
        { workId: availableWork.id, workerId: 'worker-1' },
        bearer(execute.secret),
      );
      expect(claimRes.status).toBe(200);
      const claimToken = (
        (await claimRes.json()) as { result: { data: { token: string } } }
      ).result.data.token;
      expect(
        (
          await fixture.query(
            'runs.briefing',
            { id: started.run.id },
            bearer(execute.secret),
          )
        ).status,
      ).toBe(200);
      expect(
        (
          await fixture.mutate(
            'memory.work',
            { action: 'read', workId: availableWork.id, token: claimToken },
            bearer(execute.secret),
          )
        ).status,
      ).toBe(200);
      expect(
        (
          await fixture.mutate(
            'work.submit',
            {
              workId: availableWork.id,
              token: claimToken,
              output: { result: 'done' },
            },
            bearer(execute.secret),
          )
        ).status,
      ).toBe(200);
      expect(
        (
          await fixture.mutate(
            'launcher.poll',
            { profileId: 'p1', credential: 'bad', clientId: 'c1', waitMs: 0 },
            bearer(execute.secret),
          )
        ).status,
      ).not.toBe(403);
      expect(
        (
          await fixture.api(`/api/runs/${started.run.id}`, {
            headers: bearer(execute.secret),
          })
        ).status,
      ).toBe(200);

      await expectForbidden(execute.secret, [
        ['mutate', 'workflows.create', { name: 'Nope' }],
        ['query', 'variables.read', { action: 'list' }],
        ['mutate', 'memory.manage', { action: 'delete', id: 'n1' }],
        ['query', 'tokens.list'],
        ['mutate', 'runs.start', { workflowId: wf.id, input: {} }],
        [
          'mutate',
          'scripts.approve',
          { workflowId: wf.id, nodeId: 'n1', digest: 'abc' },
        ],
      ]);
      const execWorkflows = await fixture.api('/api/workflows', {
        headers: bearer(execute.secret),
      });
      expect(execWorkflows.status).toBe(403);
      expect(await execWorkflows.json()).toMatchObject({ code: 'forbidden' });
      const execStartRun = await fixture.api('/api/runs', {
        method: 'POST',
        headers: bearer(execute.secret),
        body: { workflowId: wf.id, input: {} },
      });
      expect(execStartRun.status).toBe(403);
      expect(await execStartRun.json()).toMatchObject({ code: 'forbidden' });
      expect(
        (
          await fixture.api('/api/runs', {
            method: 'POST',
            headers: bearer(execute.secret),
            body: { workflowId: 'missing-wf', input: {} },
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await fixture.api('/api/runs/missing-run', {
            headers: bearer(author.secret),
          })
        ).status,
      ).toBe(403);

      // Author scope: allowed on workflows/prompts/variables and GET /api/workflows.
      expect(
        (
          await fixture.mutate(
            'workflows.create',
            { name: 'Authored WF' },
            bearer(author.secret),
          )
        ).status,
      ).toBe(200);
      expect(
        (await fixture.query('prompts.list', undefined, bearer(author.secret)))
          .status,
      ).toBe(200);
      expect(
        (
          await fixture.query(
            'variables.read',
            { action: 'list' },
            bearer(author.secret),
          )
        ).status,
      ).toBe(200);
      expect(
        (
          await fixture.api('/api/workflows', {
            headers: bearer(author.secret),
          })
        ).status,
      ).toBe(200);

      await expectForbidden(author.secret, [
        ['mutate', 'runs.start', { workflowId: wf.id, input: {} }],
        ['mutate', 'work.claim', { workId: 'w1', workerId: 'worker' }],
        ['mutate', 'tokens.create', { name: 'sneaky', scope: 'admin' }],
        [
          'mutate',
          'scripts.approve',
          { workflowId: wf.id, nodeId: 'n1', digest: 'abc' },
        ],
      ]);
      expect(
        (
          await fixture.api('/api/runs', {
            method: 'POST',
            headers: bearer(author.secret),
            body: { workflowId: wf.id, input: {} },
          })
        ).status,
      ).toBe(403);

      // Operate scope: allowed on runs, requests, pauses, executors, and POST /api/runs.
      expect(
        (
          await fixture.mutate(
            'runs.start',
            { workflowId: wf.id, input: { task: 'ops' } },
            bearer(operate.secret),
          )
        ).status,
      ).toBe(200);
      for (const [path, input] of [
        ['runs.list', {}],
        ['requests.list', {}],
        ['pauses.list', {}],
        ['executors.settings', undefined],
        ['workflows.starters', undefined],
      ] as const) {
        expect(
          (await fixture.query(path, input, bearer(operate.secret))).status,
          path,
        ).toBe(200);
      }
      expect(
        (
          await fixture.query(
            'boards.settings',
            { id: 'missing-board' },
            bearer(operate.secret),
          )
        ).status,
      ).not.toBe(403);
      expect(
        (
          await fixture.mutate(
            'executors.manage',
            { action: 'settings' },
            bearer(operate.secret),
          )
        ).status,
      ).toBe(200);
      expect(
        (
          await fixture.api('/api/runs', {
            method: 'POST',
            headers: bearer(operate.secret),
            body: { workflowId: wf.id, input: { task: 'api' } },
          })
        ).status,
      ).toBe(202);

      await expectForbidden(operate.secret, [
        ['mutate', 'workflows.create', { name: 'Ops WF' }],
        ['query', 'variables.read', { action: 'list' }],
        ['mutate', 'work.claim', { workId: 'w1', workerId: 'worker' }],
        ['mutate', 'tokens.create', { name: 'ops-admin', scope: 'admin' }],
        [
          'mutate',
          'executors.manage',
          {
            action: 'save_settings',
            expectedRevision: 0,
            concurrency: { global: 2, perHarness: {} },
          },
        ],
        [
          'mutate',
          'scripts.approve',
          { workflowId: wf.id, nodeId: 'n1', digest: 'abc' },
        ],
      ]);
      expect(
        (
          await fixture.api('/api/boards', {
            method: 'POST',
            headers: bearer(operate.secret),
            body: { name: 'Ops Board', typeId: 'pipeline' },
          })
        ).status,
      ).toBe(403);

      // Admin token and bootstrap api-token succeed on tokens.*, scripts.*, and every scope.
      for (const secret of [admin.secret, BOOTSTRAP_TOKEN]) {
        const created = await fixture.mutate(
          'tokens.create',
          { name: 'temp-token', scope: 'execute' },
          bearer(secret),
        );
        expect(created.status).toBe(200);
        const createdData = (
          (await created.json()) as {
            result: { data: { token: { id: string }; secret: string } };
          }
        ).result.data;
        expect(createdData.secret.startsWith('ilk_')).toBe(true);
        expect(
          (await fixture.query('tokens.list', undefined, bearer(secret)))
            .status,
        ).toBe(200);
        expect(
          (
            await fixture.mutate(
              'tokens.revoke',
              { id: createdData.token.id },
              bearer(secret),
            )
          ).status,
        ).toBe(200);
        expect(
          (await fixture.query('scripts.settings', undefined, bearer(secret)))
            .status,
        ).toBe(200);
        expect(
          (
            await fixture.mutate(
              'workflows.create',
              { name: 'Admin WF' },
              bearer(secret),
            )
          ).status,
        ).toBe(200);
      }
    } finally {
      fixture.close();
    }
  });

  it('enforces token scopes over MCP HTTP transport', async () => {
    const fixture = createFixture({
      connection: { engineUrl: 'http://127.0.0.1:4310' },
    });
    const wf = fixture.engine.create('MCP WF', '', blankDefinition());
    fixture.engine.publish(wf.id);
    const execute = fixture.engine.tokens.create({
      name: 'mcp-exec',
      scope: 'execute',
    });
    const author = fixture.engine.tokens.create({
      name: 'mcp-author',
      scope: 'author',
    });
    const operate = fixture.engine.tokens.create({
      name: 'mcp-operate',
      scope: 'operate',
    });

    const server = serve({
      fetch: fixture.app.fetch,
      hostname: '127.0.0.1',
      port: 0,
    });
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No listener');
    const url = `http://127.0.0.1:${address.port}`;
    const clients: Client[] = [];
    const connect = async (token: string) => {
      const client = new Client({ name: 'scope-mcp', version: '1.0.0' });
      clients.push(client);
      await client.connect(
        new StreamableHTTPClientTransport(new URL(`${url}/mcp`), {
          requestInit: { headers: bearer(token) },
        }),
      );
      return client;
    };

    try {
      const execClient = await connect(execute.secret);
      expect(
        (await execClient.callTool({ name: 'list_work', arguments: {} }))
          .isError,
      ).not.toBe(true);
      expect(
        (
          await execClient.callTool({
            name: 'create_workflow',
            arguments: { name: 'Forbidden WF' },
          })
        ).isError,
      ).toBe(true);
      expect(
        (
          await execClient.callTool({
            name: 'start_run',
            arguments: { workflowId: wf.id, input: {} },
          })
        ).isError,
      ).toBe(true);

      const authorClient = await connect(author.secret);
      expect(
        (
          await authorClient.callTool({
            name: 'create_workflow',
            arguments: { name: 'Author MCP WF' },
          })
        ).isError,
      ).not.toBe(true);
      expect(
        (
          await authorClient.callTool({
            name: 'start_run',
            arguments: { workflowId: wf.id, input: {} },
          })
        ).isError,
      ).toBe(true);

      const operateClient = await connect(operate.secret);
      expect(
        (
          await operateClient.callTool({
            name: 'start_run',
            arguments: { workflowId: wf.id, input: { task: 'mcp' } },
          })
        ).isError,
      ).not.toBe(true);
      expect(
        (
          await operateClient.callTool({
            name: 'create_workflow',
            arguments: { name: 'Forbidden Ops WF' },
          })
        ).isError,
      ).toBe(true);
    } finally {
      await Promise.all(clients.map((client) => client.close()));
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fixture.close();
    }
  });

  it('supports named scoped tokens in local mode when requireToken is enabled', async () => {
    const fixture = createFixture({
      hosted: false,
      connection: { requireToken: true, token: BOOTSTRAP_TOKEN },
    });
    try {
      const author = fixture.engine.tokens.create({
        name: 'local-author',
        scope: 'author',
      });
      const namedAdmin = fixture.engine.tokens.create({
        name: 'local-admin',
        scope: 'admin',
      });
      expect(
        (
          await fixture.query(
            'workflows.list',
            undefined,
            bearer(author.secret),
          )
        ).status,
      ).toBe(200);
      expect(
        (await fixture.query('tokens.list', undefined, bearer(author.secret)))
          .status,
      ).toBe(403);
      for (const secret of [author.secret, namedAdmin.secret]) {
        const res = await fixture.query(
          'connection',
          undefined,
          bearer(secret),
        );
        expect(res.status).toBe(200);
        const body = (await res.json()) as {
          result: { data: { token?: string } };
        };
        expect(body.result.data.token).toBeUndefined();
      }
      const boot = (await (
        await fixture.query('connection', undefined, bearer(BOOTSTRAP_TOKEN))
      ).json()) as { result: { data: { token?: string } } };
      expect(boot.result.data.token).toBe(BOOTSTRAP_TOKEN);
    } finally {
      fixture.close();
    }
  });
});

describe('instant revocation for browser sessions, SSE streams, and long polls', () => {
  it('immediately invalidates browser sessions when a personal token is revoked', async () => {
    const fixture = createFixture();
    try {
      const personal = fixture.engine.tokens.create({
        name: 'Dan Laptop',
        scope: 'operate',
      });
      const signIn = await fixture.app.request(
        `${fixture.origin}/auth/sign-in`,
        {
          method: 'POST',
          headers: {
            origin: fixture.origin,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ token: personal.secret }),
        },
      );
      expect(signIn.status).toBe(200);
      expect(await signIn.json()).toEqual({
        signedIn: true,
        principal: { name: 'Dan Laptop', scope: 'operate' },
      });
      const cookie = extractCookiePair(signIn.headers.get('set-cookie'));

      const sessionBefore = await fixture.app.request(
        `${fixture.origin}/auth/session`,
        { headers: { cookie } },
      );
      expect(await sessionBefore.json()).toEqual({
        signedIn: true,
        principal: { name: 'Dan Laptop', scope: 'operate' },
      });

      // Cookie carries the token's scope on /trpc/*.
      expect((await fixture.query('runs.list', {}, { cookie })).status).toBe(
        200,
      );
      expect(
        (await fixture.query('tokens.list', undefined, { cookie })).status,
      ).toBe(403);

      // Revoke the personal token via admin endpoint.
      expect(
        (
          await fixture.mutate(
            'tokens.revoke',
            { id: personal.token.id },
            bearer(BOOTSTRAP_TOKEN),
          )
        ).status,
      ).toBe(200);

      // Session is immediately invalidated and /trpc returns 401.
      const sessionAfter = await fixture.app.request(
        `${fixture.origin}/auth/session`,
        { headers: { cookie } },
      );
      expect(await sessionAfter.json()).toEqual({ signedIn: false });
      expect((await fixture.query('runs.list', {}, { cookie })).status).toBe(
        401,
      );
    } finally {
      fixture.close();
    }
  });

  it('aborts an open /events SSE stream and an in-flight runs.wait long poll on revocation', async () => {
    const fixture = createFixture();
    try {
      const wf = fixture.engine.create('Wait WF', '', blankDefinition());
      fixture.engine.publish(wf.id);
      const started = fixture.engine.start(wf.id, { task: 'wait' });
      const briefing = fixture.engine.continuation.briefing({
        id: started.run.id,
        limit: 20,
      });

      const personal = fixture.engine.tokens.create({
        name: 'Watcher',
        scope: 'operate',
      });
      const signIn = await fixture.app.request(
        `${fixture.origin}/auth/sign-in`,
        {
          method: 'POST',
          headers: {
            origin: fixture.origin,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ token: personal.secret }),
        },
      );
      const cookie = extractCookiePair(signIn.headers.get('set-cookie'));

      const eventsRes = await fixture.app.request(`${fixture.origin}/events`, {
        headers: { cookie },
      });
      expect(eventsRes.status).toBe(200);
      const reader = eventsRes.body!.getReader();
      const firstChunk = await reader.read();
      expect(firstChunk.done).toBe(false);
      expect(new TextDecoder().decode(firstChunk.value)).toContain('connected');

      const waitPromise = fixture.query(
        'runs.wait',
        { id: started.run.id, cursor: briefing.cursor, timeoutMs: 30_000 },
        bearer(personal.secret),
      );
      const nextSseChunk = reader.read();

      await new Promise((resolve) => setTimeout(resolve, 25));
      const startedAt = Date.now();
      fixture.engine.tokens.revoke(personal.token.id);

      const [waitRes, sseEnd] = await Promise.all([waitPromise, nextSseChunk]);
      expect(Date.now() - startedAt).toBeLessThan(2000);
      expect(waitRes.status).toBe(401);
      expect(sseEnd.done).toBe(true);
    } finally {
      fixture.close();
    }
  });
});
