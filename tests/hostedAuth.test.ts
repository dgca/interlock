import { once } from 'node:events';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { serve } from '@hono/node-server';
import { createClient } from '@interlock/client';
import { Store } from '@interlock/storage';
import { Engine } from '@interlock/runtime';
import { createApp, serveUi } from '../packages/server/src/app';
import { pageWithApiToken } from '../packages/server/src/apiToken';
import {
  connectionResponse,
  developmentConnection,
  type ConnectionConfig,
} from '../packages/server/src/connection';
import {
  SESSION_COOKIE_NAME,
  SESSION_IDLE_MS,
  SESSION_MAX_AGE_MS,
  SessionStore,
  SignInRateLimiter,
} from '../packages/server/src/sessions';
import { startServer } from '../packages/server/src/start';

const TEST_TOKEN = 'test-hosted-api-token-value-1234567890';
const PUBLIC_ORIGIN = 'https://interlock.example.test';

function extractCookiePair(setCookie: string | null): string {
  expect(setCookie).toBeTruthy();
  const pair = setCookie!.split(';')[0].trim();
  expect(pair.startsWith(`${SESSION_COOKIE_NAME}=`)).toBe(true);
  return pair;
}

function makeHostedConnection(
  overrides: Partial<ConnectionConfig> = {},
): ConnectionConfig {
  return {
    ...developmentConnection(),
    engineUrl: PUBLIC_ORIGIN,
    publicUrlConfigured: true,
    hosted: true,
    requireToken: true,
    token: TEST_TOKEN,
    ...overrides,
  };
}

function createHostedFixture(options?: {
  connection?: Partial<ConnectionConfig>;
  now?: () => number;
}) {
  const store = new Store(':memory:');
  const engine = new Engine(store, process.cwd());
  const connection = makeHostedConnection(options?.connection);
  const publicUrl = connection.engineUrl;
  const sessions = new SessionStore(options?.now);
  const rateLimiter = new SignInRateLimiter(options?.now);
  const app = createApp(
    engine,
    connection,
    {
      host: '127.0.0.1',
      internalOrigin: 'http://127.0.0.1:4310',
      publicUrl,
    },
    { sessions, rateLimiter },
  );
  const close = () => {
    engine.stop();
    store.close();
  };
  return { store, engine, connection, sessions, rateLimiter, app, close };
}

