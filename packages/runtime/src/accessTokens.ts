import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import {
  AccessTokenRevokedError,
  InterlockError,
  accessTokenCreateSchema,
  type AccessTokenScope,
  type AccessTokenSummary,
  type AuthPrincipal,
} from '@interlock/core';
import type { Store } from '@interlock/storage';

const COLLECTION = 'accessTokens';
const LAST_USED_THROTTLE_MS = 60_000;

interface AccessTokenRecord {
  id: string;
  name: string;
  scope: AccessTokenScope;
  digest: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

function summarize(record: AccessTokenRecord): AccessTokenSummary {
  return {
    id: record.id,
    name: record.name,
    scope: record.scope,
    createdAt: record.createdAt,
    lastUsedAt: record.lastUsedAt,
    revokedAt: record.revokedAt,
  };
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** Named scoped access tokens, constant-time verification, and live revocation. */
export class AccessTokens {
  private readonly revokeListeners = new Set<(tokenId: string) => void>();
  private readonly activeRequests = new Map<string, Set<AbortController>>();

  constructor(
    private readonly store: Store,
    private readonly nowMs: () => number = () => Date.now(),
  ) {}

  create(input: { name: string; scope: AccessTokenScope }): {
    token: AccessTokenSummary;
    secret: string;
  } {
    const parsed = accessTokenCreateSchema.parse(input);
    const id = randomUUID();
    const secret = `ilk_${randomBytes(32).toString('base64url')}`;
    const record: AccessTokenRecord = {
      id,
      name: parsed.name,
      scope: parsed.scope,
      digest: sha256Hex(secret),
      createdAt: new Date(this.nowMs()).toISOString(),
      lastUsedAt: null,
      revokedAt: null,
    };
    this.store.put(COLLECTION, record);
    return { token: summarize(record), secret };
  }

  list(includeRevoked = false): AccessTokenSummary[] {
    return this.store
      .list<AccessTokenRecord>(COLLECTION)
      .filter((record) => includeRevoked || record.revokedAt === null)
      .sort(
        (a, b) =>
          b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id),
      )
      .map(summarize);
  }

  verify(candidate: string | undefined): AuthPrincipal | undefined {
    if (!candidate) return undefined;
    const candidateBuf = Buffer.from(sha256Hex(candidate), 'utf8');
    let matched: AccessTokenRecord | undefined;
    for (const record of this.store.list<AccessTokenRecord>(COLLECTION)) {
      if (record.revokedAt !== null) continue;
      const recordBuf = Buffer.from(record.digest, 'utf8');
      if (
        recordBuf.length === candidateBuf.length &&
        timingSafeEqual(candidateBuf, recordBuf)
      ) {
        matched = record;
      }
    }
    if (!matched) return undefined;
    const currentMs = this.nowMs();
    const lastUsedMs = matched.lastUsedAt
      ? Date.parse(matched.lastUsedAt)
      : Number.NaN;
    if (
      matched.lastUsedAt === null ||
      Number.isNaN(lastUsedMs) ||
      currentMs - lastUsedMs >= LAST_USED_THROTTLE_MS
    ) {
      this.store.put(COLLECTION, {
        ...matched,
        lastUsedAt: new Date(currentMs).toISOString(),
      });
    }
    return {
      tokenId: matched.id,
      name: matched.name,
      scope: matched.scope,
    };
  }

  revoke(id: string): AccessTokenSummary {
    const record = this.store.get<AccessTokenRecord>(COLLECTION, id);
    if (!record) throw new InterlockError('Access token not found');
    const updated =
      record.revokedAt === null
        ? { ...record, revokedAt: new Date(this.nowMs()).toISOString() }
        : record;
    if (record.revokedAt === null) {
      this.store.put(COLLECTION, updated);
    }
    const controllers = this.activeRequests.get(id);
    if (controllers) {
      this.activeRequests.delete(id);
      const reason = new AccessTokenRevokedError();
      for (const controller of controllers) {
        controller.abort(reason);
      }
    }
    for (const listener of [...this.revokeListeners]) {
      listener(id);
    }
    return summarize(updated);
  }

  onRevoke(listener: (tokenId: string) => void): () => void {
    this.revokeListeners.add(listener);
    return () => {
      this.revokeListeners.delete(listener);
    };
  }

  trackRequest(
    tokenId: string,
    requestSignal?: AbortSignal,
  ): { signal: AbortSignal; release: () => void } {
    if (tokenId === 'bootstrap') {
      return {
        signal: requestSignal ?? new AbortController().signal,
        release: () => {},
      };
    }
    const record = this.store.get<AccessTokenRecord>(COLLECTION, tokenId);
    if (!record || record.revokedAt !== null) {
      return {
        signal: AbortSignal.abort(new AccessTokenRevokedError()),
        release: () => {},
      };
    }
    const controller = new AbortController();
    let set = this.activeRequests.get(tokenId);
    if (!set) {
      set = new Set();
      this.activeRequests.set(tokenId, set);
    }
    set.add(controller);
    const signal = requestSignal
      ? AbortSignal.any([requestSignal, controller.signal])
      : controller.signal;
    const release = () => {
      const current = this.activeRequests.get(tokenId);
      if (!current) return;
      current.delete(controller);
      if (current.size === 0) {
        this.activeRequests.delete(tokenId);
      }
    };
    return { signal, release };
  }
}
