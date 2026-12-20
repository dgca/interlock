import { describe, expect, it, vi } from 'vitest';
import {
  bindUpdateBridge,
  blockingUpdateWindow,
} from '../packages/desktop/src/updateBridge.js';
import {
  DesktopUpdater,
  type UpdaterInfo,
  type UpdaterLike,
} from '../packages/desktop/src/updater.js';

describe('updater', () => {
  interface MockUpdater extends UpdaterLike {
    trigger: (e: string, ...args: unknown[]) => void;
  }

  function makeMockUpdater(): MockUpdater {
    const listeners: Record<string, ((...args: unknown[]) => void)[]> = {};
    return {
      autoDownload: false,
      autoInstallOnAppQuit: false,
      checkForUpdates: vi.fn().mockResolvedValue(undefined),
      quitAndInstall: vi.fn(),
      on: (event: string, fn: (...args: unknown[]) => void) => {
        listeners[event] = listeners[event] || [];
        listeners[event].push(fn);
      },
      trigger: (event: string, ...args: unknown[]) => {
        for (const l of listeners[event] || []) l(...args);
      },
    };
  }

  it('restores the check action when an unpackaged build skips checking', async () => {
    const updater = new DesktopUpdater({
      updater: makeMockUpdater(),
      getActiveRunCount: () => 0,
    });
    await updater.checkForUpdates();
    expect(updater.getStatus().state).toBe('idle');
  });

  it('defers update restart when runs are active, and applies when runs finish', async () => {
    const mock = makeMockUpdater();
    let activeRuns = 2;
    const beforeRestart = vi.fn();
    const statusHistory: string[] = [];

    const updater = new DesktopUpdater({
      updater: mock,
      getActiveRunCount: () => activeRuns,
      beforeRestart,
      onStatusChange: (s) => statusHistory.push(s.state),
    });

    expect(mock.autoDownload).toBe(true);
    expect(mock.autoInstallOnAppQuit).toBe(true);

    mock.trigger('checking-for-update');
    expect(updater.getStatus().state).toBe('checking');

    const info: UpdaterInfo = { version: '1.2.0' };
    mock.trigger('update-available', info);
    expect(updater.getStatus().state).toBe('available');
    expect(updater.getStatus().version).toBe('1.2.0');

    mock.trigger('update-downloaded', { version: '1.2.0' });
    expect(updater.getStatus().state).toBe('downloaded');

    const firstAttempt = await updater.requestRestartToApply();
    expect(firstAttempt).toEqual({ applied: false, deferred: true });
    expect(updater.getStatus().restartDeferred).toBe(true);
    expect(mock.quitAndInstall).not.toHaveBeenCalled();

    activeRuns = 0;
    const secondAttempt = await updater.onRunsChanged();
    expect(secondAttempt).toEqual({ applied: true, deferred: false });
    expect(beforeRestart).toHaveBeenCalledTimes(1);
    expect(mock.quitAndInstall).toHaveBeenCalledTimes(1);
  });

  it('publishes live counts and keeps the downloaded update when a restart is cancelled', async () => {
    const mock = makeMockUpdater();
    const changed = vi.fn();
    let active = 2;
    const updater = new DesktopUpdater({
      updater: mock,
      getActiveRunCount: () => active,
      onStatusChange: changed,
    });
    mock.trigger('update-available', {
      version: '0.3.4',
      releaseNotes: 'Changes',
    });
    mock.trigger('update-downloaded', { version: '0.3.4' });
    await updater.requestRestartToApply();
    active = 1;
    await updater.onRunsChanged();
    expect(changed).toHaveBeenLastCalledWith(
      expect.objectContaining({
        activeRuns: 1,
        restartDeferred: true,
        releaseNotes: 'Changes',
      }),
    );
    updater.cancelRestart();
    await updater.checkForUpdates();
    expect(mock.checkForUpdates).not.toHaveBeenCalled();
    active = 0;
    await updater.onRunsChanged();
    expect(changed).toHaveBeenLastCalledWith(
      expect.objectContaining({
        activeRuns: 0,
        restartDeferred: false,
        state: 'downloaded',
      }),
    );
    expect(mock.quitAndInstall).not.toHaveBeenCalled();
  });

  it('requires a fresh request after unsaved edits interrupt a scheduled restart', async () => {
    const mock = makeMockUpdater();
    let active = 1;
    const updater = new DesktopUpdater({
      updater: mock,
      getActiveRunCount: () => active,
    });
    mock.trigger('update-downloaded');
    await updater.requestRestartToApply();
    updater.setUnsaved(true);
    expect(updater.getStatus().restartDeferred).toBe(false);
    active = 0;
    await updater.requestRestartToApply();
    updater.setUnsaved(false);
    await updater.onRunsChanged();
    expect(mock.quitAndInstall).not.toHaveBeenCalled();
    await Promise.all([
      updater.requestRestartToApply(),
      updater.requestRestartToApply(),
    ]);
    expect(mock.quitAndInstall).toHaveBeenCalledTimes(1);
  });

  it('rechecks active runs, cancellation and the renderer before stopping the engine', async () => {
    const mock = makeMockUpdater();
    let active = 0;
    const beforeRestart = vi.fn();
    const canRestart = vi.fn().mockResolvedValue(true);
    const updater = new DesktopUpdater({
      updater: mock,
      getActiveRunCount: () => active,
      canRestart,
      beforeRestart,
    });
    mock.trigger('update-downloaded');
    const immediate = updater.requestRestartToApply();
    active = 1;
    expect((await immediate).deferred).toBe(true);
    active = 0;
    const pending = updater.onRunsChanged();
    updater.cancelRestart();
    await pending;
    canRestart.mockResolvedValue(false);
    await updater.requestRestartToApply();
    expect(beforeRestart).not.toHaveBeenCalled();
    expect(mock.quitAndInstall).not.toHaveBeenCalled();
    expect(updater.getStatus().restartDeferred).toBe(false);
  });
});

