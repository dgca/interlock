import { sharedRoot } from './sharedRunFolders.js';
import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { resolve } from 'node:path';
import type { LeasedLauncherOperation } from '@interlock/core/launcherClient';
import type { HarnessAdapter } from '../executors/contracts.js';
import { nativeAdapters } from '../executors/native.js';
import {
  defaultRunnerConfigPath,
  ensureClientId,
  isRunnerHarnessId,
  loadRunnerConfig,
  loadRunnerState,
  readRunnerConfigIfExists,
  saveRunnerConfig,
  saveRunnerState,
  type PersistedRunnerSession,
  type RunnerConfig,
  type RunnerHarnessId,
  type RunnerState,
} from './config.js';
import { resolveRunnerCwd, RunnerCwdError } from './cwd.js';
import {
  normalizeRunnerUrl,
  pollPairing,
  requestPairing,
  RunnerAuthError,
  RunnerHttpError,
  RunnerRpcClient,
} from './rpc.js';
import {
  errorText,
  executeRunnerSession,
  readString,
  sleepAbortable,
  type ActiveRunnerSession,
} from './session.js';

export {
  loadRunnerConfig,
  loadRunnerState,
  resolveRunnerCwd,
  RunnerAuthError,
  RunnerCwdError,
  type PersistedRunnerSession,
  type RunnerConfig,
  type RunnerHarnessId,
  type RunnerState,
};

const defaultRunnerAdapters: HarnessAdapter[] = nativeAdapters.filter(
  (adapter) => isRunnerHarnessId(adapter.id),
);

interface DetectedRunnerHarness {
  id: RunnerHarnessId;
  status: 'detected' | 'missing' | 'unavailable';
  command?: string;
  version?: string;
  message?: string;
}

interface RunnerHarnessDetection {
  harnesses: RunnerHarnessId[];
  commands: Partial<Record<RunnerHarnessId, string>>;
  adapters: Map<RunnerHarnessId, { adapter: HarnessAdapter; command: string }>;
  details: DetectedRunnerHarness[];
}

/** Detect installed local harness CLIs (Claude Code, Codex, Pi). */
async function detectRunnerHarnesses(
  adapters: HarnessAdapter[] = defaultRunnerAdapters,
): Promise<RunnerHarnessDetection> {
  const harnesses: RunnerHarnessId[] = [];
  const commands: Partial<Record<RunnerHarnessId, string>> = {};
  const detectedAdapters = new Map<
    RunnerHarnessId,
    { adapter: HarnessAdapter; command: string }
  >();
  const details: DetectedRunnerHarness[] = [];

  for (const adapter of adapters) {
    if (!isRunnerHarnessId(adapter.id)) continue;
    const result = await adapter.detect();
    details.push({
      id: adapter.id,
      status: result.status,
      command: result.command,
      version: result.version,
      message: result.message,
    });
    if (result.status === 'detected') {
      const command = result.command ?? adapter.id;
      harnesses.push(adapter.id);
      commands[adapter.id] = command;
      detectedAdapters.set(adapter.id, { adapter, command });
    }
  }

  return { harnesses, commands, adapters: detectedAdapters, details };
}

export interface PairRunnerOptions {
  url: string;
  name?: string;
  root?: string;
  harness?: RunnerHarnessId;
  configPath?: string;
  pollIntervalMs?: number;
  adapters?: HarnessAdapter[];
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  onCode?: (info: {
    code: string;
    pairId: string;
    approvalUrl: string;
    expiresAt: string;
  }) => void;
}

export interface PairRunnerResult {
  configPath: string;
  profileId: string;
  clientId: string;
  root: string;
  harnesses: RunnerHarnessId[];
}

