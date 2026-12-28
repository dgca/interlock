import { mapFolder } from './sharedRunFolders.js';
import type {
  ExecutorAnswer,
  ExecutorPermissionMode,
  ExecutorProfile,
  Json,
  ModelUsage,
  TranscriptEvent,
  WorkRequest,
} from '@interlock/core';
import {
  assignmentPrompt,
  type HarnessAdapter,
  type HarnessRequest,
} from '../executors/contracts.js';
import type { RunnerConfig, RunnerHarnessId } from './config.js';
import {
  RunnerAuthError,
  RunnerHttpError,
  type RunnerRpcClient,
} from './rpc.js';

const MAX_TRANSCRIPT_CHUNK = 50;
const MAX_TRANSCRIPT_TEXT_BYTES = 512 * 1024;
const MAX_TRANSCRIPT_BATCH_BYTES = 1024 * 1024;
const OVERSIZED_TRANSCRIPT_NOTE = '[Oversized content omitted]';

function clampTranscriptText(text: string): string {
  if (Buffer.byteLength(text, 'utf8') <= MAX_TRANSCRIPT_TEXT_BYTES) return text;
  return OVERSIZED_TRANSCRIPT_NOTE;
}

function readStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

export interface ActiveRunnerSession {
  idempotencyKey: string;
  sessionId: string;
  workId: string;
  runId: string;
  abort: AbortController;
  stoppedByServer: boolean;
  sendMessage?: (message: string) => Promise<void>;
  done: Promise<void>;
}

export interface ExecuteRunnerSessionInput {
  activeSession: ActiveRunnerSession;
  payload: Record<string, unknown>;
  resolvedCwd: string;
  harnessId: RunnerHarnessId;
  adapter: HarnessAdapter;
  command: string;
  config: RunnerConfig;
  rpc: RunnerRpcClient;
  transcriptFlushMs: number;
  transcriptBatchSize: number;
  isShuttingDown: () => boolean;
  onAuthError: (error: RunnerAuthError) => void;
  onEnded: (idempotencyKey: string) => void;
  onCleanup: (idempotencyKey: string) => void;
  log: (message: string) => void;
}

/**
 * Claim, execute, renew, stream transcripts/usage, and submit or fail one
 * leased remote-runner assignment.
 */
