import { timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import type { Context, MiddlewareHandler } from 'hono';
import type { AuthPrincipal } from '@interlock/core';
import type { ConnectionConfig } from './connection.js';
import { urlHostname } from './listenAddress.js';
import type { SessionStore } from './sessions.js';

const BOOTSTRAP_PRINCIPAL: AuthPrincipal = {
  tokenId: 'bootstrap',
  name: 'api-token',
  scope: 'admin',
};

const requestPrincipals = new WeakMap<Request, AuthPrincipal>();
const requestSignals = new WeakMap<Request, AbortSignal>();

/** Records the verified principal for the current request. */
function setRequestPrincipal(request: Request, principal: AuthPrincipal): void {
  requestPrincipals.set(request, principal);
}

/** Reads the verified principal for the current request, if authenticated. */
export function getRequestPrincipal(
  request: Request,
): AuthPrincipal | undefined {
  return requestPrincipals.get(request);
}

/** Records a token-tracked abort signal for the current request. */
export function setRequestSignal(request: Request, signal: AbortSignal): void {
  requestSignals.set(request, signal);
}

/** Reads a token-tracked abort signal for the current request, if any. */
export function getRequestSignal(request: Request): AbortSignal | undefined {
  return requestSignals.get(request);
}

/** Parses INTERLOCK_REQUIRE_TOKEN. Unset or empty keeps the 0.2 default: not required. */
export function parseRequireToken(value = process.env.INTERLOCK_REQUIRE_TOKEN) {
  const normalized = value?.trim().toLowerCase() ?? '';
  if (['', '0', 'false', 'no', 'off'].includes(normalized)) return false;
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  throw new Error(
    `INTERLOCK_REQUIRE_TOKEN must be 1 or 0 (true or false); received ${JSON.stringify(value)}.`,
  );
}

/** Whether a listen address stays on this machine. Anything else requires the token. */
export function isLoopback(hostname: string) {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (isIP(host) === 6 && !host.includes('%')) {
    const canonical = urlHostname(host);
    return (
      canonical === '[::1]' ||
      /^\[::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}\]$/.test(canonical)
    );
  }
  return host === 'localhost' || (isIP(host) === 4 && host.startsWith('127.'));
}

/** Constant-time comparison for API tokens. */
function verifyApiToken(candidate: string | undefined, token: string): boolean {
  if (!candidate) return false;
  const a = Buffer.from(candidate),
    b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Verifies either the bootstrap API token or a named access token. */
export function verifyBearerCredential(
  candidate: string | undefined,
  connection: ConnectionConfig | undefined,
  verifyNamedToken?: (candidate: string) => AuthPrincipal | undefined,
): AuthPrincipal | undefined {
  if (!candidate) return undefined;
  if (connection?.token && verifyApiToken(candidate, connection.token)) {
    return BOOTSTRAP_PRINCIPAL;
  }
  return verifyNamedToken?.(candidate);
}

function bearerToken(request: Request): string | undefined {
  return /^Bearer\s+(\S+)\s*$/i.exec(
    request.headers.get('authorization') ?? '',
  )?.[1];
}

function authenticateRequest(
  request: Request,
  connection: ConnectionConfig | undefined,
  verifyNamedToken?: (candidate: string) => AuthPrincipal | undefined,
  { query = false } = {},
): AuthPrincipal | undefined {
  const fromHeader = verifyBearerCredential(
    bearerToken(request),
    connection,
    verifyNamedToken,
  );
  if (fromHeader) return fromHeader;
  if (!query) return undefined;
  return verifyBearerCredential(
    new URL(request.url).searchParams.get('token') ?? undefined,
    connection,
    verifyNamedToken,
  );
}

/**
 * Whether a request presents the bootstrap API token. Clients send `Authorization: Bearer`;
 * the browser event stream and the UI page link may pass `?token=` instead.
 */
function presentsApiToken(
  request: Request,
  token: string,
  { query = false } = {},
) {
  if (verifyApiToken(bearerToken(request), token)) return true;
  return (
    query &&
    verifyApiToken(new URL(request.url).searchParams.get('token') ?? '', token)
  );
}

/** Rejects requests without a valid credential when the connection requires one. */
export function requireApiToken(
  connection: ConnectionConfig | undefined,
  options: {
    query?: boolean;
    sessions?: SessionStore;
    allowCookie?: boolean;
    isAllowedOrigin?: (origin: string) => boolean;
    verifyNamedToken?: (candidate: string) => AuthPrincipal | undefined;
    onPrincipal?: (c: Context, principal: AuthPrincipal) => void;
  } = {},
): MiddlewareHandler {
  const recordPrincipal = (c: Context, principal: AuthPrincipal) => {
    setRequestPrincipal(c.req.raw, principal);
    options.onPrincipal?.(c, principal);
  };
  return async (c, next) => {
    if (connection?.hosted) {
      const bearerPrincipal = authenticateRequest(
        c.req.raw,
        connection,
        options.verifyNamedToken,
        { query: false },
      );
      if (bearerPrincipal) {
        recordPrincipal(c, bearerPrincipal);
        await next();
        return;
      }
      if (options.allowCookie && options.sessions) {
        const sessionId = options.sessions.parseCookie(c.req.header('cookie'));
        const sessionPrincipal = options.sessions.verify(sessionId);
        if (sessionPrincipal) {
          if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
            const origin = c.req.header('origin');
            if (!origin || !options.isAllowedOrigin?.(origin)) {
              return c.json({ error: 'Missing or untrusted origin' }, 403);
            }
          }
          recordPrincipal(c, sessionPrincipal);
          await next();
          return;
        }
      }
      c.header('WWW-Authenticate', 'Bearer realm="interlock"');
      return c.json(
        {
          error:
            'Interlock API token required. Sign in through the browser, set INTERLOCK_API_TOKEN for CLI or interlock mcp commands, or send Authorization: Bearer <token>.',
        },
        401,
      );
    }
    if (connection?.requireToken) {
      const principal = authenticateRequest(
        c.req.raw,
        connection,
        options.verifyNamedToken,
        options,
      );
      if (!principal) {
        c.header('WWW-Authenticate', 'Bearer realm="interlock"');
        return c.json(
          {
            error:
              'Interlock API token required. Send Authorization: Bearer <token>. The interlock command reads the token automatically; copy HTTP client configuration from Connect with MCP, or open the UI link printed at startup.',
          },
          401,
        );
      }
      recordPrincipal(c, principal);
    }
    await next();
  };
}

/**
 * Adds the token to the UI page in local mode, or marks the page as hosted.
 * Hosted pages never embed the API token; browsers sign in via session cookie.
 */
export function pageWithApiToken(
  html: string,
  request: Request,
  connection: ConnectionConfig | undefined,
) {
  if (connection?.hosted) {
    return html.replace(
      '</head>',
      '<meta name="interlock-hosted" content="1" /></head>',
    );
  }
  const token = connection?.token;
  if (
    !token ||
    (connection.requireToken &&
      !presentsApiToken(request, token, { query: true }))
  )
    return html;
  return html.replace(
    '</head>',
    `<meta name="interlock-api-token" content="${token}" /></head>`,
  );
}