/** Pair this workstation with a remote Interlock engine and store its runner config (0600). */
export async function pairRunner(
  options: PairRunnerOptions,
): Promise<PairRunnerResult> {
  const baseUrl = normalizeRunnerUrl(options.url);
  const realRoot = resolveRunnerCwd(options.root ?? process.cwd());
  const detected = await detectRunnerHarnesses(options.adapters);
  if (detected.harnesses.length === 0) {
    throw new Error(
      'No supported local harness CLI detected (claude-code, codex, or pi). Install at least one harness before pairing.',
    );
  }
  if (options.harness !== undefined) {
    if (!isRunnerHarnessId(options.harness)) {
      throw new Error(
        `Unsupported harness "${String(options.harness)}". Choose claude-code, codex, or pi.`,
      );
    }
    if (!detected.harnesses.includes(options.harness)) {
      throw new Error(
        `Requested harness "${options.harness}" was not detected on this machine. Detected: ${detected.harnesses.join(', ')}.`,
      );
    }
  }

  const configPath = resolve(options.configPath ?? defaultRunnerConfigPath());
  const existing = readRunnerConfigIfExists(configPath);
  const clientId = ensureClientId(existing?.clientId);
  const name = options.name?.trim() || hostname() || 'Remote runner';
  const defaultHarness = options.harness ?? detected.harnesses[0];

  const created = await requestPairing(
    baseUrl,
    {
      name,
      clientId,
      root: realRoot,
      harnesses: detected.harnesses,
      defaultHarness,
    },
    { fetchImpl: options.fetchImpl, signal: options.signal },
  );

  options.onCode?.({
    code: created.code,
    pairId: created.pairId,
    approvalUrl: `${baseUrl}/settings/ai`,
    expiresAt: created.expiresAt,
  });

  const intervalMs = Math.max(10, options.pollIntervalMs ?? 2000);
  for (;;) {
    if (options.signal?.aborted) {
      throw new Error('Runner pairing was cancelled.');
    }
    let polled;
    try {
      polled = await pollPairing(baseUrl, created.pairId, created.pairSecret, {
        fetchImpl: options.fetchImpl,
        signal: options.signal,
      });
    } catch (error) {
      if (options.signal?.aborted || isAbortError(error)) {
        throw new Error('Runner pairing was cancelled.', { cause: error });
      }
      if (
        error instanceof RunnerHttpError &&
        (error.status === 429 || error.status >= 500)
      ) {
        await sleepAbortable(intervalMs, options.signal);
        continue;
      }
      if (!(error instanceof RunnerHttpError)) {
        await sleepAbortable(intervalMs, options.signal);
        continue;
      }
      throw error;
    }
    if (polled.status === 'approved') {
      const savedPath = saveRunnerConfig(
        {
          url: baseUrl,
          profileId: polled.profileId,
          clientId,
          token: polled.token,
          root: realRoot,
          ...(options.harness ? { harness: options.harness } : {}),
        },
        configPath,
      );
      return {
        configPath: savedPath,
        profileId: polled.profileId,
        clientId,
        root: realRoot,
        harnesses: detected.harnesses,
      };
    }
    if (polled.status === 'denied') {
      throw new Error('Runner pairing request was denied.');
    }
    if (polled.status === 'expired') {
      throw new Error('Runner pairing request expired before approval.');
    }
    await sleepAbortable(intervalMs, options.signal);
  }
}

export interface RemoteRunnerOptions {
  configPath?: string;
  config?: RunnerConfig;
  adapters?: HarnessAdapter[];
  fetchImpl?: typeof fetch;
  pollWaitMs?: number;
  pollLimit?: number;
  retryDelayMs?: number;
  transcriptFlushMs?: number;
  transcriptBatchSize?: number;
  logger?: (message: string) => void;
  onReady?: (info: {
    profileId: string;
    clientId: string;
    root: string;
    harnesses: RunnerHarnessId[];
  }) => void;
}

export type RunnerStopReason = 'stopped' | 'aborted' | 'unauthorized';

/**
 * Outbound remote runner daemon: polls a paired Interlock pull launcher profile,
 * enforces root working-directory containment, runs local native harness adapters,
 * forwards transcripts and usage, and claims/submits assignments via the engine API.
 */
export class RemoteRunner {
  private readonly configPath: string;
  private config?: RunnerConfig;
  private root = '';
  private state: RunnerState = { sessions: {} };
  private rpc?: RunnerRpcClient;
  private detectedAdapters = new Map<
    RunnerHarnessId,
    { adapter: HarnessAdapter; command: string }
  >();
  private detectedHarnesses: RunnerHarnessId[] = [];
  private activeSessions = new Map<string, ActiveRunnerSession>();
  private shuttingDown = false;
  private pollAbort?: AbortController;
  private loopPromise?: Promise<void>;
  private _stopReason?: RunnerStopReason;
  private _authError?: RunnerAuthError;

  constructor(private readonly options: RemoteRunnerOptions = {}) {
    this.configPath = resolve(options.configPath ?? defaultRunnerConfigPath());
  }

  get stopReason(): RunnerStopReason | undefined {
    return this._stopReason;
  }

  get authError(): RunnerAuthError | undefined {
    return this._authError;
  }

  private log(message: string) {
    this.options.logger?.(message);
  }

  private persistState() {
    try {
      saveRunnerState(this.configPath, this.state);
    } catch (error) {
      this.log(`Failed to persist runner state: ${errorText(error)}`);
    }
  }