export async function executeRunnerSession(
  input: ExecuteRunnerSessionInput,
): Promise<void> {
  const {
    activeSession,
    payload,
    resolvedCwd,
    harnessId,
    adapter,
    command,
    config,
    rpc,
  } = input;
  const { workId, sessionId, idempotencyKey } = activeSession;
  const claimTicket = readString(payload.claimTicket);
  const sessionName = readString(payload.sessionName);
  const model = readString(payload.model);
  const effort = payload.effort === null ? null : readString(payload.effort);
  const permissions = readPermissions(payload.permissions);

  let claimToken: string | undefined;
  let renewTimer: ReturnType<typeof setInterval> | undefined;
  let transcriptTimer: ReturnType<typeof setTimeout> | undefined;
  const transcriptBuffer: TranscriptEvent[] = [];
  let transcriptFlushChain = Promise.resolve();
  const transcriptFlushMs = Math.max(10, input.transcriptFlushMs);
  const transcriptBatchSize = Math.max(
    1,
    Math.min(MAX_TRANSCRIPT_CHUNK, input.transcriptBatchSize),
  );

  const flushTranscripts = () => {
    if (transcriptTimer) {
      clearTimeout(transcriptTimer);
      transcriptTimer = undefined;
    }
    if (!transcriptBuffer.length) return transcriptFlushChain;
    const batch = transcriptBuffer.splice(0, transcriptBuffer.length);
    transcriptFlushChain = transcriptFlushChain.then(async () => {
      const chunks: TranscriptEvent[][] = [];
      let current: TranscriptEvent[] = [];
      let currentBytes = 0;
      for (const event of batch) {
        const eventBytes = Buffer.byteLength(JSON.stringify(event), 'utf8');
        if (
          current.length > 0 &&
          (current.length >= MAX_TRANSCRIPT_CHUNK ||
            currentBytes + eventBytes > MAX_TRANSCRIPT_BATCH_BYTES)
        ) {
          chunks.push(current);
          current = [];
          currentBytes = 0;
        }
        current.push(event);
        currentBytes += eventBytes;
      }
      if (current.length > 0) chunks.push(current);
      for (const chunk of chunks) {
        try {
          await rpc.appendTranscript(workId, chunk);
        } catch (error) {
          if (error instanceof RunnerAuthError) {
            input.onAuthError(error);
            return;
          }
          input.log(
            `Dropped transcript batch (${chunk.length} events) for work ${workId}: ${errorText(error)}`,
          );
        }
      }
    });
    return transcriptFlushChain;
  };

  const pushTranscript = (event: TranscriptEvent) => {
    const clean: TranscriptEvent = {
      kind: event.kind,
      text: clampTranscriptText(event.text),
      ...(event.key !== undefined ? { key: event.key.slice(0, 200) } : {}),
      ...(event.tool !== undefined ? { tool: event.tool.slice(0, 160) } : {}),
      ...(event.callId !== undefined
        ? { callId: event.callId.slice(0, 200) }
        : {}),
    };
    transcriptBuffer.push(clean);
    if (transcriptBuffer.length >= transcriptBatchSize) {
      void flushTranscripts();
    } else if (!transcriptTimer) {
      transcriptTimer = setTimeout(() => {
        transcriptTimer = undefined;
        void flushTranscripts();
      }, transcriptFlushMs);
      transcriptTimer.unref?.();
    }
  };

  let usageSequence = 0;
  let usageChain = Promise.resolve();
  let claimedAttempt =
    typeof payload.attempt === 'number' && payload.attempt > 0
      ? payload.attempt
      : 1;

  const reportUsage = (models: ModelUsage[], final: boolean) => {
    if (!claimToken || !models.length) return;
    const token = claimToken;
    const sequence = ++usageSequence;
    usageChain = usageChain.then(async () => {
      try {
        await rpc.reportUsage({
          workId,
          attempt: claimedAttempt,
          token,
          snapshot: { sequence, final, models },
        });
      } catch (error) {
        if (error instanceof RunnerAuthError) {
          input.onAuthError(error);
        }
      }
    });
  };

  try {
    const payloadWork = isRecord(payload.work)
      ? (payload.work as unknown as WorkRequest)
      : undefined;
    const profileTools = readStringArray(payload.profileTools);
    const profileSkills = readStringArray(payload.profileSkills);
    const needsSession = Boolean(
      payloadWork?.continuity || payloadWork?.context?.continuityGroup,
    );
    const claimInput = {
      workId,
      workerId: `runner:${config.profileId}`,
      ...(claimTicket ? { claimTicket } : {}),
      freshContext: true,
      tools: profileTools,
      skills: profileSkills,
      ...(needsSession
        ? { session: { executorId: config.profileId, sessionId } }
        : {}),
    };
    const claimed = await claimWithMicrotaskRetry(
      rpc,
      claimInput,
      activeSession.abort.signal,
    );
    if (!claimed.token) {
      throw new Error('Server did not return a claim token for work.claim.');
    }
    claimToken = claimed.token;
    if (typeof claimed.attempt === 'number' && claimed.attempt > 0) {
      claimedAttempt = claimed.attempt;
    }

    const renewIntervalMs = computeRenewIntervalMs(claimed.leaseUntil);
    renewTimer = setInterval(() => {
      if (!claimToken || activeSession.abort.signal.aborted) return;
      void rpc
        .renewWork(workId, claimToken, undefined, activeSession.abort.signal)
        .catch((error) => {
          if (error instanceof RunnerAuthError) {
            input.onAuthError(error);
          }
        });
    }, renewIntervalMs);
    renewTimer.unref?.();

    const adapterWork = buildAdapterWork(claimed, payloadWork, payload);
    // A legacy lease can fill in missing prompt fields, never a missing claim proof.
    if (claimed.runFolder) mapFolder(config, adapterWork, payload);
    else delete adapterWork.runFolder;
    const adapterProfile: ExecutorProfile = {
      id: config.profileId,
      harness: harnessId,
      name: config.profileId,
      enabled: true,
      revision: 0,
      command,
      cwd: resolvedCwd,
      ...(model ? { model } : {}),
      ...(effort !== undefined ? { effort } : {}),
      tools: profileTools,
      skills: profileSkills,
      permissions,
    };

    if (!adapter.recordsPrompt) {
      pushTranscript({ kind: 'user', text: assignmentPrompt(adapterWork) });
    }

    const result = await adapter.run({
      profile: adapterProfile,
      command,
      cwd: resolvedCwd,
      sessionId,
      sessionName,
      work: adapterWork,
      signal: activeSession.abort.signal,
      onSession: () => {},
      onProgress: (message) => {
        if (message) pushTranscript({ kind: 'status', text: message });
      },
      onTranscript: (event) => {
        pushTranscript(event);
      },
      onUsage: (models) => {
        reportUsage(models, false);
      },
      onMessageChannel: (send) => {
        activeSession.sendMessage = send;
      },
      request: (request: HarnessRequest): Promise<ExecutorAnswer> => {
        if (request.kind === 'permission' && permissions === 'full-access') {
          return Promise.resolve({ allow: true });
        }
        pushTranscript({
          kind: 'status',
          text: `Denied interactive ${request.kind} request ("${request.title}") during unattended remote execution because profile permissions are "${permissions}".`,
        });
        return Promise.resolve({ allow: false });
      },
    });

    activeSession.sendMessage = undefined;
    await flushTranscripts();
    await usageChain;
    if (result.usage?.length) {
      reportUsage(result.usage, true);
      await usageChain;
    }
    await rpc.submitWork(workId, claimToken, result.output);
    input.onEnded(idempotencyKey);
  } catch (error) {
    activeSession.sendMessage = undefined;
    if (error instanceof RunnerAuthError) {
      input.onAuthError(error);
    } else {
      await flushTranscripts();
      await usageChain;
      if (input.isShuttingDown() || activeSession.stoppedByServer) {
        // On runner shutdown or server-initiated stop, leave the claim alone
        // so restart/recovery handles it cleanly without failing the run.
        input.onEnded(idempotencyKey);
      } else {
        input.log(`Execution failed for work ${workId}: ${errorText(error)}`);
        if (claimToken) {
          await rpc
            .failWork(workId, claimToken, errorText(error))
            .catch((failError) => {
              if (failError instanceof RunnerAuthError) {
                input.onAuthError(failError);
              }
            });
        }
        input.onEnded(idempotencyKey);
      }
    }
  } finally {
    if (renewTimer) clearInterval(renewTimer);
    if (transcriptTimer) clearTimeout(transcriptTimer);
    input.onCleanup(idempotencyKey);
  }
}

