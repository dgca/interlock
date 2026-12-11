import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import {
  InterlockError,
  runnerApproveSchema,
  runnerDenySchema,
  runnerPairPollSchema,
  runnerPairRequestSchema,
  type AccessTokenSummary,
  type ExecutorProfile,
  type PendingRunnerPairing,
  type RunnerHarness,
} from '@interlock/core';
import type { Engine } from '../index.js';
import type { PullLaunchers } from './pullLaunchers.js';

const PAIR_TTL_MS = 600_000;
const DECIDED_RETENTION_MS = 120_000;
const MAX_PENDING = 50;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

interface PairingEntry {
  pairId: string;
  pairSecretDigest: Buffer;
  code: string;
  normalizedCode: string;
  name: string;
  clientId: string;
  root: string;
  harnesses: RunnerHarness[];
  defaultHarness?: RunnerHarness;
  createdAt: string;
  createdAtMs: number;
  expiresAt: string;
  expiresAtMs: number;
  status: 'pending' | 'approved' | 'denied';
  decidedAtMs?: number;
  profileId?: string;
  token?: string;
}

export type RunnerPairPollResult =
  | { status: 'pending'; expiresAt: string }
  | { status: 'denied' }
  | { status: 'expired' }
  | { status: 'approved'; profileId: string; token: string };

function digestSecret(secret: string): Buffer {
  return createHash('sha256').update(secret).digest();
}

function generateCode(): string {
  const bytes = randomBytes(8);
  let chars = '';
  for (let i = 0; i < 8; i++) {
    chars += CODE_ALPHABET[bytes[i] & 31];
  }
  return `${chars.slice(0, 4)}-${chars.slice(4)}`;
}

function normalizeCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function isRunnerProfile(profile: ExecutorProfile): boolean {
  return (
    profile.harness === 'custom' &&
    profile.mode === 'launcher' &&
    profile.transport === 'pull' &&
    Boolean(profile.runner)
  );
}

function slugifyProfileId(
  name: string,
  clientId: string,
  existingProfiles: ExecutorProfile[],
  clientIdFor: (profileId: string) => string | undefined,
): string {
  const raw = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.-]+/g, '-')
    .replace(/^[^a-z0-9]+/, '')
    .replace(/-+$/, '')
    .slice(0, 72);
  const base = raw || 'runner';
  const byId = new Map(
    existingProfiles.map((profile) => [profile.id, profile]),
  );
  const canReuse = (existing: ExecutorProfile | undefined) =>
    !existing ||
    (isRunnerProfile(existing) && clientIdFor(existing.id) === clientId);
  if (canReuse(byId.get(base))) return base;
  for (let suffix = 2; suffix < 1000; suffix++) {
    const suffixText = `-${suffix}`;
    const candidate = `${base.slice(0, 80 - suffixText.length)}${suffixText}`;
    if (canReuse(byId.get(candidate))) return candidate;
  }
  return `runner-${randomBytes(4).toString('hex')}`;
}

/** In-memory device-code pairing store for remote pull runners. */
export class RunnerPairing {
  private readonly entries = new Map<string, PairingEntry>();

  constructor(
    private readonly engine: Engine,
    private readonly pull: PullLaunchers,
    private readonly nowMs: () => number = () => Date.now(),
  ) {}

  private prune() {
    const now = this.nowMs();
    for (const [pairId, entry] of this.entries) {
      if (entry.status === 'pending') {
        if (now >= entry.expiresAtMs + DECIDED_RETENTION_MS) {
          this.entries.delete(pairId);
        }
      } else if (
        entry.decidedAtMs !== undefined &&
        now >= entry.decidedAtMs + DECIDED_RETENTION_MS
      ) {
        entry.token = undefined;
        this.entries.delete(pairId);
      }
    }
  }

  private activePendingCount(now: number): number {
    let count = 0;
    for (const entry of this.entries.values()) {
      if (entry.status === 'pending' && now < entry.expiresAtMs) count++;
    }
    return count;
  }

  private uniqueCode(): { code: string; normalizedCode: string } {
    const activeCodes = new Set(
      [...this.entries.values()].map((entry) => entry.normalizedCode),
    );
    for (let attempt = 0; attempt < 20; attempt++) {
      const code = generateCode();
      const normalizedCode = normalizeCode(code);
      if (!activeCodes.has(normalizedCode)) return { code, normalizedCode };
    }
    const code = generateCode();
    return { code, normalizedCode: normalizeCode(code) };
  }

  request(input: unknown): {
    pairId: string;
    pairSecret: string;
    code: string;
    expiresAt: string;
  } {
    const parsed = runnerPairRequestSchema.parse(input);
    this.prune();
    const now = this.nowMs();
    if (this.activePendingCount(now) >= MAX_PENDING) {
      throw new InterlockError(
        'Too many pending runner pairing requests. Approve, deny, or wait for existing requests to expire.',
      );
    }
    const pairId = randomUUID();
    const pairSecret = randomBytes(32).toString('base64url');
    const { code, normalizedCode } = this.uniqueCode();
    const createdAtMs = now;
    const expiresAtMs = createdAtMs + PAIR_TTL_MS;
    const createdAt = new Date(createdAtMs).toISOString();
    const expiresAt = new Date(expiresAtMs).toISOString();
    this.entries.set(pairId, {
      pairId,
      pairSecretDigest: digestSecret(pairSecret),
      code,
      normalizedCode,
      name: parsed.name,
      clientId: parsed.clientId,
      root: parsed.root,
      harnesses: parsed.harnesses,
      ...(parsed.defaultHarness
        ? { defaultHarness: parsed.defaultHarness }
        : {}),
      createdAt,
      createdAtMs,
      expiresAt,
      expiresAtMs,
      status: 'pending',
    });
    return { pairId, pairSecret, code, expiresAt };
  }