  private findActive(sessionId?: string, workId?: string) {
    for (const session of this.activeSessions.values()) {
      if (sessionId && session.sessionId === sessionId) return session;
      if (!sessionId && workId && session.workId === workId) return session;
    }
    if (workId) {
      for (const session of this.activeSessions.values()) {
        if (session.workId === workId) return session;
      }
    }
    return undefined;
  }

  private markPersistedSessions(
    match: { idempotencyKey?: string; sessionId?: string; workId?: string },
    patch: Partial<Pick<PersistedRunnerSession, 'status' | 'archived'>>,
  ) {
    const at = new Date().toISOString();
    let changed = false;
    for (const entry of Object.values(this.state.sessions)) {
      const matched =
        (match.idempotencyKey &&
          entry.idempotencyKey === match.idempotencyKey) ||
        (match.sessionId && entry.sessionId === match.sessionId) ||
        (match.workId && entry.workId === match.workId);
      if (matched) {
        Object.assign(entry, patch, { updatedAt: at });
        changed = true;
      }
    }
    if (changed) this.persistState();
  }

  private triggerUnauthorizedStop(error: RunnerAuthError) {
    if (!this._authError) {
      this._authError = error;
    }
    this._stopReason = 'unauthorized';
    this.shuttingDown = true;
    this.log(
      `Authentication rejected (${error.status}${error.code ? ` ${error.code}` : ''}): ${error.message}. Stopping runner.`,
    );
    this.pollAbort?.abort(error);
    for (const session of this.activeSessions.values()) {
      session.abort.abort(error);
    }
  }

  /** Start polling and executing assignments until stopped, aborted, or deauthorized. */
  async start(externalSignal?: AbortSignal): Promise<RunnerStopReason> {
    if (this.loopPromise) {
      await this.loopPromise;
      return this._stopReason ?? 'stopped';
    }
    this.shuttingDown = false;
    this._stopReason = undefined;
    this._authError = undefined;

    const loadedConfig =
      this.options.config ?? loadRunnerConfig(this.configPath);
    const baseUrl = normalizeRunnerUrl(loadedConfig.url);
    this.config = { ...loadedConfig, url: baseUrl };
    this.root = resolveRunnerCwd(this.config.root);
    this.state = loadRunnerState(this.configPath);

    const detected = await detectRunnerHarnesses(this.options.adapters);
    this.detectedAdapters = detected.adapters;
    this.detectedHarnesses = detected.harnesses;
    if (this.detectedHarnesses.length === 0) {
      throw new Error(
        'No supported local harness CLI detected (claude-code, codex, or pi).',
      );
    }

    this.rpc = new RunnerRpcClient(
      baseUrl,
      this.config.profileId,
      this.config.token,
      this.options.fetchImpl,
    );

    const pollAbort = new AbortController();
    this.pollAbort = pollAbort;
    const onExternalAbort = () => {
      if (!this._stopReason) this._stopReason = 'aborted';
      this.shuttingDown = true;
      pollAbort.abort(externalSignal?.reason);
      for (const session of this.activeSessions.values()) {
        session.abort.abort(externalSignal?.reason);
      }
    };
    if (externalSignal?.aborted) {
      onExternalAbort();
      return this._stopReason ?? 'aborted';
    }
    externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

    this.options.onReady?.({
      profileId: this.config.profileId,
      clientId: this.config.clientId,
      root: this.root,
      harnesses: [...this.detectedHarnesses],
    });

    const loop = this.pollLoop(pollAbort.signal).finally(async () => {
      externalSignal?.removeEventListener('abort', onExternalAbort);
      await Promise.allSettled(
        [...this.activeSessions.values()].map((session) => session.done),
      );
      this.loopPromise = undefined;
      this.pollAbort = undefined;
    });
    this.loopPromise = loop;
    await loop;
    return this._stopReason ?? 'stopped';
  }

  /** Gracefully stop polling and abort any active local harness executions. */
  async stop(): Promise<void> {
    this.shuttingDown = true;
    if (!this._stopReason) this._stopReason = 'stopped';
    this.pollAbort?.abort(new Error('Runner stopped'));
    for (const session of this.activeSessions.values()) {
      session.abort.abort(new Error('Runner stopped'));
    }
    if (this.loopPromise) {
      await this.loopPromise;
    } else {
      await Promise.allSettled(
        [...this.activeSessions.values()].map((session) => session.done),
      );
    }
  }

