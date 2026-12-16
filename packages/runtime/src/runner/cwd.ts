import { realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';

/** Rejected working directory outside the configured runner root. */
export class RunnerCwdError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RunnerCwdError';
  }
}

function resolveRealDirectory(target: string, label: string): string {
  let realPath: string;
  try {
    realPath = realpathSync(target);
  } catch (error) {
    throw new RunnerCwdError(
      `${label} "${target}" does not exist or is not accessible: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  let stats: ReturnType<typeof statSync>;
  try {
    stats = statSync(realPath);
  } catch (error) {
    throw new RunnerCwdError(
      `Could not inspect ${label.toLowerCase()} "${realPath}": ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!stats.isDirectory()) {
    throw new RunnerCwdError(`${label} "${realPath}" is not a directory.`);
  }
  return realPath;
}

/**
 * Validate and resolve an assignment working directory against the runner's
 * configured root directory, rejecting path traversal, prefix tricks, and
 * symlink escapes.
 */
export function resolveRunnerCwd(root: string, requestedCwd?: string): string {
  const trimmedRoot = root.trim();
  if (!trimmedRoot) {
    throw new RunnerCwdError('Runner root directory must not be empty.');
  }
  const realRoot = resolveRealDirectory(resolve(trimmedRoot), 'Runner root');
  const trimmedRequested = requestedCwd?.trim();
  if (!trimmedRequested) {
    return realRoot;
  }
  const candidate = isAbsolute(trimmedRequested)
    ? resolve(trimmedRequested)
    : resolve(realRoot, trimmedRequested);
  const realCandidate = resolveRealDirectory(
    candidate,
    'Requested working directory',
  );
  const rel = relative(realRoot, realCandidate);
  if (
    rel === '..' ||
    rel.startsWith(`..${sep}`) ||
    rel.startsWith('../') ||
    rel.startsWith('..\\') ||
    isAbsolute(rel)
  ) {
    throw new RunnerCwdError(
      `Requested working directory "${requestedCwd}" resolves to "${realCandidate}", which is outside runner root "${realRoot}".`,
    );
  }
  return realCandidate;
}

const RUNNER_CWD_REJECTION_PATTERNS = [
  /Requested working directory ".*" (?:does not exist or is not accessible|is not a directory|resolves to ".*", which is outside runner root)/i,
  /Could not inspect (?:requested working directory|runner root) "/i,
  /Runner root (?:directory must not be empty|".*" (?:does not exist or is not accessible|is not a directory))/i,
];

/** Match error text produced by `RunnerCwdError` (including pull-launcher wrappers). */
export function isRunnerCwdRejection(message: string): boolean {
  return RUNNER_CWD_REJECTION_PATTERNS.some((pattern) => pattern.test(message));
}
