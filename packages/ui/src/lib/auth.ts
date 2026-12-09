import { createContext, useContext } from 'react';

type SignInResult =
  | { ok: true }
  | {
      ok: false;
      status: number;
      message: string;
      retryAfterSeconds?: number;
    };

export async function fetchAuthSession(): Promise<boolean> {
  const response = await fetch('/auth/session', {
    credentials: 'same-origin',
  });
  if (!response.ok) {
    throw new Error(`Session check failed (${response.status}).`);
  }
  const data = (await response.json()) as { signedIn?: unknown };
  return Boolean(data.signedIn);
}

export async function signInWithToken(token: string): Promise<SignInResult> {
  const response = await fetch('/auth/sign-in', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  });
  if (response.ok) return { ok: true };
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

export const HostedAuthContext = createContext<
  (() => Promise<void>) | undefined
>(undefined);

export function useHostedSignOut() {
  return useContext(HostedAuthContext);
}
