import type {
  ExecutorProfile,
  ManagedExecution,
  RecoveryEvent,
  TranscriptEvent,
  WorkRequest,
} from '@interlock/core';
import type { SchedulerErrors } from '../log.js';
import { now } from './supervision.js';

export interface LauncherSession {
  idempotencyKey: string;
  workId: string;
  runId: string;
  profile: ExecutorProfile;
  claimTicket: string;
  sessionId: string;
  sessionName?: string;
  resumeCommand?: string;
  deepLink?: string;
  cwd: string;
  /** `unknown`: a pull client did not answer, so recovery must not assume idle. */
  status: 'working' | 'idle' | 'needs_attention' | 'ended' | 'unknown';
  launchedAt: string;
  lastStatusAt: number;
  archived: boolean;
  cleanupFailed?: boolean;
}

export interface ClaimTicket {
  ticket: string;
  workId: string;
  runId: string;
  profileId: string;
  idempotencyKey: string;
  issuedAt: string;
  used: boolean;
}

/** Launch state the manager owns and reads; the supervisor updates it in place. */
export interface LauncherState {
  claimTickets: Map<string, ClaimTicket>;
  launchedWork: Map<string, LauncherSession>;
  launchIdempotency: Map<string, LauncherSession>;
  launcherStops: Map<string, Promise<void>>;
  launcherCommands: Map<string, Map<string, Promise<string>>>;
  customCommands: Set<{ abort: AbortController; done: Promise<string> }>;
}

/** Supervision operations the launcher shares with native executions. */
export interface LauncherHost {
  readonly errors: SchedulerErrors;
  stopped(): boolean;
  mcpUrl(): string | undefined;
  publicMcpUrl(): string | undefined;
  apiToken(): string | undefined;
  latest(workId: string): ManagedExecution | undefined;
  write(record: ManagedExecution): void;
  log(record: ManagedExecution, message: string): void;
  interrupted(record: ManagedExecution, reason: string): void;
  recordRecoveryEvent(record: ManagedExecution, event: RecoveryEvent): void;
  resolveSessionName(work: WorkRequest, profile: ExecutorProfile): string;
  stopExecution(executionId: string): unknown;
  schedule(): void;
  appendTranscript(
    profileId: string,
    workId: string,
    events: TranscriptEvent[],
  ): number;
}

/**
 * Release a confirmed-ended delegated session once its work item has moved
 * past that launch's attempt and returned to `available` (for example after a
 * lease expiry or retryable failure), allowing ordinary retry admission.
 */
export function releaseEndedLauncherSession(
  state: Pick<
    LauncherState,
    'claimTickets' | 'launchedWork' | 'launchIdempotency'
  >,
  host: Pick<LauncherHost, 'latest' | 'write' | 'schedule'>,
  session: LauncherSession,
  current?: WorkRequest,
  schedule = false,
): boolean {
  if (
    session.status !== 'ended' ||
    current?.status !== 'available' ||
    `${current.id}:${current.attempt}` === session.idempotencyKey ||
    session.cleanupFailed
  )
    return false;
  const record = host.latest(session.workId);
  if (record?.state === 'interrupted') return false;
  state.claimTickets.delete(session.workId);
  state.launchedWork.delete(session.workId);
  state.launchIdempotency.delete(session.idempotencyKey);
  if (
    record &&
    record.attempt === current.attempt &&
    record.state !== 'failed'
  ) {
    record.state = 'failed';
    record.error ??=
      current.error ?? 'Remote session ended before completing the assignment';
    record.endedAt ??= now();
    host.write(record);
  }
  if (schedule) host.schedule();
  return true;
}
