import { spawnManagedProcess } from './process.js';
import type { HarnessAdapter, HarnessRun, HarnessResult } from './contracts.js';
import { HarnessResultError, HarnessCleanupError } from './contracts.js';
import type { ExecutorProfile, Json, ModelUsage } from '@interlock/core';
import { baseEnvironment, withheldEnvironmentNames } from '../scripts.js';

export function customInvocation(
  profile: ExecutorProfile,
  mode = profile.mode ?? 'direct',
) {
  if (profile.transport === 'http')
    return mode === 'launcher' ? profile.launchUrl : profile.turnUrl;
  return (
    (mode === 'launcher' ? profile.launchCommand : profile.turnCommand) ||
    profile.command
  );
}

export function interpolateTokens(
  template: string,
  tokens: Record<string, string>,
): string {
  return template.replace(
    /\$(?:([A-Z0-9_]+)|\{([A-Z0-9_]+)\})/g,
    (_, name1, name2) => {
      const key = name1 || name2;
      return key in tokens ? tokens[key] : `$${key}`;
    },
  );
}

export function buildTokenMap(
  work: { id: string; runId: string; token?: string; input: unknown },
  cwd: string,
  extra: Record<string, string> = {},
): Record<string, string> {
  return {
    INTERLOCK_WORK_ID: work.id,
    INTERLOCK_RUN_ID: work.runId,
    INTERLOCK_CWD: cwd,
    INTERLOCK_CLAIM_TOKEN: work.token ?? extra.claimTicket ?? '',
    INTERLOCK_CLAIM_TICKET: extra.claimTicket ?? '',
    INTERLOCK_INPUT:
      typeof work.input === 'string'
        ? work.input
        : JSON.stringify(work.input ?? null),
    INTERLOCK_SESSION_ID: extra.sessionId ?? '',
    INTERLOCK_SESSION_NAME:
      extra.sessionName ?? extra.INTERLOCK_SESSION_NAME ?? '',
    ...extra,
  };
}

export interface CustomTurnEnvelope {
  output?: Json;
  result?: Json;
  sessionId?: string;
  sessionName?: string;
  resumeCommand?: string;
  deepLink?: string;
  model?: string;
  provider?: string;
  usage?: ModelUsage[];
}