  poll(pairId: string, input: unknown): RunnerPairPollResult | undefined {
    const parsed = runnerPairPollSchema.parse(input);
    this.prune();
    const entry = this.entries.get(pairId);
    if (!entry) return undefined;
    const candidateDigest = digestSecret(parsed.pairSecret);
    if (
      candidateDigest.length !== entry.pairSecretDigest.length ||
      !timingSafeEqual(candidateDigest, entry.pairSecretDigest)
    ) {
      return undefined;
    }
    if (entry.status === 'denied') return { status: 'denied' };
    if (entry.status === 'approved') {
      const profileId = entry.profileId;
      const token = entry.token;
      entry.token = undefined;
      this.entries.delete(pairId);
      if (!profileId || !token) return undefined;
      return { status: 'approved', profileId, token };
    }
    if (this.nowMs() >= entry.expiresAtMs) {
      return { status: 'expired' };
    }
    return { status: 'pending', expiresAt: entry.expiresAt };
  }

  list(): PendingRunnerPairing[] {
    this.prune();
    const now = this.nowMs();
    return [...this.entries.values()]
      .filter((entry) => entry.status === 'pending' && now < entry.expiresAtMs)
      .sort(
        (a, b) =>
          b.createdAtMs - a.createdAtMs || b.pairId.localeCompare(a.pairId),
      )
      .map((entry) => ({
        pairId: entry.pairId,
        code: entry.code,
        name: entry.name,
        clientId: entry.clientId,
        root: entry.root,
        harnesses: [...entry.harnesses],
        ...(entry.defaultHarness
          ? { defaultHarness: entry.defaultHarness }
          : {}),
        createdAt: entry.createdAt,
        expiresAt: entry.expiresAt,
      }));
  }

  private findPending(input: { code?: string; pairId?: string }): PairingEntry {
    this.prune();
    let byId: PairingEntry | undefined;
    if (input.pairId) byId = this.entries.get(input.pairId);
    let byCode: PairingEntry | undefined;
    if (input.code) {
      const target = normalizeCode(input.code);
      for (const entry of this.entries.values()) {
        if (entry.normalizedCode === target) {
          byCode = entry;
          break;
        }
      }
    }
    if (input.pairId && input.code && byId !== byCode) {
      throw new InterlockError('Pairing code and pairId do not match');
    }
    const entry = byId ?? byCode;
    if (!entry) {
      throw new InterlockError('Pairing request not found or expired');
    }
    if (entry.status !== 'pending') {
      throw new InterlockError(
        `Pairing request has already been ${entry.status}`,
      );
    }
    if (this.nowMs() >= entry.expiresAtMs) {
      throw new InterlockError('Pairing request has expired');
    }
    return entry;
  }

  approve(input: unknown): {
    profile: ExecutorProfile;
    token: AccessTokenSummary;
  } {
    const parsed = runnerApproveSchema.parse(input);
    const entry = this.findPending(parsed);
    const name = parsed.name ?? entry.name;
    const profiles = this.engine.executors.profiles();
    let profileId: string;
    if (parsed.profileId) {
      const existing = profiles.find((p) => p.id === parsed.profileId);
      if (existing && !isRunnerProfile(existing)) {
        throw new InterlockError(
          `Executor profile "${parsed.profileId}" already exists and is not a remote runner profile`,
        );
      }
      profileId = parsed.profileId;
    } else {
      profileId = slugifyProfileId(name, entry.clientId, profiles, (id) =>
        this.pull.clientIdFor(id),
      );
    }
    const existing = profiles.find((p) => p.id === profileId);
    const runnerHarness: RunnerHarness | undefined =
      parsed.runnerHarness ?? entry.defaultHarness ?? entry.harnesses[0];
    const existingBase = existing
      ? Object.fromEntries(
          Object.entries(existing).filter(([key]) => key !== 'revision'),
        )
      : {};
    const profile = this.engine.executors.saveProfile({
      ...existingBase,
      id: profileId,
      harness: 'custom',
      name,
      enabled: true,
      mode: 'launcher',
      transport: 'pull',
      runner: true,
      ...(runnerHarness ? { runnerHarness } : {}),
      expectedRevision: existing?.revision ?? 0,
    });
    const created = this.engine.tokens.create({
      name: `runner: ${name}`.slice(0, 120),
      scope: 'execute',
    });
    const { previousTokenId } = this.pull.bindRunnerToken(
      profileId,
      created.token.id,
      {
        clientId: entry.clientId,
        harnesses: entry.harnesses,
        root: entry.root,
      },
    );
    if (previousTokenId && previousTokenId !== created.token.id) {
      try {
        this.engine.tokens.revoke(previousTokenId);
      } catch {
        // Ignore if the displaced token was already deleted.
      }
    }
    entry.status = 'approved';
    entry.decidedAtMs = this.nowMs();
    entry.profileId = profileId;
    entry.token = created.secret;
    return { profile, token: created.token };
  }

  deny(input: unknown): { denied: true } {
    const parsed = runnerDenySchema.parse(input);
    const entry = this.findPending(parsed);
    entry.status = 'denied';
    entry.decidedAtMs = this.nowMs();
    return { denied: true };
  }
}
