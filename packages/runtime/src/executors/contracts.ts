import { assignmentInstructions } from '../agentInstructions.js';
import type {
  ExecutorAnswer,
  ExecutorProfile,
  PermissionAction,
  ExecutorQuestion,
  Json,
  ModelUsage,
  HarnessModel,
  WorkRequest,
  ErrorClass,
  TranscriptEvent,
} from '@interlock/core';
import type { InterlockTools, InterlockToolsState } from './interlockTools.js';

export interface HarnessRequest {
  kind: 'permission' | 'question';
  title: string;
  detail: string;
  /** UTF-16 length of the exact command at the end of detail, when known. */
  commandLength?: number;
  questions?: ExecutorQuestion[];
  /** What a permission request would do, for the workflow permission policy. */
  action?: PermissionAction;
}
export interface HarnessRun {
  profile: ExecutorProfile;
  command: string;
  cwd: string;
  sessionId?: string;
  sessionName?: string;
  work: WorkRequest;
  signal: AbortSignal;
  onSession: (id: string, model?: string) => void;
  onProgress: (message: string) => void;
  onTranscript?: (event: TranscriptEvent) => void;
  /** Cumulative usage while running; 'attempt' scope restarts each run call. */
  onUsage?: (usage: ModelUsage[], scope?: 'attempt') => void;
  onMessageChannel?: (
    send: ((message: string) => Promise<void>) | undefined,
  ) => void;
  request: (request: HarnessRequest) => Promise<ExecutorAnswer>;
  /** A workflow permission policy answers some requests. */
  permissionPolicy?: boolean;
  /** Interlock's own tools for this claim attempt; absent for Read only. */
  interlockTools?: InterlockTools;
  /** Whether those tools were attached to the native session, and why not. */
  onInterlockTools?: (state: InterlockToolsState) => void;
}
export interface HarnessResult {
  output: Json;
  usage?: ModelUsage[];
  /** Omission means native session cumulative counters. */
  usageScope?: 'attempt';
  resumeCommand?: string;
  deepLink?: string;
}
/** Native transports remain inside adapters; neither owns Interlock claims. */
export interface HarnessAdapter {
  id: ExecutorProfile['harness'];
  models?: (input: {
    command: string;
    cwd: string;
    signal: AbortSignal;
  }) => Promise<{ models: HarnessModel[]; truncated?: boolean }>;
  available?: (override?: string) => boolean;
  detect: (override?: string) => Promise<{
    command?: string;
    version?: string;
    status: 'detected' | 'missing' | 'unavailable';
    message?: string;
  }>;
  run: (input: HarnessRun) => Promise<HarnessResult>;
  /**
   * The adapter records the prompt it sends as the transcript's user turn,
   * because only it knows which Interlock tools the prompt describes.
   */
  recordsPrompt?: boolean;
}
/**
 * The prompt a managed session receives. `attached` maps each Interlock tool
 * attached to this session to the name the session sees; the prompt
 * describes only those.
 */
export function assignmentPrompt(
  work: WorkRequest,
  resultInstructions?: string,
  attached: Readonly<Record<string, string>> = {},
) {
  return [
    work.prompt,
    work.runFolder?.state === 'available'
      ? 'Run folder (' +
        work.runFolder.scope +
        ', use only where existing permissions and sandbox allow, no extra access granted): ' +
        JSON.stringify(work.runFolder.path)
      : work.runFolder
        ? 'Run folder unavailable.'
        : undefined,
    work.context.instructions,
    assignmentInstructions(work, { managedSession: true, attached }),
    resultInstructions ??
      'Complete this one Interlock assignment. Return a JSON object with one field, result, whose value matches the supplied result schema. The host unwraps result and owns claim, renewal and submission; do not claim or submit this assignment yourself.',
    'Before returning, stop background commands and subprocesses you started. Do not detach daemons or leave work running after this assignment.',
    `Assignment input:\n${JSON.stringify(work.input)}`,
  ]
    .filter(Boolean)
    .join('\n\n');
}
export function resultEnvelope(work: WorkRequest) {
  return {
    type: 'object',
    properties: { result: work.outputSchema },
    required: ['result'],
    additionalProperties: false,
  };
}

/** A completed native attempt returned an explicit failure or invalid result. */
export class HarnessResultError extends Error {}

/** External subprocess ownership remains uncertain; never retry automatically. */
export class HarnessCleanupError extends Error {}

/** Definite model refusal before task actions; thrown only after native cleanup. */
export class HarnessModelError extends Error {}

/** Native harness is signed out or has invalid credentials; hold for a person instead of failing or retrying. */
export class HarnessAuthError extends Error {}