/** Run trusted shell source with assignment values kept in the environment. */
export async function executeCustomCommand(input: {
  command: string;
  cwd: string;
  /** Profile env values plus its server environment mode. */
  profile?: Pick<
    ExecutorProfile,
    'env' | 'environmentMode' | 'environmentPassthrough'
  >;
  payload?: unknown;
  tokens: Record<string, string>;
  signal?: AbortSignal;
  timeoutSeconds?: number;
  retainChildrenOnSuccess?: boolean;
  onProgress?: (msg: string) => void;
}): Promise<string> {
  if (input.signal?.aborted) throw new Error('Custom command aborted');
  const payload =
    input.payload === undefined ? undefined : JSON.stringify(input.payload);
  const env = baseEnvironment(input.profile ?? {});
  for (const [key, value] of Object.entries(input.profile?.env ?? {}))
    env[key] = interpolateTokens(value, input.tokens);
  // Identity metadata is also available to scripts reading their environment.
  // Input is delivered through stdin and may exceed OS environment limits, so
  // export it only when the command explicitly references that token.
  for (const [key, value] of Object.entries(input.tokens))
    if (key.startsWith('INTERLOCK_') && key !== 'INTERLOCK_INPUT')
      env[key] = value;
  if (/\$(?:INTERLOCK_INPUT\b|\{INTERLOCK_INPUT\b)/.test(input.command))
    env.INTERLOCK_INPUT = input.tokens.INTERLOCK_INPUT;
  delete env.INTERLOCK_RUN_DIR;
  const managed = spawnManagedProcess('/bin/sh', ['-c', input.command], {
    cwd: input.cwd,
    env,
  });
  const child = managed.child;
  let timer: NodeJS.Timeout | undefined;
  let aborted: (() => void) | undefined;
  let succeeded = false;
  try {
    const output = await new Promise<string>((resolve, reject) => {
      let stdout = '';
      let stderr = '';
      child.stdout.setEncoding('utf8').on('data', (text: string) => {
        stdout += text;
      });
      child.stderr.setEncoding('utf8').on('data', (text: string) => {
        // Progress is streamed separately. Retain only a diagnostic tail.
        stderr = (stderr + text).slice(-8192);
        input.onProgress?.(text);
      });
      child.on('error', reject);
      // A command may finish successfully without consuming stdin. Drain its
      // output and let the exit status decide; other stream errors still fail.
      child.stdin.on('error', (error: NodeJS.ErrnoException) => {
        if (error.code !== 'EPIPE') reject(error);
      });
      child.on('close', (code) => {
        if (code === 0) return resolve(stdout.trim());
        const error = `Custom command failed with exit code ${code}${stderr ? ': ' + stderr.trim() : ''}`;
        const names = withheldEnvironmentNames(
          input.profile ?? {},
          [input.command, stderr],
          Object.keys(env),
        );
        reject(
          new Error(
            names.length
              ? `${error}\nMinimal environment mode did not pass ${names.join(', ')} from the server environment. Add ${names.length > 1 ? 'these names' : 'it'} to the executor profile's environmentPassthrough list or env, or set environmentMode to inherit.`
              : error,
          ),
        );
      });
      aborted = () => reject(new Error('Custom command aborted'));
      input.signal?.addEventListener('abort', aborted, { once: true });
      if (input.signal?.aborted) {
        aborted();
        return;
      }
      if (input.timeoutSeconds && input.timeoutSeconds > 0)
        timer = setTimeout(
          () =>
            reject(
              new Error(
                `Custom command timed out after ${input.timeoutSeconds} seconds`,
              ),
            ),
          input.timeoutSeconds * 1000,
        );
      child.stdin.end(payload);
    });
    succeeded = true;
    return output;
  } finally {
    clearTimeout(timer);
    if (aborted) input.signal?.removeEventListener('abort', aborted);
    if (!succeeded || !input.retainChildrenOnSuccess) {
      try {
        // Cleanup includes descendants that remain after their shell exits.
        await managed.close();
      } catch (error) {
        throw new HarnessCleanupError(
          'Custom harness subprocess termination could not be confirmed',
          { cause: error },
        );
      }
    }
  }
}

export async function executeSubprocessTurn(
  input: Parameters<typeof executeCustomCommand>[0] & {
    payload: unknown;
    signal: AbortSignal;
  },
): Promise<CustomTurnEnvelope> {
  const stdout = await executeCustomCommand(input);
  if (!stdout)
    throw new HarnessResultError(
      'Custom turn command completed with empty STDOUT; expected JSON envelope',
    );
  try {
    return JSON.parse(stdout);
  } catch (error) {
    throw new HarnessResultError(
      `Failed to parse custom turn STDOUT JSON: ${error instanceof Error ? error.message : String(error)}\nOutput was: ${stdout.slice(0, 500)}`,
    );
  }
}

export async function executeHttpTurn(input: {
  url: string;
  headers?: Record<string, string>;
  payload: unknown;
  tokens: Record<string, string>;
  signal: AbortSignal;
  timeoutSeconds?: number;
}): Promise<CustomTurnEnvelope> {
  const resolvedUrl = interpolateTokens(input.url, input.tokens);
  const resolvedHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (input.headers) {
    for (const [k, v] of Object.entries(input.headers)) {
      resolvedHeaders[k] = interpolateTokens(v, input.tokens);
    }
  }

  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  if (input.timeoutSeconds && input.timeoutSeconds > 0) {
    timer = setTimeout(() => controller.abort(), input.timeoutSeconds * 1000);
  }

  const abortListener = () => controller.abort();
  input.signal.addEventListener('abort', abortListener, { once: true });

  try {
    const res = await fetch(resolvedUrl, {
      method: 'POST',
      headers: resolvedHeaders,
      body: JSON.stringify(input.payload),
      signal: controller.signal,
    });
    if (!res.ok) {
      const errorText = await res.text().catch(() => '');
      throw new Error(
        `Custom turn HTTP request failed (${res.status} ${res.statusText}): ${errorText.slice(
          0,
          500,
        )}`,
      );
    }
    const data = await res.json();
    return data as CustomTurnEnvelope;
  } finally {
    if (timer) clearTimeout(timer);
    input.signal.removeEventListener('abort', abortListener);
  }
}

export const customAdapter: HarnessAdapter = {
  id: 'custom',
  detect: async (override?: string) => ({
    status: 'detected',
    command: override ?? 'custom',
    version: '1.0.0',
  }),
  models: async () => ({ models: [], truncated: false }),
  run: async (input: HarnessRun): Promise<HarnessResult> => {
    const { profile, work, cwd, signal, onSession, onProgress } = input;
    const sessionName =
      input.sessionName || `interlock-${work.runId}-${work.id}`;
    const tokens = buildTokenMap(work, cwd, {
      sessionId: input.sessionId ?? '',
      sessionName,
      INTERLOCK_SESSION_NAME: sessionName,
    });

    const contextPayload = {
      idempotencyKey: `${work.id}:${work.attempt}`,
      workId: work.id,
      runId: work.runId,
      attempt: work.attempt,
      prompt: work.prompt,
      runFolder: work.runFolder,
      input: work.input,
      outputSchema: work.outputSchema,
      cwd,
      model: profile.model,
      effort: profile.effort,
      permissions: profile.permissions,
      sessionName,
      sessionId: input.sessionId,
    };

    let envelope: CustomTurnEnvelope;
    const invocation = customInvocation(profile, 'direct');
    if (profile.transport === 'http') {
      if (!invocation) {
        throw new Error(
          `Custom profile "${profile.id}" in HTTP direct turn mode requires turnUrl`,
        );
      }
      envelope = await executeHttpTurn({
        url: invocation,
        headers: profile.headers,
        payload: contextPayload,
        tokens,
        signal,
        timeoutSeconds: profile.timeoutSeconds,
      });
    } else {
      if (!invocation) {
        throw new Error(
          `Custom profile "${profile.id}" in subprocess direct turn mode requires turnCommand`,
        );
      }
      envelope = await executeSubprocessTurn({
        command: invocation,
        cwd,
        profile,
        payload: contextPayload,
        tokens,
        signal,
        timeoutSeconds: profile.timeoutSeconds,
        onProgress,
      });
    }

    if (envelope.sessionId || envelope.model) {
      onSession(envelope.sessionId ?? input.sessionId ?? '', envelope.model);
    }

    const output =
      envelope.output !== undefined
        ? envelope.output
        : envelope.result !== undefined
          ? envelope.result
          : (envelope as Json);

    return {
      output,
      usage: envelope.usage,
      usageScope: 'attempt',
      resumeCommand: envelope.resumeCommand,
      deepLink: envelope.deepLink,
    };
  },
};
