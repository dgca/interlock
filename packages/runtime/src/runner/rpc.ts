import type {
  Json,
  ModelUsage,
  TranscriptEvent,
  WorkRequest,
} from '@interlock/core';
import type { LeasedLauncherOperation } from '@interlock/core/launcherClient';
import type { RunnerHarnessId } from './config.js';

/** Fatal authentication error (e.g. revoked token or invalid credential). */
export class RunnerAuthError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'RunnerAuthError';
  }
}

/** Non-auth HTTP or tRPC failure returned by the Interlock engine. */
export class RunnerHttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'RunnerHttpError';
  }
}

export interface PairCreateRequest {
  name: string;
  clientId: string;
  root: string;
  harnesses: RunnerHarnessId[];
  defaultHarness?: RunnerHarnessId;
}

export interface PairCreateResponse {
  pairId: string;
  pairSecret: string;
  code: string;
  expiresAt: string;
}

export type PairPollResponse =
  | { status: 'pending'; expiresAt: string }
  | { status: 'approved'; profileId: string; token: string }
  | { status: 'denied' }
  | { status: 'expired' };

export interface PollOperationsResponse {
  operations: LeasedLauncherOperation[];
  leaseMs: number;
}

/** Validate and normalize an HTTP/HTTPS Interlock engine base URL. */
export function normalizeRunnerUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('Engine URL must not be empty.');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch (error) {
    throw new Error(`Invalid engine URL "${raw}": must be HTTP or HTTPS.`, {
      cause: error,
    });
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(
      `Unsupported engine URL protocol "${parsed.protocol}". Use http:// or https://.`,
    );
  }
  if (parsed.username || parsed.password) {
    throw new Error('Engine URL must not contain embedded credentials.');
  }
  if (parsed.search || parsed.hash) {
    throw new Error('Engine URL must not contain query parameters or a hash.');
  }
  const pathname = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${pathname}`;
}

async function parseErrorBody(res: Response): Promise<{
  message: string;
  code?: string;
}> {
  const text = await res.text().catch(() => '');
  if (!text) return { message: `HTTP ${res.status}` };
  try {
    const parsed = JSON.parse(text) as {
      error?: string | { message?: string; data?: { code?: string } };
      message?: string;
      code?: string;
    };
    if (typeof parsed.error === 'string') {
      return { message: parsed.error, code: parsed.code };
    }
    if (parsed.error && typeof parsed.error === 'object') {
      return {
        message: parsed.error.message ?? `HTTP ${res.status}`,
        code: parsed.error.data?.code ?? parsed.code,
      };
    }
    if (typeof parsed.message === 'string') {
      return { message: parsed.message, code: parsed.code };
    }
  } catch {
    // Plain text error body.
  }
  return { message: text.slice(0, 500) };
}

function isFatalAuthFailure(status: number, code?: string): boolean {
  return (
    status === 401 || (status === 403 && code === 'launcher_credential_invalid')
  );
}

/** Public pairing request (no bearer token required). */
export async function requestPairing(
  baseUrl: string,
  body: PairCreateRequest,
  options: { fetchImpl?: typeof fetch; signal?: AbortSignal } = {},
): Promise<PairCreateResponse> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const res = await fetchImpl(`${baseUrl}/runners/pair`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify(body),
    signal: options.signal,
  });
  if (!res.ok) {
    const err = await parseErrorBody(res);
    throw new RunnerHttpError(
      `Pairing request failed (${res.status}): ${err.message}`,
      res.status,
      err.code,
    );
  }
  return (await res.json()) as PairCreateResponse;
}

/** Public pairing poll (authenticated by per-request pairSecret). */
export async function pollPairing(
  baseUrl: string,
  pairId: string,
  pairSecret: string,
  options: { fetchImpl?: typeof fetch; signal?: AbortSignal } = {},
): Promise<PairPollResponse> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const res = await fetchImpl(
    `${baseUrl}/runners/pair/${encodeURIComponent(pairId)}/poll`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({ pairSecret }),
      signal: options.signal,
    },
  );
  if (!res.ok) {
    const err = await parseErrorBody(res);
    throw new RunnerHttpError(
      `Pairing poll failed (${res.status}): ${err.message}`,
      res.status,
      err.code,
    );
  }
  return (await res.json()) as PairPollResponse;
}

/**
 * Direct HTTP + tRPC client for the remote runner daemon. Uses fetch directly
 * so @interlock/runtime stays free of any @interlock/client or @interlock/server
 * package dependency.
 */
export class RunnerRpcClient {
  constructor(
    private readonly baseUrl: string,
    private readonly profileId: string,
    private readonly token: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private headers(): Record<string, string> {
    return {
      authorization: `Bearer ${this.token}`,
      'content-type': 'application/json',
      accept: 'application/json',
    };
  }

  private async postApi<T>(
    path: string,
    body: unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify(body),
      signal,
    });
    if (!res.ok) {
      const err = await parseErrorBody(res);
      if (isFatalAuthFailure(res.status, err.code)) {
        throw new RunnerAuthError(err.message, res.status, err.code);
      }
      throw new RunnerHttpError(err.message, res.status, err.code);
    }
    return (await res.json()) as T;
  }

  private async trpcMutate<T>(
    procedure: string,
    input: unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    const res = await this.fetchImpl(`${this.baseUrl}/trpc/${procedure}`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify(input),
      signal,
    });
    if (!res.ok) {
      const err = await parseErrorBody(res);
      if (
        res.status === 401 ||
        err.code === 'UNAUTHORIZED' ||
        isFatalAuthFailure(res.status, err.code)
      ) {
        throw new RunnerAuthError(err.message, res.status, err.code);
      }
      throw new RunnerHttpError(err.message, res.status, err.code);
    }
    const payload = (await res.json()) as {
      result?: { data: T };
      error?: { message?: string; data?: { code?: string } };
    };
    if (payload.error) {
      const code = payload.error.data?.code;
      const message = payload.error.message ?? `tRPC error on ${procedure}`;
      if (code === 'UNAUTHORIZED') {
        throw new RunnerAuthError(message, 401, code);
      }
      throw new RunnerHttpError(message, 400, code);
    }
    if (!payload.result) {
      throw new RunnerHttpError(
        `Malformed tRPC response for ${procedure}`,
        500,
      );
    }
    return payload.result.data;
  }

  pollOperations(
    input: {
      clientId: string;
      waitMs?: number;
      limit?: number;
      capabilities?: {
        harnesses: RunnerHarnessId[];
        root: string;
        runFolders?: 1;
      };
    },
    signal?: AbortSignal,
  ): Promise<PollOperationsResponse> {
    return this.postApi<PollOperationsResponse>(
      `/api/launchers/${encodeURIComponent(this.profileId)}/poll`,
      input,
      signal,
    );
  }

  completeOperation(
    operationId: string,
    leaseToken: string,
    result: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<{ operationId: string; accepted: boolean; late?: boolean }> {
    return this.postApi(
      `/api/launchers/${encodeURIComponent(this.profileId)}/operations/${encodeURIComponent(operationId)}/complete`,
      { leaseToken, result },
      signal,
    );
  }

  failOperation(
    operationId: string,
    leaseToken: string,
    error: string,
    retryable = false,
    signal?: AbortSignal,
  ): Promise<{ operationId: string; requeued: boolean }> {
    return this.postApi(
      `/api/launchers/${encodeURIComponent(this.profileId)}/operations/${encodeURIComponent(operationId)}/fail`,
      { leaseToken, error: error.slice(0, 2000), retryable },
      signal,
    );
  }

  appendTranscript(
    workId: string,
    events: TranscriptEvent[],
    signal?: AbortSignal,
  ): Promise<{ accepted?: number }> {
    return this.postApi(
      `/api/launchers/${encodeURIComponent(this.profileId)}/transcript`,
      { workId, events },
      signal,
    );
  }

  claimWork(
    input: {
      workId: string;
      workerId: string;
      claimTicket?: string;
      freshContext: boolean;
      tools: string[];
      skills: string[];
      session?: { executorId: string; sessionId: string };
      leaseSeconds?: number;
    },
    signal?: AbortSignal,
  ): Promise<WorkRequest> {
    return this.trpcMutate<WorkRequest>('work.claim', input, signal);
  }

  renewWork(
    workId: string,
    token: string,
    leaseSeconds?: number,
    signal?: AbortSignal,
  ): Promise<WorkRequest> {
    return this.trpcMutate<WorkRequest>(
      'work.renew',
      {
        workId,
        token,
        ...(leaseSeconds !== undefined ? { leaseSeconds } : {}),
      },
      signal,
    );
  }

  submitWork(
    workId: string,
    token: string,
    output: Json,
    signal?: AbortSignal,
  ): Promise<unknown> {
    return this.trpcMutate('work.submit', { workId, token, output }, signal);
  }

  failWork(
    workId: string,
    token: string,
    error: string,
    signal?: AbortSignal,
  ): Promise<unknown> {
    return this.trpcMutate(
      'work.fail',
      { workId, token, error: error.slice(0, 4000) || 'Execution failed' },
      signal,
    );
  }

  reportUsage(
    input: {
      workId: string;
      attempt: number;
      token: string;
      snapshot: {
        sequence: number;
        final: boolean;
        models: ModelUsage[];
      };
    },
    signal?: AbortSignal,
  ): Promise<unknown> {
    return this.trpcMutate('work.reportUsage', input, signal);
  }
}
