import { lstatSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { z } from 'zod';

const runnerHarnessIds = ['claude-code', 'codex', 'pi'] as const;
export type RunnerHarnessId = (typeof runnerHarnessIds)[number];

export function isRunnerHarnessId(value: string): value is RunnerHarnessId {
  return (runnerHarnessIds as readonly string[]).includes(value);
}

const MAX_PERSISTED_SESSIONS = 500;

const runnerConfigSchema = z
  .object({
    url: z.string().trim().min(1),
    profileId: z.string().trim().min(1),
    clientId: z.string().trim().min(1),
    token: z.string().trim().min(1),
    root: z.string().trim().min(1),
    sharedRunFolders: z
      .object({
        enabled: z.literal(true),
        root: z.string().startsWith('/').max(4096),
      })
      .strict()
      .optional(),
    harness: z.enum(runnerHarnessIds).optional(),
  })
  .strict();

export type RunnerConfig = z.infer<typeof runnerConfigSchema>;

const persistedRunnerSessionSchema = z
  .object({
    sessionId: z.string().min(1),
    workId: z.string().min(1),
    runId: z.string().min(1),
    idempotencyKey: z.string().min(1),
    status: z.enum(['working', 'ended']),
    updatedAt: z.string().min(1),
    archived: z.boolean().optional(),
  })
  .strict();

export type PersistedRunnerSession = z.infer<
  typeof persistedRunnerSessionSchema
>;

export interface RunnerState {
  sessions: Record<string, PersistedRunnerSession>;
}

/** Default path for the paired remote runner config file (contains bearer token). */
export function defaultRunnerConfigPath(
  env: NodeJS.ProcessEnv = process.env,
): string {
  const override = env.INTERLOCK_RUNNER_CONFIG;
  if (override !== undefined) {
    const trimmed = override.trim();
    if (!trimmed) {
      throw new Error('INTERLOCK_RUNNER_CONFIG must not be empty.');
    }
    return resolve(trimmed);
  }
  return join(homedir(), '.config', 'interlock', 'runner.json');
}

/** Persisted session/idempotency state lives beside the runner config file. */
function runnerStatePath(configPath: string): string {
  return `${resolve(configPath)}.state.json`;
}

/** Reuse an existing stable clientId or generate a new runner clientId. */
export function ensureClientId(existing?: string): string {
  const trimmed = existing?.trim();
  return trimmed ? trimmed : `runner_${randomUUID()}`;
}

function writeJsonAtomic(filePath: string, value: unknown): string {
  const resolved = resolve(filePath);
  const dir = dirname(resolved);
  const dirExisted = existsSync(dir);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!dirExisted) {
    try {
      chmodSync(dir, 0o700);
    } catch {
      // Best effort on platforms that ignore POSIX modes.
    }
  }
  const tmpPath = join(
    dir,
    `.${basename(resolved)}.${process.pid}.${randomUUID()}.tmp`,
  );
  try {
    writeFileSync(tmpPath, `${JSON.stringify(value, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });
    try {
      chmodSync(tmpPath, 0o600);
    } catch {
      // Best effort on platforms that ignore POSIX modes.
    }
    renameSync(tmpPath, resolved);
  } catch (error) {
    try {
      rmSync(tmpPath, { force: true });
    } catch {
      // Ignore cleanup errors.
    }
    throw error;
  }
  return resolved;
}

/** Atomically write the runner config with owner-only permissions (0600). */
export function saveRunnerConfig(
  config: RunnerConfig,
  configPath: string = defaultRunnerConfigPath(),
): string {
  const parsed = runnerConfigSchema.parse(config);
  return writeJsonAtomic(configPath, parsed);
}

/** Load and validate a paired runner configuration file. */
export function loadRunnerConfig(
  configPath: string = defaultRunnerConfigPath(),
): RunnerConfig {
  const resolved = resolve(configPath);
  if (!existsSync(resolved)) {
    throw new Error(
      `Runner config not found at ${resolved}. Run 'interlock runner pair <url>' first.`,
    );
  }
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(resolved, 'utf8'));
  } catch (error) {
    throw new Error(
      `Could not parse runner config at ${resolved}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  const parsed = runnerConfigSchema.parse(raw);
  if (parsed.sharedRunFolders) {
    const stat = lstatSync(resolved);
    if (!stat.isFile() || stat.uid !== process.getuid?.() || stat.mode & 0o077)
      throw Error('Shared run folders require an owner-only config file.');
  }
  return parsed;
}

/** Read an existing runner config if present and valid; otherwise return undefined. */
export function readRunnerConfigIfExists(
  configPath: string = defaultRunnerConfigPath(),
): RunnerConfig | undefined {
  const resolved = resolve(configPath);
  if (!existsSync(resolved)) return undefined;
  try {
    return loadRunnerConfig(resolved);
  } catch {
    return undefined;
  }
}

/** Load persisted session state beside the runner config; missing files start empty. */
export function loadRunnerState(configPath: string): RunnerState {
  const path = runnerStatePath(configPath);
  if (!existsSync(path)) return { sessions: {} };
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return { sessions: {} };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { sessions: {} };
  }
  const rawSessions = (raw as { sessions?: unknown }).sessions;
  if (
    !rawSessions ||
    typeof rawSessions !== 'object' ||
    Array.isArray(rawSessions)
  ) {
    return { sessions: {} };
  }
  const sessions: Record<string, PersistedRunnerSession> = {};
  for (const [key, entry] of Object.entries(
    rawSessions as Record<string, unknown>,
  )) {
    const parsed = persistedRunnerSessionSchema.safeParse(entry);
    if (parsed.success) {
      sessions[key] = parsed.data;
    }
  }
  return { sessions: pruneSessions(sessions) };
}

/** Persist bounded session state (latest 500 entries) atomically beside config. */
export function saveRunnerState(configPath: string, state: RunnerState): void {
  const pruned = pruneSessions(state.sessions);
  state.sessions = pruned;
  writeJsonAtomic(runnerStatePath(configPath), { sessions: pruned });
}

function pruneSessions(
  sessions: Record<string, PersistedRunnerSession>,
): Record<string, PersistedRunnerSession> {
  const entries = Object.entries(sessions);
  if (entries.length <= MAX_PERSISTED_SESSIONS) return sessions;
  entries.sort(([, a], [, b]) => {
    const aMs = Date.parse(a.updatedAt) || 0;
    const bMs = Date.parse(b.updatedAt) || 0;
    return bMs - aMs;
  });
  return Object.fromEntries(entries.slice(0, MAX_PERSISTED_SESSIONS));
}