it('restricts update IPC to the local app in the primary window', () => {
  const origin = 'http://127.0.0.1:4310';
  const frame = { origin };
  const handlers = new Map<
    string,
    (event: { senderFrame: unknown }) => unknown
  >();
  const contents = {
    mainFrame: frame,
    ipc: { handle: handlers.set.bind(handlers), on: vi.fn() },
    on: vi.fn(),
    isDestroyed: () => false,
    send: vi.fn(),
  };
  const updater = new DesktopUpdater({ getActiveRunCount: () => 0 });
  const bridge = bindUpdateBridge(contents as never, origin, updater);
  const status = handlers.get('updates:status')!;
  expect(status({ senderFrame: frame })).toEqual(updater.getStatus());
  expect(() => status({ senderFrame: { origin } })).toThrow(
    'Invalid update request',
  );
  bridge.publish(updater.getStatus());
  expect(contents.send).toHaveBeenCalledTimes(1);
  frame.origin = 'https://example.org';
  expect(() => status({ senderFrame: frame })).toThrow(
    'Invalid update request',
  );
  bridge.publish(updater.getStatus());
  expect(contents.send).toHaveBeenCalledTimes(1);
});

it('blocks restart on an unsaved edit or unreachable renderer in a secondary window', async () => {
  const origin = 'http://127.0.0.1:4310';
  const makeWindow = () => ({
    webContents: {
      mainFrame: { origin },
      isLoadingMainFrame: () => false,
      executeJavaScript: vi.fn().mockResolvedValue(true),
    },
  });
  const primary = makeWindow();
  const secondary = makeWindow();
  const check = () =>
    blockingUpdateWindow([primary, secondary] as never, origin);
  secondary.webContents.executeJavaScript.mockResolvedValueOnce(false);
  expect(await check()).toBe(secondary);
  secondary.webContents.executeJavaScript.mockRejectedValueOnce(
    new Error('Renderer unavailable'),
  );
  expect(await check()).toBe(secondary);
  expect(await check()).toBeUndefined();
  secondary.webContents.mainFrame.origin = 'https://example.org';
  expect(await check()).toBe(secondary);
  expect(secondary.webContents.executeJavaScript).toHaveBeenCalledTimes(3);
});
