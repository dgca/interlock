import type { App, BrowserWindow } from 'electron';
import type { DesktopEngineLifecycle } from './lifecycle.js';
import { blockingUpdateWindow } from './updateBridge.js';

const quitFlag = '--interlock-local-quit';

export function claimInstance(
  app: Pick<App, 'requestSingleInstanceLock'>,
  local: boolean,
  argv: string[],
) {
  if (!argv.includes(quitFlag)) return app.requestSingleInstanceLock();
  // A request that races the previous instance's exit must not start a server.
  if (local) app.requestSingleInstanceLock({ localQuit: process.execPath });
  return false;
}

export function isLocalQuit(local: boolean, argv: string[], data: unknown) {
  return (
    local &&
    argv.includes(quitFlag) &&
    typeof data === 'object' &&
    data !== null &&
    'localQuit' in data &&
    data.localQuit === process.execPath
  );
}

export async function quitForLocalUpdate(
  lifecycle: Pick<
    DesktopEngineLifecycle,
    'getMode' | 'getEngineUrl' | 'getPendingWorkdir' | 'suspend'
  >,
  change: { busy: boolean },
  allWindows: () => BrowserWindow[],
  blocked: () => boolean,
  quit: () => void,
) {
  const unavailable = () =>
    lifecycle.getMode() !== 'owned' ||
    lifecycle.getPendingWorkdir() ||
    blocked();
  if (change.busy || unavailable()) return;
  const windows = allWindows();
  if (!windows.length || windows.some((win) => !win.isEnabled())) return;

  // Reuse the same exclusion as a library switch. No data, CLI, workdir or
  // interactive quit operation may start while checking the renderer guards.
  change.busy = true;
  let timeout: NodeJS.Timeout | undefined;
  try {
    for (const win of windows) win.setEnabled(false);
    const unsafe = await Promise.race([
      blockingUpdateWindow(windows, lifecycle.getEngineUrl()),
      new Promise<true>((resolve) => {
        timeout = setTimeout(() => resolve(true), 3000);
      }),
    ]);
    if (
      unsafe ||
      unavailable() ||
      allWindows().some((win) => !windows.includes(win))
    )
      return;

    // Drain requests and check runs and background activity under the server
    // lock. A refusal leaves the original engine running.
    const release = await lifecycle.suspend();
    if (!release) return;
    release();
    quit();
  } finally {
    clearTimeout(timeout);
    change.busy = false;
    for (const win of windows) if (!win.isDestroyed()) win.setEnabled(true);
  }
}
