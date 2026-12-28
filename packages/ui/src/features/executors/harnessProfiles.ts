import type { RunnerHarness } from '@interlock/core';
import type { api } from '../../lib/api';

export type HarnessProfile = Awaited<
  ReturnType<typeof api.executors.profiles.query>
>[number];

export type RunnerClientInfo = {
  credential?: boolean;
  paired?: boolean;
  tokenId?: string;
  clientId?: string;
  runFolders?: boolean;
  lastPolledAt?: string;
  harnesses?: RunnerHarness[];
  root?: string;
};

const builtInNames: Record<RunnerHarness, string> = {
  'claude-code': 'Claude Code',
  codex: 'Codex',
  pi: 'Pi',
};

export const runnerHarnessIds: readonly RunnerHarness[] = [
  'claude-code',
  'codex',
  'pi',
];

const runnerHarnessSet = new Set<string>(runnerHarnessIds);

function isRunnerHarness(value: unknown): value is RunnerHarness {
  return typeof value === 'string' && runnerHarnessSet.has(value);
}

export function isRunnerProfile(profile: HarnessProfile): boolean {
  return (
    profile.harness === 'custom' &&
    profile.mode === 'launcher' &&
    profile.transport === 'pull' &&
    Boolean(profile.runner)
  );
}

export function runnerHarnessLabel(id: RunnerHarness): string {
  return builtInNames[id];
}

export function runnerClientInfo(
  profile: HarnessProfile,
): RunnerClientInfo | undefined {
  if (!('client' in profile.detection)) return undefined;
  const raw = profile.detection.client;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const record = raw as Record<string, unknown>;
  const harnesses = Array.isArray(record.harnesses)
    ? record.harnesses.filter(isRunnerHarness)
    : undefined;
  return {
    ...(typeof record.credential === 'boolean'
      ? { credential: record.credential }
      : {}),
    ...(typeof record.paired === 'boolean' ? { paired: record.paired } : {}),
    ...(typeof record.tokenId === 'string' ? { tokenId: record.tokenId } : {}),
    ...(typeof record.clientId === 'string'
      ? { clientId: record.clientId }
      : {}),
    ...(record.runFolders === 1 ? { runFolders: true } : {}),
    ...(typeof record.lastPolledAt === 'string'
      ? { lastPolledAt: record.lastPolledAt }
      : {}),
    ...(harnesses ? { harnesses } : {}),
    ...(typeof record.root === 'string' ? { root: record.root } : {}),
  };
}

export function isPrimaryHarness(profile: HarnessProfile) {
  return profile.harness === 'custom' || profile.id === profile.harness;
}

export function harnessLabel(profile: HarnessProfile) {
  return isPrimaryHarness(profile) && profile.harness !== 'custom'
    ? builtInNames[profile.harness]
    : profile.name;
}

export function isAvailableHarness(profile: HarnessProfile) {
  if (isRunnerProfile(profile)) return profile.enabled;
  return harnessAvailability(profile) === undefined;
}

export function harnessAvailability(profile: HarnessProfile) {
  if (!profile.enabled) return 'disabled';
  if (isRunnerProfile(profile) && profile.detection.status !== 'detected')
    return 'offline';
  if (profile.detection.status !== 'detected') return 'unavailable';
}

export function integrationReturnFocusId(profileId?: string) {
  return profileId ? `harness-defaults-${profileId}` : 'add-integration';
}

/** A shared connection failure belongs above the table. Leave distinct
 * diagnostics and paired runner instructions on their own rows. */
export function sharedHarnessIssue(profiles: HarnessProfile[]) {
  const unavailable = profiles.filter(
    (profile) =>
      !isRunnerProfile(profile) && profile.detection.status === 'unavailable',
  );
  const issue = unavailable[0]?.detection.message;
  if (
    issue &&
    unavailable.length > 1 &&
    unavailable.every((p) => p.detection.message === issue)
  )
    return issue;
}
