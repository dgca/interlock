import { lstatSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { WorkRequest } from '@interlock/core';
import { readLabel } from '../runFolders.js';
import type { RunnerConfig } from './config.js';

/** Config object lifetime is the paired session. Never trust a path from a lease. */
const mounts = new WeakMap<RunnerConfig, string>();
export function sharedRoot(config: RunnerConfig) {
  const path = config.sharedRunFolders?.root;
  if (!path) return;
  try {
    const stat = lstatSync(path, { bigint: true });
    if (!stat.isDirectory() || realpathSync(path) !== resolve(path)) return;
    const label = readLabel(join(path, '.interlock-library'));
    const key = [stat.dev, stat.ino, stat.birthtimeNs, label].join(':');
    if (!mounts.has(config)) mounts.set(config, key);
    if (mounts.get(config) === key) return { path, label };
  } catch {
    return;
  }
}
export function mapFolder(
  config: RunnerConfig,
  work: WorkRequest,
  payload: Record<string, unknown>,
) {
  const host = work.runFolder;
  const leased = payload.runFolder as WorkRequest['runFolder'];
  if (
    !host ||
    host.state !== 'available' ||
    host.scope !== 'engine-host' ||
    leased?.state !== 'available' ||
    payload.runFolders !== 1 ||
    host.generation !== leased.generation ||
    host.library !== leased.library ||
    host.runId !== work.runId ||
    leased.runId !== work.runId ||
    payload.runId !== work.runId ||
    payload.workId !== work.id ||
    // Launch tickets describe the offer. Claiming advances its attempt once.
    payload.attempt !== work.attempt - 1 ||
    !/^[a-f0-9-]{36}$/.test(work.runId)
  )
    return;
  const root = sharedRoot(config);
  if (!root || root.label !== host.library) return;
  try {
    const path = join(root.path, work.runId);
    if (
      lstatSync(path).isDirectory() &&
      readLabel(join(path, '.interlock-generation')) === host.generation &&
      sharedRoot(config)
    )
      work.runFolder = { ...host, path, scope: 'runner-local' };
  } catch {
    /* Keep explicit engine-host scope when the share is lost. */
  }
}
