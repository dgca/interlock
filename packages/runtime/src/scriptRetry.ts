import type {
  ScriptRetryReceipt,
  ScriptRetry,
  ScriptRetryState,
} from '@interlock/core';
import { createHash } from 'node:crypto';
import { classifyFailureText } from './executors/contracts.js';

/** What a foreground Script launch actually produced, kept for retry judgment. */
export type ScriptExitOutcome =
  | {
      kind: 'exit';
      exitCode: number;
      stdout: string;
      stderr: string;
      /** An explicit retry request written by the Script itself. */
      retryRequest?: ScriptRetryRequest;
    }
  | {
      kind: 'signal';
      exitCode: number | null;
      signal: string | null;
      stdout: string;
      stderr: string;
    }
  | { kind: 'aborted' }
  | { kind: 'timeout' }
  | { kind: 'spawn'; code?: string }
  | { kind: 'output-limit' }
  | { kind: 'invalid-json' };

/** A Script's explicit request, using exit 75 or a JSON marker. */
export interface ScriptRetryRequest {
  reason?: string;
  source: 'stdout' | 'stderr';
}

const outcomeKey = Symbol.for('interlock.scriptOutcome');

/** Carries a typed process outcome on the unchanged public error. */
export function withScriptOutcome<T extends object>(
  error: T,
  outcome: ScriptExitOutcome,
): T {
  Object.defineProperty(error, outcomeKey, {
    value: outcome,
    enumerable: false,
    configurable: true,
  });
  return error;
}

export function scriptOutcomeOf(error: unknown): ScriptExitOutcome | undefined {
  if (!error || typeof error !== 'object') return;
  return (error as Record<symbol, ScriptExitOutcome | undefined>)[outcomeKey];
}

/** Applies the same Secret redaction the error message receives. */
export function redactScriptOutcome(
  outcome: ScriptExitOutcome,
  redact: (text: string) => string,
): ScriptExitOutcome {
  if (outcome.kind !== 'exit' && outcome.kind !== 'signal') return outcome;
  return {
    ...outcome,
    stdout: redact(outcome.stdout),
    stderr: redact(outcome.stderr),
    ...(outcome.kind === 'exit' && outcome.retryRequest?.reason
      ? {
          retryRequest: {
            ...outcome.retryRequest,
            reason: redact(outcome.retryRequest.reason),
          },
        }
      : {}),
  };
}

function retryMarker(value: unknown): { reason?: string } | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const record = value as Record<string, unknown>;
  if (record.retryable !== true && record.transient !== true) return;
  return typeof record.reason === 'string' ? { reason: record.reason } : {};
}

/**
 * Reads an explicit retry request from the complete stdout JSON value or the
 * final non-empty stderr line. Only an observed non-zero exit asks.
 */
export function parseScriptRetryRequest(
  stdout: string,
  stderr: string,
): ScriptRetryRequest | undefined {
  try {
    const marker = retryMarker(JSON.parse(stdout));
    if (marker) return { ...marker, source: 'stdout' };
  } catch {
    // Not one JSON result. Ordinary logs do not ask for a retry.
  }
  const finalLine = stderr
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .at(-1);
  if (!finalLine) return;
  try {
    const marker = retryMarker(JSON.parse(finalLine));
    if (marker) return { ...marker, source: 'stderr' };
  } catch {
    // The final line is ordinary error text.
  }
}

/** Narrow lock contention that a Script can reasonably repeat. */
const scriptLockBusy =
  /\b(?:SQLITE_BUSY|SQLITE_LOCKED)\b|database (?:table )?is locked|database is busy|lock wait timeout/i;

/**
 * Judges Script failure text. Recognized permanent text stays permanent, even
 * if lock wording also appears. Only an otherwise unknown failure may match a
 * narrow lock-busy pattern, and Agent classification keeps its own defaults.
 */
function classifyScriptFailure(
  text: string,
): 'transient' | 'permanent' | 'unknown' {
  const shared = classifyFailureText(text);
  if (shared !== 'unknown') return shared;
  return scriptLockBusy.test(text) ? 'transient' : 'unknown';
}

