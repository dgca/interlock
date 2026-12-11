import { createHash, randomBytes } from 'node:crypto';
import type { AuthPrincipal } from '@interlock/core';

export const SESSION_COOKIE_NAME = 'interlock_session';
export const SESSION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
export const SESSION_IDLE_MS = 7 * 24 * 60 * 60 * 1000;

const DEFAULT_PRINCIPAL: AuthPrincipal = {
  tokenId: 'bootstrap',
  name: 'api-token',
  scope: 'admin',
};

interface SessionEntry {
  createdAt: number;
  lastSeenAt: number;
  principal: AuthPrincipal;
}

function digestSessionId(id: string): string {
  return createHash('sha256').update(id).digest('hex');
}

/** In-memory hosted-mode browser session store keyed by SHA-256 session digest. */
export class SessionStore {
  private readonly entries = new Map<string, SessionEntry>();
  private readonly now: () => number;

  constructor(now: () => number = () => Date.now()) {
    this.now = now;
  }

  create(principal: AuthPrincipal = DEFAULT_PRINCIPAL): string {
    const id = randomBytes(32).toString('base64url');
    const t = this.now();
    this.entries.set(digestSessionId(id), {
      createdAt: t,
      lastSeenAt: t,
      principal,
    });
    return id;
  }

  verify(sessionId: string | undefined): AuthPrincipal | undefined {
    if (!sessionId) return undefined;
    const digest = digestSessionId(sessionId);
    const entry = this.entries.get(digest);
    if (!entry) return undefined;
    const t = this.now();
    if (
      t - entry.createdAt >= SESSION_MAX_AGE_MS ||
      t - entry.lastSeenAt >= SESSION_IDLE_MS
    ) {
      this.entries.delete(digest);
      return undefined;
    }
    entry.lastSeenAt = t;
    return entry.principal;
  }

  revoke(sessionId: string | undefined): void {
    if (!sessionId) return;
    this.entries.delete(digestSessionId(sessionId));
  }

  revokeByTokenId(tokenId: string): number {
    let removed = 0;
    for (const [digest, entry] of this.entries) {
      if (entry.principal.tokenId === tokenId) {
        this.entries.delete(digest);
        removed += 1;
      }
    }
    return removed;
  }

  parseCookie(header: string | undefined): string | undefined {
    if (!header) return undefined;
    for (const part of header.split(';')) {
      const trimmed = part.trim();
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
      if (trimmed.slice(0, eq).trim() === SESSION_COOKIE_NAME) {
        const value = trimmed.slice(eq + 1).trim();
        return value || undefined;
      }
    }
    return undefined;
  }

  formatSetCookie(sessionId: string, options: { secure: boolean }): string {
    return `${SESSION_COOKIE_NAME}=${sessionId}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_MAX_AGE_MS / 1000}${options.secure ? '; Secure' : ''}`;
  }

  formatClearCookie(options: { secure: boolean }): string {
    return `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${options.secure ? '; Secure' : ''}`;
  }
}

/** Instance-wide exponential backoff for failed hosted sign-in attempts. */
export class SignInRateLimiter {
  private consecutiveFailures = 0;
  private nextAllowedAt = 0;
  private readonly now: () => number;

  constructor(now: () => number = () => Date.now()) {
    this.now = now;
  }

  check(): { allowed: true } | { allowed: false; retryAfterSeconds: number } {
    const t = this.now();
    if (t < this.nextAllowedAt) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(
          1,
          Math.ceil((this.nextAllowedAt - t) / 1000),
        ),
      };
    }
    return { allowed: true };
  }

  recordFailure(): void {
    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= 5) {
      const backoff = Math.min(
        30_000,
        1000 * 2 ** (this.consecutiveFailures - 5),
      );
      this.nextAllowedAt = this.now() + backoff;
    }
  }

  recordSuccess(): void {
    this.consecutiveFailures = 0;
    this.nextAllowedAt = 0;
  }
}

/** Sliding-window rate limiter for unauthenticated endpoints such as runner pairing. */
export class SlidingWindowRateLimiter {
  private readonly timestamps: number[] = [];

  constructor(
    private readonly maxRequests = 5,
    private readonly windowMs = 60_000,
    private readonly now: () => number = () => Date.now(),
  ) {}

  private prune(t: number): void {
    const cutoff = t - this.windowMs;
    while (this.timestamps.length > 0 && this.timestamps[0] <= cutoff) {
      this.timestamps.shift();
    }
  }

  check(): { allowed: true } | { allowed: false; retryAfterSeconds: number } {
    const t = this.now();
    this.prune(t);
    if (this.timestamps.length >= this.maxRequests) {
      const oldest = this.timestamps[0];
      return {
        allowed: false,
        retryAfterSeconds: Math.max(
          1,
          Math.ceil((oldest + this.windowMs - t) / 1000),
        ),
      };
    }
    return { allowed: true };
  }

  recordFailure(): void {
    const t = this.now();
    this.prune(t);
    this.timestamps.push(t);
  }
}