async function claimWithMicrotaskRetry(
  rpc: RunnerRpcClient,
  input: Parameters<RunnerRpcClient['claimWork']>[0],
  signal: AbortSignal,
): Promise<WorkRequest> {
  try {
    return await rpc.claimWork(input, signal);
  } catch (error) {
    if (
      error instanceof RunnerHttpError &&
      /claim ticket/i.test(error.message) &&
      !signal.aborted
    ) {
      await sleepAbortable(50, signal);
      return await rpc.claimWork(input, signal);
    }
    throw error;
  }
}

function computeRenewIntervalMs(leaseUntil?: string): number {
  if (!leaseUntil) return 25_000;
  const remaining = Date.parse(leaseUntil) - Date.now();
  if (!Number.isFinite(remaining) || remaining <= 0) return 25_000;
  return Math.max(5_000, Math.min(25_000, Math.floor(remaining / 2)));
}

function buildAdapterWork(
  claimed: WorkRequest,
  payloadWork: WorkRequest | undefined,
  payload: Record<string, unknown>,
): WorkRequest {
  if (claimed.prompt !== undefined && claimed.context !== undefined) {
    return claimed;
  }
  if (payloadWork) {
    return {
      ...payloadWork,
      ...claimed,
    };
  }
  return {
    ...claimed,
    id: claimed.id ?? readString(payload.workId) ?? '',
    runId: claimed.runId ?? readString(payload.runId) ?? '',
    executionId: claimed.executionId ?? readString(payload.executionId) ?? '',
    nodeId: claimed.nodeId ?? '',
    label: claimed.label ?? 'Agent',
    prompt: claimed.prompt ?? readString(payload.prompt) ?? '',
    input: (claimed.input ?? payload.input ?? {}) as Json,
    context: claimed.context ?? {
      mode: 'fresh',
      tools: [],
      skills: [],
    },
    outputSchema:
      claimed.outputSchema ??
      (isRecord(payload.outputSchema) ? payload.outputSchema : {}),
    status: claimed.status ?? 'claimed',
    attempt: claimed.attempt ?? 1,
    maxAttempts: claimed.maxAttempts ?? 1,
    createdAt: claimed.createdAt ?? new Date().toISOString(),
  };
}

export function readString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

function readPermissions(value: unknown): ExecutorPermissionMode {
  if (value === 'read-only' || value === 'standard' || value === 'full-access')
    return value;
  return 'standard';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function sleepAbortable(
  ms: number,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolvePromise) => {
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolvePromise();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
  });
}