  private async pollLoop(signal: AbortSignal): Promise<void> {
    const rpc = this.rpc!;
    const config = this.config!;
    const baseRetryMs = Math.max(50, this.options.retryDelayMs ?? 1000);
    let backoffMs = baseRetryMs;
    let legacy = false;

    while (!this.shuttingDown && !signal.aborted) {
      try {
        const response = await rpc.pollOperations(
          {
            clientId: config.clientId,
            waitMs: this.options.pollWaitMs ?? 20_000,
            limit: this.options.pollLimit ?? 4,
            capabilities: {
              ...(!legacy && sharedRoot(config)
                ? { runFolders: 1 as const }
                : {}),
              harnesses: [...this.detectedHarnesses],
              root: this.root,
            },
          },
          signal,
        );
        backoffMs = baseRetryMs;
        for (const operation of response.operations) {
          if (this.shuttingDown || signal.aborted) break;
          await this.handleOperation(operation, signal);
        }
      } catch (error) {
        if (error instanceof RunnerAuthError) {
          this.triggerUnauthorizedStop(error);
          break;
        }
        if (this.shuttingDown || signal.aborted || isAbortError(error)) {
          break;
        }
        if (
          !legacy &&
          config.sharedRunFolders &&
          error instanceof RunnerHttpError &&
          error.status === 400 &&
          /unrecognized (?:key|field).*runFolders/i.test(error.message)
        ) {
          legacy = true;
          continue;
        }
        this.log(
          `Poll error (retrying in ${backoffMs}ms): ${errorText(error)}`,
        );
        await sleepAbortable(backoffMs, signal);
        backoffMs = Math.min(backoffMs * 2, 10_000);
      }
    }
  }

  private async handleOperation(
    operation: LeasedLauncherOperation,
    signal: AbortSignal,
  ): Promise<void> {
    try {
      switch (operation.kind) {
        case 'launch':
          await this.handleLaunch(operation, signal);
          break;
        case 'status':
          await this.handleStatus(operation, signal);
          break;
        case 'message':
          await this.handleMessage(operation, signal);
          break;
        case 'stop':
          await this.handleStop(operation, signal);
          break;
        case 'archive':
          await this.handleArchive(operation, signal);
          break;
      }
    } catch (error) {
      if (error instanceof RunnerAuthError) {
        this.triggerUnauthorizedStop(error);
        return;
      }
      if (this.shuttingDown || signal.aborted || isAbortError(error)) {
        return;
      }
      this.log(
        `Failed handling ${operation.kind} operation ${operation.operationId}: ${errorText(error)}`,
      );
      await this.rpc
        ?.failOperation(
          operation.operationId,
          operation.leaseToken,
          errorText(error),
          false,
          signal,
        )
        .catch(() => {});
    }
  }

