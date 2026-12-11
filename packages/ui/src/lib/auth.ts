import { createContext, useContext } from 'react';
import { accessTokenScopes, type AccessTokenScope } from '@interlock/core';

export type SessionPrincipal = {
  name: string;
  scope: AccessTokenScope;
};

export type AuthSession = {
  signedIn: boolean;
  principal?: SessionPrincipal;
};

type SignInResult =
  | { ok: true; principal?: SessionPrincipal }
  | {
      ok: false;
      status: number;
      message: string;
      retryAfterSeconds?: number;
    };

function parsePrincipal(value: unknown): SessionPrincipal | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return undefined;
  const { name, scope } = value as { name?: unknown; scope?: unknown };
  if (
    typeof name !== 'string' ||
    !name.trim() ||
    typeof scope !== 'string' ||
    !(accessTokenScopes as readonly string[]).includes(scope)
  ) {
    return undefined;
  }
  return { name, scope: scope as AccessTokenScope };
}

export async function fetchAuthSession(): Promise<AuthSession> {
  const response = await fetch('/auth/session', {
    credentials: 'same-origin',
  });
  if (!response.ok) {
    throw new Error(`Session check failed (${response.status}).`);
  }
  const raw: unknown = await response.json();
  const data =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : undefined;
  const signedIn = Boolean(data?.signedIn);
  const principal = signedIn ? parsePrincipal(data?.principal) : undefined;
  return principal ? { signedIn, principal } : { signedIn };
}

export async function signInWithToken(token: string): Promise<SignInResult> {
  const response = await fetch('/auth/sign-in', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  });
  if (response.ok) {
    let principal: SessionPrincipal | undefined;
    try {
      const body = (await response.json()) as { principal?: unknown };
      principal = parsePrincipal(body.principal);
    } catch {
      // Allow empty or non-JSON 200 responses.
    }
    return principal ? { ok: true, principal } : { ok: true };
  }
  if (response.status === 429) {
    const header = response.headers.get('Retry-After');
    const parsed = header ? Number.parseInt(header, 10) : Number.NaN;
    const retryAfterSeconds =
      Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
    return {
      ok: false,
      status: 429,
      ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
      message: retryAfterSeconds
        ? `Too many failed attempts. Try again in ${retryAfterSeconds} second${retryAfterSeconds === 1 ? '' : 's'}.`
        : 'Too many failed attempts. Try again later.',
    };
  }
  let message = 'Sign-in failed.';
  try {
    const body = (await response.json()) as { error?: unknown };
    if (typeof body.error === 'string' && body.error.trim())
      message = body.error;
  } catch {
    // Keep the fallback message for non-JSON error responses.
  }
  return { ok: false, status: response.status, message };
}

export async function signOutSession(): Promise<void> {
  await fetch('/auth/sign-out', {
    method: 'POST',
    credentials: 'same-origin',
  });
}

let unauthorizedListener: (() => void) | undefined;

export function setUnauthorizedListener(listener: (() => void) | undefined) {
  unauthorizedListener = listener;
}

export function notifyUnauthorized() {
  unauthorizedListener?.();
}

export type HostedAuthContextValue = {
  signOut: () => Promise<void>;
  principal?: SessionPrincipal;
};

export const HostedAuthContext = createContext<
  HostedAuthContextValue | undefined
>(undefined);

export function useHostedSignOut() {
  return useContext(HostedAuthContext)?.signOut;
}

export function useHostedPrincipal() {
  return useContext(HostedAuthContext)?.principal;
}