/** Human-readable harness name for operator guidance and hold prompts. */
export function harnessDisplayName(harness?: string): string {
  switch (harness) {
    case 'claude-code':
      return 'Claude Code';
    case 'codex':
      return 'Codex';
    case 'pi':
      return 'Pi';
    default:
      return harness || 'the harness';
  }
}

/** Match clear native harness authentication/sign-in errors, never generic 403 tool denials. */
export function isAuthFailure(error: unknown): boolean {
  const message = extractErrorText(error);
  return (
    typeof message === 'string' &&
    (/\b(?:authentication_failed|authentication_error|invalid_api_key|api_key_invalid|auth_required|not_authenticated|unauthenticated|oauth_token_expired|cloud_credential_error)\b/i.test(
      message,
    ) ||
      /please\s+(?:run\s+[`'"]?(?:\/login|(?:claude|codex|pi)\s+login)[`'"]?|log\s*in|sign\s*in|authenticate)/i.test(
        message,
      ) ||
      /\bnot\s+(?:logged|signed)\s+in\b/i.test(message) ||
      /\b(?:login|sign[- ]?in|authentication)\s+required\b/i.test(message) ||
      /invalid\s+api\s*key|api\s*key\s+(?:is\s+)?(?:missing|not\s+(?:found|set)|invalid|expired)|no\s+api\s*key\s+found/i.test(
        message,
      ) ||
      /oauth\s+token\s+(?:has\s+)?expired|authentication\s+failed|failed\s+to\s+authenticate|\bunauthorized\b|HTTP\s+401\b|status(?:\s*code)?\s*[:=]?\s*401\b/i.test(
        message,
      ))
  );
}

/** A native protocol command was explicitly rejected, rather than lost. */
export class HarnessRequestError extends Error {}

/** Match native errors, never assistant answer text or generic HTTP failures. */
export function isModelRefusal(error: unknown): boolean {
  const message = extractErrorText(error);
  return (
    typeof message === 'string' &&
    (/\bmodel_(?:not_found|not_available|not_supported|access_denied)\b/i.test(
      message,
    ) ||
      /\b(?:requested )?model\s+["'][^"'\n]{1,200}["']\s+(?:does not exist|is (?:not supported|unavailable))/i.test(
        message,
      ) ||
      /["'][^"'\n]{1,200}["'] model is not supported when using Codex with a ChatGPT account/i.test(
        message,
      ))
  );
}

export function extractErrorText(error: unknown): string {
  if (error instanceof Error) {
    let text = error.message;
    if ('cause' in error && error.cause) {
      text += ' ' + extractErrorText(error.cause);
    }
    return text;
  }
  if (typeof error === 'string') return error;
  if (error && typeof error === 'object') {
    try {
      return JSON.stringify(error);
    } catch {
      return String(error);
    }
  }
  return String(error ?? '');
}

export interface ClassifiedHarnessError {
  errorClass: ErrorClass;
  retryable: boolean;
  reason: string;
}

/** Three-way text judgment for harness failure handling. */
type FailureTextClass = 'transient' | 'permanent' | 'unknown';

export function isMissingResultError(error: unknown): boolean {
  if (error instanceof HarnessResultError) {
    const message = extractErrorText(error);
    return (
      /without a(?:n)? (?:structured )?assignment result/i.test(message) ||
      /completed without a structured (?:assignment )?result/i.test(message) ||
      /invalid result (?:JSON|envelope)/i.test(message) ||
      /expected JSON envelope/i.test(message) ||
      /failed to return a(?:n)? (?:structured )?result/i.test(message) ||
      /missing result envelope/i.test(message) ||
      /empty STDOUT; expected JSON envelope/i.test(message) ||
      /no result envelope/i.test(message)
    );
  }
  return false;
}

/**
 * Classify harness/adapter errors into permanent, transient, or missing_result.
 *
 * Permanent errors (quota, billing, auth, invalid request, context length,
 * content policy, model refusal) reject immediately without retry.
 *
 * Transient errors (network drops, timeouts, HTTP 429 rate limit, 5xx server
 * error, server overloaded) are retried with exponential backoff up to maxRetries.
 */
export function classifyHarnessError(error: unknown): ClassifiedHarnessError {
  const message = extractErrorText(error);

  if (error instanceof HarnessCleanupError)
    return { errorClass: 'permanent', retryable: false, reason: message };

  if (error instanceof HarnessAuthError) {
    return {
      errorClass: 'permanent',
      retryable: false,
      reason: message || 'Harness authentication required',
    };
  }

  if (error instanceof HarnessModelError || isModelRefusal(error)) {
    return {
      errorClass: 'permanent',
      retryable: false,
      reason: message || 'Model refused or not supported',
    };
  }

  if (isMissingResultError(error)) {
    return {
      errorClass: 'missing_result',
      retryable: false,
      reason: message || 'Missing structured result envelope',
    };
  }

  const textClass = classifyFailureText(message);
  if (textClass === 'transient')
    return {
      errorClass: 'transient',
      retryable: true,
      reason: message,
    };
  // Unclassified text keeps the harness default: permanent failure.
  return {
    errorClass: 'permanent',
    retryable: false,
    reason: message,
  };
}

/**
 * Judge harness failure text as transient, permanent, or unknown. Permanent
 * patterns win over transient ones. Unclassified harness text defaults to
 * permanent failure.
 */
function classifyFailureText(message: string): FailureTextClass {
  // Permanent error checks
  const isPermanent =
    // Quota / billing
    /\b(?:insufficient_quota|quota_exceeded|exceeded_quota|credit_balance|billing_hard_limit|payment_required|account_deactivated|account_suspended)\b/i.test(
      message,
    ) ||
    /insufficient\s+quota|quota\s+exceeded|credit\s+balance|payment\s+required|billing\s+limit|billing\s+issue|account\s+suspended/i.test(
      message,
    ) ||
    // Authentication / authorization
    /\b(?:unauthorized|invalid_api_key|api_key_invalid|authentication_failed|forbidden|permission_denied)\b/i.test(
      message,
    ) ||
    /invalid\s+api\s*key|api\s*key\s+not\s+found|authentication\s+failed|permission\s+denied|unauthorized\b|HTTP\s+40[13]\b|status(?:\s*code)?\s*[:=]?\s*40[13]\b/i.test(
      message,
    ) ||
    // Invalid request
    /\b(?:invalid_request_error|bad_request|invalid_parameter)\b/i.test(
      message,
    ) ||
    /bad\s+request|invalid\s+request|HTTP\s+400\b|status(?:\s*code)?\s*[:=]?\s*400\b/i.test(
      message,
    ) ||
    // Context length exceeded
    /\b(?:context_length_exceeded|max_tokens_exceeded|maximum_context_length)\b/i.test(
      message,
    ) ||
    /context\s+length\s+exceeded|maximum\s+context\s+length|prompt\s+too\s+long|token\s+limit\s+exceeded|context\s+window\s+is\s+full/i.test(
      message,
    ) ||
    // Content policy / safety
    /\b(?:content_policy_violation|safety_policy|moderation_block)\b/i.test(
      message,
    ) ||
    /content\s+filter|safety\s+policy|content\s+policy|violat(?:es?|ing)\s+our\s+usage\s+policy/i.test(
      message,
    );

  if (isPermanent) return 'permanent';

  // Transient error checks
  const isTransient =
    // HTTP 429 rate limit
    /\b(?:rate_limit_exceeded|rate_limit|too_many_requests)\b/i.test(message) ||
    /rate\s*limit|too\s+many\s+requests|HTTP\s+429\b|status(?:\s*code)?\s*[:=]?\s*429\b/i.test(
      message,
    ) ||
    // Network drops / connection errors
    /\b(?:ECONNRESET|ETIMEDOUT|ENOTFOUND|ECONNREFUSED|EHOSTUNREACH|EPIPE|EAI_AGAIN|UND_ERR_CONNECT_TIMEOUT|UND_ERR_SOCKET)\b/i.test(
      message,
    ) ||
    /socket\s+hang\s+up|network\s+(?:error|timeout|drop)|connection\s+(?:reset|refused|closed|dropped)|fetch\s+failed/i.test(
      message,
    ) ||
    // Timeouts
    /\b(?:timeout|timed_out|deadline_exceeded)\b/i.test(message) ||
    /timed?\s*out|deadline\s+exceeded|HTTP\s+(?:408|504)\b|status(?:\s*code)?\s*[:=]?\s*(?:408|504)\b/i.test(
      message,
    ) ||
    // Server errors (5xx)
    /\b(?:server_error|internal_server_error|bad_gateway|service_unavailable|gateway_timeout)\b/i.test(
      message,
    ) ||
    /HTTP\s+50[0234]\b|status(?:\s*code)?\s*[:=]?\s*50[0234]\b|internal\s+server\s+error|bad\s+gateway|service\s+unavailable|gateway\s+timeout/i.test(
      message,
    ) ||
    // Server overloaded
    /\b(?:overloaded|service_overloaded|engine_overloaded)\b/i.test(message) ||
    /server\s+(?:is\s+)?overloaded|temporarily\s+unavailable|system\s+(?:is\s+)?overloaded|capacity\s+exceeded/i.test(
      message,
    );

  return isTransient ? 'transient' : 'unknown';
}