  private async handleLaunch(
    operation: LeasedLauncherOperation,
    signal: AbortSignal,
  ): Promise<void> {
    const rpc = this.rpc!;
    const config = this.config!;
    const payload = operation.payload;
    const workId = readString(payload.workId);
    const runId = readString(payload.runId);
    if (!workId || !runId) {
      await rpc.failOperation(
        operation.operationId,
        operation.leaseToken,
        'Launch payload is missing workId or runId.',
        false,
        signal,
      );
      return;
    }
    const attempt = typeof payload.attempt === 'number' ? payload.attempt : 0;
    const idempotencyKey =
      readString(payload.idempotencyKey) ?? `${workId}:${attempt}`;

    // Never launch a duplicate session across retries or runner restarts.
    const existingActive = this.activeSessions.get(idempotencyKey);
    const existingPersisted = this.state.sessions[idempotencyKey];
    const existingSessionId =
      existingActive?.sessionId ?? existingPersisted?.sessionId;
    if (existingSessionId) {
      await rpc.completeOperation(
        operation.operationId,
        operation.leaseToken,
        {
          sessionId: existingSessionId,
          sessionHandle: existingSessionId,
        },
        signal,
      );
      return;
    }

    // Validate working directory strictly inside the configured runner root.
    let resolvedCwd: string;
    try {
      resolvedCwd = resolveRunnerCwd(this.root, readString(payload.cwd));
    } catch (error) {
      if (error instanceof RunnerCwdError) {
        await rpc.failOperation(
          operation.operationId,
          operation.leaseToken,
          error.message,
          false,
          signal,
        );
        return;
      }
      throw error;
    }

    // Resolve the local harness adapter.
    const requestedHarness = readString(payload.runnerHarness);
    const selectedHarness =
      requestedHarness ?? config.harness ?? this.detectedHarnesses[0];
    const adapterEntry =
      selectedHarness && isRunnerHarnessId(selectedHarness)
        ? this.detectedAdapters.get(selectedHarness)
        : undefined;
    if (!adapterEntry) {
      await rpc.failOperation(
        operation.operationId,
        operation.leaseToken,
        `Requested harness "${selectedHarness ?? 'unknown'}" is not available on this runner. Available: ${this.detectedHarnesses.join(', ')}.`,
        false,
        signal,
      );
      return;
    }

    const sessionId = readString(payload.sessionId) ?? randomUUID();
    const sessionAbort = new AbortController();
    this.state.sessions[idempotencyKey] = {
      sessionId,
      workId,
      runId,
      idempotencyKey,
      status: 'working',
      updatedAt: new Date().toISOString(),
    };
    this.persistState();

    const activeSession: ActiveRunnerSession = {
      idempotencyKey,
      sessionId,
      workId,
      runId,
      abort: sessionAbort,
      stoppedByServer: false,
      done: Promise.resolve(),
    };
    this.activeSessions.set(idempotencyKey, activeSession);

    let completion: { operationId: string; accepted: boolean; late?: boolean };
    try {
      completion = await rpc.completeOperation(
        operation.operationId,
        operation.leaseToken,
        { sessionId, sessionHandle: sessionId },
        signal,
      );
    } catch (error) {
      this.activeSessions.delete(idempotencyKey);
      delete this.state.sessions[idempotencyKey];
      this.persistState();
      throw error;
    }

    if (completion.late) {
      this.activeSessions.delete(idempotencyKey);
      this.markPersistedSessions({ idempotencyKey }, { status: 'ended' });
      return;
    }

    activeSession.done = executeRunnerSession({
      activeSession,
      payload,
      resolvedCwd,
      harnessId: selectedHarness as RunnerHarnessId,
      adapter: adapterEntry.adapter,
      command: adapterEntry.command,
      config,
      rpc,
      transcriptFlushMs: this.options.transcriptFlushMs ?? 250,
      transcriptBatchSize: this.options.transcriptBatchSize ?? 20,
      isShuttingDown: () => this.shuttingDown,
      onAuthError: (err) => this.triggerUnauthorizedStop(err),
      onEnded: (key) =>
        this.markPersistedSessions(
          { idempotencyKey: key },
          { status: 'ended' },
        ),
      onCleanup: (key) => {
        this.activeSessions.delete(key);
      },
      log: (message) => this.log(message),
    }).catch((error) => {
      this.log(`Unhandled runner session error: ${errorText(error)}`);
    });
  }

  private async handleStatus(
    operation: LeasedLauncherOperation,
    signal: AbortSignal,
  ): Promise<void> {
    const sessionId = readString(operation.payload.sessionId);
    const workId = readString(operation.payload.workId);
    const active = this.findActive(sessionId, workId);
    const status = active ? 'working' : 'ended';
    await this.rpc!.completeOperation(
      operation.operationId,
      operation.leaseToken,
      { status, state: status },
      signal,
    );
  }

  private async handleMessage(
    operation: LeasedLauncherOperation,
    signal: AbortSignal,
  ): Promise<void> {
    const sessionId = readString(operation.payload.sessionId);
    const workId = readString(operation.payload.workId);
    const message = readString(operation.payload.message);
    const active = this.findActive(sessionId, workId);
    if (!active?.sendMessage || !message) {
      await this.rpc!.failOperation(
        operation.operationId,
        operation.leaseToken,
        !message
          ? 'Message operation payload is missing message text.'
          : 'No active session message channel is available for this execution.',
        false,
        signal,
      );
      return;
    }
    await active.sendMessage(message);
    await this.rpc!.completeOperation(
      operation.operationId,
      operation.leaseToken,
      { accepted: true },
      signal,
    );
  }

  private async handleStop(
    operation: LeasedLauncherOperation,
    signal: AbortSignal,
  ): Promise<void> {
    const sessionId = readString(operation.payload.sessionId);
    const workId = readString(operation.payload.workId);
    const active = this.findActive(sessionId, workId);
    if (active) {
      active.stoppedByServer = true;
      active.abort.abort(new Error('Stopped by Interlock'));
      await active.done;
    }
    this.markPersistedSessions({ sessionId, workId }, { status: 'ended' });
    await this.rpc!.completeOperation(
      operation.operationId,
      operation.leaseToken,
      { stopped: true },
      signal,
    );
  }

  private async handleArchive(
    operation: LeasedLauncherOperation,
    signal: AbortSignal,
  ): Promise<void> {
    const sessionId = readString(operation.payload.sessionId);
    const workId = readString(operation.payload.workId);
    this.markPersistedSessions({ sessionId, workId }, { archived: true });
    await this.rpc!.completeOperation(
      operation.operationId,
      operation.leaseToken,
      { archived: true },
      signal,
    );
  }
}

function isAbortError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === 'AbortError' || /aborted/i.test(error.message))
  );
}