/**
 * A hash of the error output with line endings and whitespace collapsed, for
 * conservative duplicate checks. The record keeps no copy of the output.
 */
export function scriptFailureFingerprint(stderr: string) {
  return createHash('sha256')
    .update(stderr.replace(/\r\n?/g, '\n').replace(/\s+/g, ' ').trim())
    .digest('hex');
}

/** The end of the error text, where a process usually reports its failure. */
function failureExcerpt(text: string) {
  return text.trim().slice(-200);
}

/**
 * The last lines of the error text. Earlier progress output often mentions
 * timeouts or permissions without being the reason the Script failed.
 */
function classifiedText(text: string) {
  return text
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .slice(-10)
    .join('\n')
    .slice(-2000);
}

/** Longest delay between two attempts, whatever the doubling reaches. */
const maxScriptBackoffMs = 300_000;

export interface ScriptRetryDecision {
  retry: boolean;
  layer: ScriptRetryReceipt['layer'];
  reason: string;
  delayMs: number;
}

/**
 * Applies the judgment layers that `retryOn` enables and the per-visit retry
 * budget. The delay doubles with each retry already scheduled in this visit,
 * up to `maxScriptBackoffMs`.
 */
export function decideScriptRetry(input: {
  policy: ScriptRetry;
  outcome: ScriptExitOutcome;
  errorText: string;
  state?: ScriptRetryState;
}): ScriptRetryDecision {
  const { policy, outcome, state } = input;
  if (outcome.kind !== 'exit' || outcome.exitCode === 0)
    return {
      retry: false,
      layer: 'ineligible',
      reason:
        outcome.kind === 'exit'
          ? 'Exit 0 is a result, not a retry request'
          : `Engine-side ${outcome.kind} outcome is never retried`,
      delayMs: 0,
    };

  let layer: ScriptRetryReceipt['layer'];
  let reason: string;
  if (outcome.exitCode === 75) {
    layer = 'signal';
    reason = 'Exit 75 requests a retry';
  } else if (outcome.retryRequest) {
    layer = 'signal';
    reason =
      outcome.retryRequest.reason ??
      `${outcome.retryRequest.source} JSON marker requests a retry`;
  } else if (policy.retryOn === 'signal') {
    return {
      retry: false,
      layer: 'unrequested',
      reason: `Exit ${outcome.exitCode} without a retry request`,
      delayMs: 0,
    };
  } else {
    const text = outcome.stderr || outcome.stdout || input.errorText;
    const judgment = classifyScriptFailure(classifiedText(text));
    if (judgment === 'permanent')
      return {
        retry: false,
        layer: 'permanent',
        reason: failureExcerpt(text),
        delayMs: 0,
      };
    if (judgment === 'transient') {
      layer = 'classifier';
      reason = failureExcerpt(text);
    } else if (policy.retryOn !== 'any') {
      return {
        retry: false,
        layer: 'unrequested',
        reason: `Unrecognized exit ${outcome.exitCode}: ${failureExcerpt(text)}`,
        delayMs: 0,
      };
    } else {
      const previous = state?.previous;
      if (
        previous?.exitCode === outcome.exitCode &&
        previous.stderrHash === scriptFailureFingerprint(outcome.stderr)
      )
        return {
          retry: false,
          layer: 'duplicate',
          reason:
            'A repeated unrecognized failure with the same exit and error',
          delayMs: 0,
        };
      layer = 'probe';
      reason = `Unrecognized exit ${outcome.exitCode}; one probe retry`;
    }
  }

  const retries = state?.retries ?? 0;
  if (retries >= policy.maxRetries)
    return {
      retry: false,
      layer: 'exhausted',
      reason: `Retry limit ${policy.maxRetries} reached`,
      delayMs: 0,
    };
  return {
    retry: true,
    layer,
    reason,
    delayMs: Math.min(
      policy.initialBackoffMs * Math.pow(2, retries),
      maxScriptBackoffMs,
    ),
  };
}
