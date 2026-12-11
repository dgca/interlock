import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { ZodError } from 'zod';
import { InterlockError } from '@interlock/core';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { createMcpServer } from '@interlock/mcp';
import { streamSSE } from 'hono/streaming';
import { fetchRequestHandler } from '@trpc/server/adapters/fetch';
import { bodyLimit } from 'hono/body-limit';
import type { Engine } from '@interlock/runtime';
import { appRouter } from './router.js';
import type { ConnectionConfig } from './connection.js';
import { largeQueryProcedures } from './transport.js';
import {
  getRequestPrincipal,
  getRequestSignal,
  pageWithApiToken,
  requireApiToken,
  setRequestSignal,
  verifyBearerCredential,
} from './apiToken.js';
import {
  SessionStore,
  SignInRateLimiter,
  SlidingWindowRateLimiter,
} from './sessions.js';
import { createHttpApi } from './httpApi.js';
import { serveStatic } from '@hono/node-server/serve-static';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { isWildcardHost, urlHostname } from './listenAddress.js';

const largeQueryPaths = largeQueryProcedures.map(
  (procedure) => `/trpc/${procedure}`,
);

export function createApp(
  engine: Engine,
  connection?: ConnectionConfig,
  listener?: { host: string; internalOrigin: string; publicUrl: string | null },
  auth?: {
    sessions?: SessionStore;
    rateLimiter?: SignInRateLimiter;
    pairRateLimiter?: SlidingWindowRateLimiter | SignInRateLimiter;
    pairPollRateLimiter?: SignInRateLimiter;
  },
) {
  const app = new Hono();
  const hostnames = new Set(['127.0.0.1', 'localhost', '[::1]']);
  if (listener) {
    const host = urlHostname(listener.host);
    if (!isWildcardHost(host)) hostnames.add(host);
    if (listener.publicUrl) hostnames.add(new URL(listener.publicUrl).hostname);
  }
  const trustedOrigins = [
    'http://127.0.0.1:4310',
    'http://localhost:4310',
    // The Vite development server proxies the UI only from a checkout.
    ...((connection?.development ?? true)
      ? ['http://127.0.0.1:5173', 'http://localhost:5173']
      : []),
  ];
  // Read engineUrl per request: callers may set it after binding a port.
  const isAllowedOrigin = (origin: string) =>
    origin ===
      (connection?.engineUrl
        ? URL.parse(connection.engineUrl)?.origin
        : undefined) ||
    origin === listener?.internalOrigin ||
    trustedOrigins.includes(origin);
  const sessions = connection?.hosted
    ? (auth?.sessions ?? new SessionStore())
    : undefined;
  const rateLimiter = connection?.hosted
    ? (auth?.rateLimiter ?? new SignInRateLimiter())
    : undefined;
  const pairRateLimiter =
    auth?.pairRateLimiter ?? new SlidingWindowRateLimiter();
  const pairPollRateLimiter =
    auth?.pairPollRateLimiter ?? new SignInRateLimiter();
  app.use(
    '*',
    bodyLimit({
      maxSize: 2 * 1024 * 1024,
      onError: (c) =>
        c.text(
          'Request body exceeds the 2 MiB limit. Reduce the request size.',
          413,
          // Do not reuse a socket while the adapter drains the rejected body.
          { 'Keep-Alive': 'timeout=0' },
        ),
    }),
  );
  app.use('*', async (c, next) => {
    const header = c.req.header('host');
    const host =
      header === undefined
        ? new URL(c.req.url).hostname
        : parseHostHeader(header);
    if (!hostnames.has(host))
      return c.json(
        {
          error:
            'Local requests only. Set publicUrl to allow another hostname.',
        },
        403,
      );
    const origin = c.req.header('origin');
    if (origin && !isAllowedOrigin(origin))
      return c.json({ error: 'Untrusted origin' }, 403);
    await next();
  });
  const verifyNamedToken = (candidate: string) =>
    engine.tokens.verify(candidate);
  const trackTokenRequest: MiddlewareHandler = async (c, next) => {
    const principal = getRequestPrincipal(c.req.raw);
    if (!principal) {
      await next();
      return;
    }
    const tracked = engine.tokens.trackRequest(
      principal.tokenId,
      c.req.raw.signal,
    );
    setRequestSignal(c.req.raw, tracked.signal);
    try {
      await next();
    } finally {
      tracked.release();
    }
  };
  if (connection?.hosted && sessions && rateLimiter) {
    engine.tokens.onRevoke((tokenId) => sessions.revokeByTokenId(tokenId));
    const isSecureCookie = () => {
      try {
        return new URL(connection.engineUrl).protocol === 'https:';
      } catch {
        return false;
      }
    };
    app.get('/auth/session', (c) => {
      c.header('Cache-Control', 'no-store');
      const principal = sessions.verify(
        sessions.parseCookie(c.req.header('cookie')),
      );
      return c.json({
        signedIn: Boolean(principal),
        ...(principal
          ? { principal: { name: principal.name, scope: principal.scope } }
          : {}),
      });
    });
    app.post('/auth/sign-in', async (c) => {
      c.header('Cache-Control', 'no-store');
      const origin = c.req.header('origin');
      if (!origin || !isAllowedOrigin(origin))
        return c.json({ error: 'Missing or untrusted origin' }, 403);
      const rate = rateLimiter.check();
      if (!rate.allowed) {
        c.header('Retry-After', String(rate.retryAfterSeconds));
        return c.json(
          { error: 'Too many failed sign-in attempts. Try again later.' },
          429,
        );
      }
      let token: string | undefined;
      try {
        const body: unknown = await c.req.json();
        if (body && typeof body === 'object' && !Array.isArray(body)) {
          const candidate = (body as Record<string, unknown>).token;
          if (typeof candidate === 'string') token = candidate;
        }
      } catch {
        // Invalid JSON fails token verification.
      }
      const principal = verifyBearerCredential(
        token,
        connection,
        verifyNamedToken,
      );
      if (!principal) {
        rateLimiter.recordFailure();
        return c.json({ error: 'Invalid API token.' }, 401);
      }
      rateLimiter.recordSuccess();
      const id = sessions.create(principal);
      c.header(
        'Set-Cookie',
        sessions.formatSetCookie(id, { secure: isSecureCookie() }),
      );
      return c.json({
        signedIn: true,
        principal: { name: principal.name, scope: principal.scope },
      });
    });
    app.post('/auth/sign-out', (c) => {
      c.header('Cache-Control', 'no-store');
      const origin = c.req.header('origin');
      if (!origin || !isAllowedOrigin(origin))
        return c.json({ error: 'Missing or untrusted origin' }, 403);
      sessions.revoke(sessions.parseCookie(c.req.header('cookie')));
      c.header(
        'Set-Cookie',
        sessions.formatClearCookie({ secure: isSecureCookie() }),
      );
      return c.json({ signedIn: false });
    });
  }
  app.use(
    '/mcp',
    requireApiToken(connection, { verifyNamedToken }),
    trackTokenRequest,
  );
  app.use(
    '/mcp/*',
    requireApiToken(connection, { verifyNamedToken }),
    trackTokenRequest,
  );
  app.use(
    '/trpc/*',
    requireApiToken(connection, {
      sessions,
      allowCookie: true,
      isAllowedOrigin,
      verifyNamedToken,
    }),
    trackTokenRequest,
  );
  app.use(
    '/api',
    requireApiToken(connection, { verifyNamedToken }),
    trackTokenRequest,
  );
  app.use(
    '/api/*',
    requireApiToken(connection, { verifyNamedToken }),
    trackTokenRequest,
  );
  // EventSource cannot send headers, so local mode accepts ?token= and hosted mode uses cookies.
  app.use(
    '/events',
    requireApiToken(connection, {
      query: true,
      sessions,
      allowCookie: true,
      isAllowedOrigin,
      verifyNamedToken,
    }),
  );
  app.all('/mcp/:profile?', async (c) => {
    // There are no server-initiated messages or transport sessions to retain.
    if (c.req.method !== 'POST') {
      c.header('Allow', 'POST');
      return c.json(
        {
          jsonrpc: '2.0',
          error: { code: -32000, message: 'Method not allowed' },
          id: null,
        },
        405,
      );
    }
    const principal = getRequestPrincipal(c.req.raw);
    const signal = getRequestSignal(c.req.raw) ?? c.req.raw.signal;
    const path = c.req.param('profile');
    const header = c.req.header('x-interlock-mcp-profile');
    let mcp: ReturnType<typeof createMcpServer>;
    try {
      if (path && header && path !== header)
        throw new Error('The MCP profile path and header disagree.');
      mcp = createMcpServer(
        appRouter.createCaller({
          engine,
          connection,
          signal,
          ...(principal ? { principal } : {}),
          author: 'agent',
        }),
        path ?? header,
      );
    } catch (error) {
      return c.json(
        {
          jsonrpc: '2.0',
          error: { code: -32000, message: (error as Error).message },
          id: null,
        },
        path && !header ? 404 : 400,
      );
    }
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    try {
      await mcp.connect(transport);
      return await transport.handleRequest(c.req.raw);
    } finally {
      // JSON mode completes the response before handleRequest resolves.
      await mcp.close();
    }
  });
  app.get('/health', (c) => c.json({ ok: true }));
  app.post('/runners/pair', async (c) => {
    c.header('Cache-Control', 'no-store');
    const rate = pairRateLimiter.check();
    if (!rate.allowed) {
      c.header('Retry-After', String(rate.retryAfterSeconds));
      return c.json(
        {
          error: 'Too many pairing requests. Try again later.',
          code: 'rate_limited',
        },
        429,
      );
    }
    pairRateLimiter.recordFailure();
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json(
        { error: 'Body must be JSON', code: 'invalid_request' },
        400,
      );
    }
    try {
      return c.json(engine.executors.runners.request(body), 201);
    } catch (error) {
      if (error instanceof ZodError) {
        return c.json(
          {
            error: 'Invalid request',
            code: 'invalid_request',
            issues: error.issues.map(({ path, message }) => ({
              path: path.join('.'),
              message,
            })),
          },
          400,
        );
      }
      if (error instanceof InterlockError) {
        return c.json({ error: error.message, code: 'invalid_request' }, 400);
      }
      throw error;
    }
  });
  app.post('/runners/pair/:pairId/poll', async (c) => {
    c.header('Cache-Control', 'no-store');
    const rate = pairPollRateLimiter.check();
    if (!rate.allowed) {
      c.header('Retry-After', String(rate.retryAfterSeconds));
      return c.json(
        {
          error: 'Too many pairing poll attempts. Try again later.',
          code: 'rate_limited',
        },
        429,
      );
    }
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      pairPollRateLimiter.recordFailure();
      return c.json(
        { error: 'Body must be JSON', code: 'invalid_request' },
        400,
      );
    }
    try {
      const result = engine.executors.runners.poll(c.req.param('pairId'), body);
      if (!result) {
        pairPollRateLimiter.recordFailure();
        return c.json(
          { error: 'Pairing request not found', code: 'not_found' },
          404,
        );
      }
      pairPollRateLimiter.recordSuccess();
      return c.json(result);
    } catch (error) {
      if (error instanceof ZodError) {
        pairPollRateLimiter.recordFailure();
        return c.json(
          {
            error: 'Invalid request',
            code: 'invalid_request',
            issues: error.issues.map(({ path, message }) => ({
              path: path.join('.'),
              message,
            })),
          },
          400,
        );
      }
      throw error;
    }
  });
  app.route('/api', createHttpApi(engine, connection));
  app.all('/trpc/*', async (c) => {
    const principal = getRequestPrincipal(c.req.raw);
    const signal = getRequestSignal(c.req.raw) ?? c.req.raw.signal;
    return await fetchRequestHandler({
      endpoint: '/trpc',
      req: c.req.raw,
      router: appRouter,
      // Keep the query contract and legacy GET callers while accepting large bodies.
      allowMethodOverride: largeQueryPaths.includes(c.req.path),
      createContext: () => ({
        engine,
        connection,
        signal,
        ...(principal ? { principal } : {}),
        // The stdio MCP bridge identifies itself; other callers are people.
        ...(c.req.header('x-interlock-author') === 'agent'
          ? { author: 'agent' as const }
          : {}),
      }),
    });
  });
  app.get('/events', (c) => {
    const principal = getRequestPrincipal(c.req.raw);
    const tracked = principal
      ? engine.tokens.trackRequest(principal.tokenId, c.req.raw.signal)
      : undefined;
    const signal = tracked?.signal ?? c.req.raw.signal;
    return streamSSE(c, async (stream) => {
      const write = () => {
        void stream.writeSSE({ event: 'change', data: '{}' }).catch(() => {});
      };
      const unsubscribe = engine.subscribe(write);
      let wakeSleep: (() => void) | undefined;
      const stop = () => {
        unsubscribe();
        wakeSleep?.();
        if (!stream.aborted) stream.abort();
      };
      stream.onAbort(stop);
      signal.addEventListener('abort', stop, { once: true });
      const sleep = (ms: number) =>
        new Promise<void>((resolve) => {
          if (stream.aborted || signal.aborted) {
            resolve();
            return;
          }
          const done = () => {
            clearTimeout(timer);
            wakeSleep = undefined;
            resolve();
          };
          const timer = setTimeout(done, ms);
          wakeSleep = done;
        });
      try {
        if (!stream.aborted && !signal.aborted) {
          await stream.writeSSE({ event: 'connected', data: '{}' });
        }
        while (!stream.aborted && !signal.aborted) {
          await sleep(15000);
          if (!stream.aborted && !signal.aborted)
            await stream.writeSSE({ event: 'heartbeat', data: '{}' });
        }
      } finally {
        signal.removeEventListener('abort', stop);
        unsubscribe();
        tracked?.release();
      }
    });
  });
  return app;
}

function parseHostHeader(header: string) {
  if (!/^[^/?#@\\\s,]+$/.test(header)) return '';
  return URL.parse(`http://${header}`)?.hostname ?? '';
}

/** Serves the UI build; the page carries the API token as permitted by the connection. */
export function serveUi(
  app: Hono,
  ui: string,
  connection: ConnectionConfig | undefined,
) {
  const page = async (c: Context) => {
    c.header('Cache-Control', 'no-store');
    return c.html(
      pageWithApiToken(
        await readFile(resolve(ui, 'index.html'), 'utf8'),
        c.req.raw,
        connection,
      ),
    );
  };
  app.get('/', page);
  app.get('/index.html', page);
  app.get('*', serveStatic({ root: ui }));
  app.get('*', page);
}