function mcpInitRequest(
  app: ReturnType<typeof createApp>,
  origin: string,
  headers: Record<string, string> = {},
) {
  return app.request(`${origin}/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...headers,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'hosted-auth-test', version: '1.0.0' },
      },
    }),
  });
}

describe('hosted mode authentication and sessions', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('signs in with a valid token, sets session cookie flags, and reports session status', async () => {
    const fixture = createHostedFixture();
    try {
      const signedOut = await fixture.app.request(
        `${PUBLIC_ORIGIN}/auth/session`,
      );
      expect(signedOut.status).toBe(200);
      expect(signedOut.headers.get('cache-control')).toBe('no-store');
      expect(await signedOut.json()).toEqual({ signedIn: false });

      const signIn = await fixture.app.request(
        `${PUBLIC_ORIGIN}/auth/sign-in`,
        {
          method: 'POST',
          headers: {
            origin: PUBLIC_ORIGIN,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ token: TEST_TOKEN }),
        },
      );
      expect(signIn.status).toBe(200);
      expect(signIn.headers.get('cache-control')).toBe('no-store');
      expect(await signIn.json()).toEqual({
        signedIn: true,
        principal: { name: 'api-token', scope: 'admin' },
      });

      const setCookie = signIn.headers.get('set-cookie');
      expect(setCookie).toBeTruthy();
      expect(setCookie).toContain(`${SESSION_COOKIE_NAME}=`);
      expect(setCookie).toContain('Path=/');
      expect(setCookie).toContain('HttpOnly');
      expect(setCookie).toContain('SameSite=Strict');
      expect(setCookie).toContain(`Max-Age=${SESSION_MAX_AGE_MS / 1000}`);
      expect(setCookie).toContain('; Secure');

      const cookie = extractCookiePair(setCookie);
      const signedIn = await fixture.app.request(
        `${PUBLIC_ORIGIN}/auth/session`,
        {
          headers: { cookie },
        },
      );
      expect(signedIn.status).toBe(200);
      expect(signedIn.headers.get('cache-control')).toBe('no-store');
      const sessionBody = (await signedIn.json()) as Record<string, unknown>;
      expect(sessionBody).toEqual({
        signedIn: true,
        principal: { name: 'api-token', scope: 'admin' },
      });
      expect(Object.keys(sessionBody).sort()).toEqual([
        'principal',
        'signedIn',
      ]);
    } finally {
      fixture.close();
    }
  });

  it('omits the Secure cookie attribute on plain HTTP hosted URLs', async () => {
    const httpOrigin = 'http://interlock.example.test';
    const fixture = createHostedFixture({
      connection: { engineUrl: httpOrigin },
    });
    try {
      const signIn = await fixture.app.request(`${httpOrigin}/auth/sign-in`, {
        method: 'POST',
        headers: {
          origin: httpOrigin,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ token: TEST_TOKEN }),
      });
      expect(signIn.status).toBe(200);
      const setCookie = signIn.headers.get('set-cookie');
      expect(setCookie).toContain('HttpOnly');
      expect(setCookie).toContain('SameSite=Strict');
      expect(setCookie).toContain('Path=/');
      expect(setCookie).not.toContain('Secure');
    } finally {
      fixture.close();
    }
  });

  it('authorizes /trpc and /events with session cookie, while /api, /mcp, and launchers stay bearer-only', async () => {
    const fixture = createHostedFixture();
    try {
      // Unauthenticated requests are rejected across all protected surfaces.
      expect(
        (await fixture.app.request(`${PUBLIC_ORIGIN}/trpc/connection`)).status,
      ).toBe(401);
      expect(
        (await fixture.app.request(`${PUBLIC_ORIGIN}/events`)).status,
      ).toBe(401);
      expect(
        (await fixture.app.request(`${PUBLIC_ORIGIN}/api/workflows`)).status,
      ).toBe(401);
      expect((await mcpInitRequest(fixture.app, PUBLIC_ORIGIN)).status).toBe(
        401,
      );
      expect(
        (
          await fixture.app.request(
            `${PUBLIC_ORIGIN}/api/launchers/profile-1/poll`,
            { method: 'POST', body: '{}' },
          )
        ).status,
      ).toBe(401);

      // Query tokens are never accepted on /events in hosted mode.
      expect(
        (
          await fixture.app.request(
            `${PUBLIC_ORIGIN}/events?token=${TEST_TOKEN}`,
          )
        ).status,
      ).toBe(401);

      // Sign in and obtain cookie.
      const signIn = await fixture.app.request(
        `${PUBLIC_ORIGIN}/auth/sign-in`,
        {
          method: 'POST',
          headers: {
            origin: PUBLIC_ORIGIN,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ token: TEST_TOKEN }),
        },
      );
      const cookie = extractCookiePair(signIn.headers.get('set-cookie'));

      // Cookie authorizes /trpc/* and /events.
      const trpcRes = await fixture.app.request(
        `${PUBLIC_ORIGIN}/trpc/connection`,
        {
          headers: { cookie },
        },
      );
      expect(trpcRes.status).toBe(200);
      const trpcBody = (await trpcRes.json()) as {
        result: { data: Record<string, unknown> };
      };
      expect(trpcBody.result.data.hosted).toBe(true);
      expect('token' in trpcBody.result.data).toBe(false);

      const eventsRes = await fixture.app.request(`${PUBLIC_ORIGIN}/events`, {
        headers: { cookie },
      });
      expect(eventsRes.status).toBe(200);
      await eventsRes.body?.cancel();

      // Cookie-only requests are rejected on /api, /mcp, and /api/launchers.
      expect(
        (
          await fixture.app.request(`${PUBLIC_ORIGIN}/api/workflows`, {
            headers: { cookie },
          })
        ).status,
      ).toBe(401);
      expect(
        (
          await mcpInitRequest(fixture.app, PUBLIC_ORIGIN, {
            cookie,
            origin: PUBLIC_ORIGIN,
          })
        ).status,
      ).toBe(401);
      expect(
        (
          await fixture.app.request(
            `${PUBLIC_ORIGIN}/api/launchers/profile-1/poll`,
            {
              method: 'POST',
              headers: {
                cookie,
                origin: PUBLIC_ORIGIN,
                'content-type': 'application/json',
              },
              body: '{}',
            },
          )
        ).status,
      ).toBe(401);

      // Bearer token works on /api, /mcp, and reaches launcher route logic.
      const bearer = { authorization: `Bearer ${TEST_TOKEN}` };
      expect(
        (
          await fixture.app.request(`${PUBLIC_ORIGIN}/api/workflows`, {
            headers: bearer,
          })
        ).status,
      ).toBe(200);
      expect(
        (await mcpInitRequest(fixture.app, PUBLIC_ORIGIN, bearer)).status,
      ).toBe(200);
      const launcherRes = await fixture.app.request(
        `${PUBLIC_ORIGIN}/api/launchers/profile-1/poll`,
        {
          method: 'POST',
          headers: {
            ...bearer,
            'content-type': 'application/json',
          },
          body: '{}',
        },
      );
      // Reaches the launcher handler (missing launcher credential, not API token rejection).
      expect(launcherRes.status).toBe(401);
      expect(await launcherRes.json()).toMatchObject({
        code: 'launcher_credential_missing',
      });
    } finally {
      fixture.close();
    }
  });

  it('never embeds the API token in hosted HTML and injects the hosted meta tag', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'interlock-hosted-ui-'));
    const fixture = createHostedFixture();
    try {
      const baseHtml =
        '<html><head><title>Interlock</title></head><body></body></html>';
      writeFileSync(join(dir, 'index.html'), baseHtml);
      serveUi(fixture.app, dir, fixture.connection);

      const direct = pageWithApiToken(
        baseHtml,
        new Request(`${PUBLIC_ORIGIN}/?token=${TEST_TOKEN}`, {
          headers: { authorization: `Bearer ${TEST_TOKEN}` },
        }),
        fixture.connection,
      );
      expect(direct).toContain('<meta name="interlock-hosted" content="1" />');
      expect(direct).not.toContain('interlock-api-token');
      expect(direct).not.toContain(TEST_TOKEN);

      for (const res of [
        await fixture.app.request(`${PUBLIC_ORIGIN}/`),
        await fixture.app.request(`${PUBLIC_ORIGIN}/?token=${TEST_TOKEN}`),
        await fixture.app.request(`${PUBLIC_ORIGIN}/`, {
          headers: { authorization: `Bearer ${TEST_TOKEN}` },
        }),
      ]) {
        expect(res.status).toBe(200);
        const html = await res.text();
        expect(html).toContain('<meta name="interlock-hosted" content="1" />');
        expect(html).not.toContain('interlock-api-token');
        expect(html).not.toContain(TEST_TOKEN);
      }
    } finally {
      fixture.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('omits token from connectionResponse in hosted mode and keeps it in local mode', () => {
    const hostedConn = makeHostedConnection();
    const hostedRes = connectionResponse(hostedConn, undefined);
    expect(hostedRes.hosted).toBe(true);
    expect('token' in hostedRes).toBe(false);

    const localConn: ConnectionConfig = {
      ...developmentConnection(),
      hosted: false,
      requireToken: true,
      token: TEST_TOKEN,
    };
    const localRes = connectionResponse(localConn, undefined);
    expect(localRes.hosted).toBe(false);
    expect(localRes.token).toBe(TEST_TOKEN);
  });

  it('prints hosted startup instructions without ?token= or the raw token', async () => {
    const root = realpathSync(
      mkdtempSync(join(tmpdir(), 'interlock-hosted-start-')),
    );
    const dataDir = join(root, 'data');
    const configPath = join(root, 'config.json');
    vi.stubEnv('HOME', root);
    vi.stubEnv('INTERLOCK_DATA_DIR', dataDir);
    vi.stubEnv('INTERLOCK_CONFIG', configPath);
    for (const name of [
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

    writeFileSync(
      configPath,
      JSON.stringify({ publicUrl: 'https://interlock.example.test' }),
    );
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const handle = await startServer({
      workdir: root,
      ui: root,
      port: 0,
      connection: developmentConnection(),
      handleSignals: false,
    });
    try {
      const output = logSpy.mock.calls.map((args) => args.join(' ')).join('\n');
      expect(output).toContain(
        'Interlock is running at https://interlock.example.test',
      );
      expect(output).toContain('Running in hosted mode (public URL).');
      expect(output).toContain(
        `Sign in with the API token from ${join(dataDir, 'keys', 'api-token')}.`,
      );
      expect(output).not.toContain('?token=');
      expect(handle.connection.token).toBeTruthy();
      expect(output).not.toContain(handle.connection.token!);
    } finally {
      await handle.stop();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('invalidates and clears the session on sign-out, and invalidates sessions on restart', async () => {
    const fixture = createHostedFixture();
    try {
      const signIn = await fixture.app.request(
        `${PUBLIC_ORIGIN}/auth/sign-in`,
        {
          method: 'POST',
          headers: {
            origin: PUBLIC_ORIGIN,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ token: TEST_TOKEN }),
        },
      );
      const cookie = extractCookiePair(signIn.headers.get('set-cookie'));

      expect(
        (
          await fixture.app.request(`${PUBLIC_ORIGIN}/trpc/connection`, {
            headers: { cookie },
          })
        ).status,
      ).toBe(200);

      const signOut = await fixture.app.request(
        `${PUBLIC_ORIGIN}/auth/sign-out`,
        {
          method: 'POST',
          headers: { origin: PUBLIC_ORIGIN, cookie },
        },
      );
      expect(signOut.status).toBe(200);
      expect(signOut.headers.get('cache-control')).toBe('no-store');
      expect(await signOut.json()).toEqual({ signedIn: false });
      const cleared = signOut.headers.get('set-cookie');
      expect(cleared).toContain(`${SESSION_COOKIE_NAME}=;`);
      expect(cleared).toContain('Max-Age=0');
      expect(cleared).toContain('HttpOnly');
      expect(cleared).toContain('SameSite=Strict');
      expect(cleared).toContain('; Secure');

      expect(
        (
          await fixture.app.request(`${PUBLIC_ORIGIN}/trpc/connection`, {
            headers: { cookie },
          })
        ).status,
      ).toBe(401);
      expect(
        await (
          await fixture.app.request(`${PUBLIC_ORIGIN}/auth/session`, {
            headers: { cookie },
          })
        ).json(),
      ).toEqual({ signedIn: false });

      // Sign in again, then simulate restart with a fresh app / SessionStore.
      const signIn2 = await fixture.app.request(
        `${PUBLIC_ORIGIN}/auth/sign-in`,
        {
          method: 'POST',
          headers: {
            origin: PUBLIC_ORIGIN,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ token: TEST_TOKEN }),
        },
      );
      const cookie2 = extractCookiePair(signIn2.headers.get('set-cookie'));
      const restartedApp = createApp(fixture.engine, fixture.connection, {
        host: '127.0.0.1',
        internalOrigin: 'http://127.0.0.1:4310',
        publicUrl: PUBLIC_ORIGIN,
      });
      expect(
        (
          await restartedApp.request(`${PUBLIC_ORIGIN}/trpc/connection`, {
            headers: { cookie: cookie2 },
          })
        ).status,
      ).toBe(401);
    } finally {
      fixture.close();
    }
  });

  it('expires sessions after 7 days of idle time and 30 days absolute lifetime', async () => {
    let now = 1_700_000_000_000;
    const fixture = createHostedFixture({ now: () => now });
    try {
      // Idle timeout test (7 days).
      const signIn1 = await fixture.app.request(
        `${PUBLIC_ORIGIN}/auth/sign-in`,
        {
          method: 'POST',
          headers: {
            origin: PUBLIC_ORIGIN,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ token: TEST_TOKEN }),
        },
      );
      const idleCookie = extractCookiePair(signIn1.headers.get('set-cookie'));

      now += SESSION_IDLE_MS - 1;
      expect(
        (
          await fixture.app.request(`${PUBLIC_ORIGIN}/trpc/connection`, {
            headers: { cookie: idleCookie },
          })
        ).status,
      ).toBe(200);

      // Advance a full idle window after last activity -> expired.
      now += SESSION_IDLE_MS;
      expect(
        (
          await fixture.app.request(`${PUBLIC_ORIGIN}/trpc/connection`, {
            headers: { cookie: idleCookie },
          })
        ).status,
      ).toBe(401);

      // Absolute timeout test (30 days even with regular activity).
      const signIn2 = await fixture.app.request(
        `${PUBLIC_ORIGIN}/auth/sign-in`,
        {
          method: 'POST',
          headers: {
            origin: PUBLIC_ORIGIN,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ token: TEST_TOKEN }),
        },
      );
      const absCookie = extractCookiePair(signIn2.headers.get('set-cookie'));
      const createdAt = now;

      // Stay active every 5 days up to day 25.
      const fiveDays = 5 * 24 * 60 * 60 * 1000;
      for (let i = 0; i < 5; i++) {
        now += fiveDays;
        expect(
          (
            await fixture.app.request(`${PUBLIC_ORIGIN}/trpc/connection`, {
              headers: { cookie: absCookie },
            })
          ).status,
        ).toBe(200);
      }

      // Cross 30-day absolute cap (only 5 days since last activity).
      now = createdAt + SESSION_MAX_AGE_MS;
      expect(
        (
          await fixture.app.request(`${PUBLIC_ORIGIN}/trpc/connection`, {
            headers: { cookie: absCookie },
          })
        ).status,
      ).toBe(401);
    } finally {
      fixture.close();
    }
  });

  it('enforces Origin CSRF checks on cookie mutations and auth endpoints, but not bearer requests', async () => {
    const fixture = createHostedFixture();
    try {
      // POST /auth/sign-in requires trusted Origin.
      expect(
        (
          await fixture.app.request(`${PUBLIC_ORIGIN}/auth/sign-in`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ token: TEST_TOKEN }),
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await fixture.app.request(`${PUBLIC_ORIGIN}/auth/sign-in`, {
            method: 'POST',
            headers: {
              origin: 'https://evil.example.test',
              'content-type': 'application/json',
            },
            body: JSON.stringify({ token: TEST_TOKEN }),
          })
        ).status,
      ).toBe(403);

      const signIn = await fixture.app.request(
        `${PUBLIC_ORIGIN}/auth/sign-in`,
        {
          method: 'POST',
          headers: {
            origin: PUBLIC_ORIGIN,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ token: TEST_TOKEN }),
        },
      );
      const cookie = extractCookiePair(signIn.headers.get('set-cookie'));

      // POST /auth/sign-out requires trusted Origin.
      expect(
        (
          await fixture.app.request(`${PUBLIC_ORIGIN}/auth/sign-out`, {
            method: 'POST',
            headers: { cookie },
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await fixture.app.request(`${PUBLIC_ORIGIN}/auth/sign-out`, {
            method: 'POST',
            headers: { origin: 'https://evil.example.test', cookie },
          })
        ).status,
      ).toBe(403);

      // Cookie-authenticated POST /trpc/... rejects missing or foreign Origin.
      expect(
        (
          await fixture.app.request(
            `${PUBLIC_ORIGIN}/trpc/workflows.createSummary`,
            {
              method: 'POST',
              headers: {
                cookie,
                'content-type': 'application/json',
              },
              body: JSON.stringify({ name: 'Missing origin' }),
            },
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await fixture.app.request(
            `${PUBLIC_ORIGIN}/trpc/workflows.createSummary`,
            {
              method: 'POST',
              headers: {
                cookie,
                origin: 'https://evil.example.test',
                'content-type': 'application/json',
              },
              body: JSON.stringify({ name: 'Foreign origin' }),
            },
          )
        ).status,
      ).toBe(403);

      // Cookie-authenticated POST /trpc/... with matching Origin succeeds.
      expect(
        (
          await fixture.app.request(
            `${PUBLIC_ORIGIN}/trpc/workflows.createSummary`,
            {
              method: 'POST',
              headers: {
                cookie,
                origin: PUBLIC_ORIGIN,
                'content-type': 'application/json',
              },
              body: JSON.stringify({ name: 'Trusted origin' }),
            },
          )
        ).status,
      ).toBe(200);

      // Bearer-authenticated POST /trpc/... succeeds without Origin.
      expect(
        (
          await fixture.app.request(
            `${PUBLIC_ORIGIN}/trpc/workflows.createSummary`,
            {
              method: 'POST',
              headers: {
                authorization: `Bearer ${TEST_TOKEN}`,
                'content-type': 'application/json',
              },
              body: JSON.stringify({ name: 'Bearer no origin' }),
            },
          )
        ).status,
      ).toBe(200);
    } finally {
      fixture.close();
    }
  });

  it('rate-limits failed sign-in attempts with exponential backoff capped at 30s without affecting bearer auth', async () => {
    let now = 1_700_000_000_000;
    const fixture = createHostedFixture({ now: () => now });
    const attempt = (token: string) =>
      fixture.app.request(`${PUBLIC_ORIGIN}/auth/sign-in`, {
        method: 'POST',
        headers: {
          origin: PUBLIC_ORIGIN,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ token }),
      });

    try {
      // First 5 failures return 401.
      for (let i = 0; i < 5; i++) {
        expect((await attempt('wrong-token')).status).toBe(401);
      }

      // Immediate 6th attempt returns 429 with Retry-After: 1.
      const blocked = await attempt('wrong-token');
      expect(blocked.status).toBe(429);
      expect(blocked.headers.get('retry-after')).toBe('1');

      // Bearer auth on /trpc is unaffected by sign-in rate limit.
      expect(
        (
          await fixture.app.request(`${PUBLIC_ORIGIN}/trpc/connection`, {
            headers: { authorization: `Bearer ${TEST_TOKEN}` },
          })
        ).status,
      ).toBe(200);

      // Exponential backoff doubles on subsequent failures after each cooldown, up to 30s cap.
      const expectedBackoffsSec = [2, 4, 8, 16, 30, 30];
      let waitMs = 1000;
      for (const expectedSec of expectedBackoffsSec) {
        now += waitMs;
        expect((await attempt('wrong-token')).status).toBe(401);
        const limited = await attempt('wrong-token');
        expect(limited.status).toBe(429);
        expect(limited.headers.get('retry-after')).toBe(String(expectedSec));
        waitMs = expectedSec * 1000;
      }

      // Valid token after cooldown succeeds and resets the failure counter.
      now += waitMs;
      expect((await attempt(TEST_TOKEN)).status).toBe(200);

      // 5 fresh failures are allowed again before hitting 429.
      for (let i = 0; i < 5; i++) {
        expect((await attempt('wrong-token')).status).toBe(401);
      }
      const blockedAgain = await attempt('wrong-token');
      expect(blockedAgain.status).toBe(429);
      expect(blockedAgain.headers.get('retry-after')).toBe('1');
    } finally {
      fixture.close();
    }
  });

  it('invokes createClient onUnauthorized callback on 401 responses', async () => {
    const fixture = createHostedFixture({
      connection: { engineUrl: 'http://127.0.0.1:4310' },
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
    try {
      const onUnauthorized = vi.fn();
      const client = createClient(url, { onUnauthorized });
      await expect(client.connection.query()).rejects.toThrow();
      expect(onUnauthorized).toHaveBeenCalledTimes(1);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fixture.close();
    }
  });

  it('preserves local mode token injection, /events?token=, and connectionResponse token', async () => {
    const store = new Store(':memory:');
    const engine = new Engine(store, process.cwd());
    const connection: ConnectionConfig = {
      ...developmentConnection(),
      hosted: false,
      requireToken: true,
      token: TEST_TOKEN,
    };
    const app = createApp(engine, connection);
    try {
      const html = '<html><head></head><body></body></html>';
      const injected = pageWithApiToken(
        html,
        new Request(`http://127.0.0.1:4310/?token=${TEST_TOKEN}`),
        connection,
      );
      expect(injected).toContain(
        `<meta name="interlock-api-token" content="${TEST_TOKEN}" />`,
      );
      expect(injected).not.toContain('interlock-hosted');

      const events = await app.request(
        `http://127.0.0.1:4310/events?token=${TEST_TOKEN}`,
      );
      expect(events.status).toBe(200);
      await events.body?.cancel();

      const conn = connectionResponse(connection, undefined);
      expect(conn.hosted).toBe(false);
      expect(conn.token).toBe(TEST_TOKEN);
    } finally {
      engine.stop();
      store.close();
    }
  });
});
