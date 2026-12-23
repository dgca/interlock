import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  bindUpdateBridge,
  blockingUpdateWindow,
} from '../packages/desktop/src/updateBridge.js';
import {
  DesktopUpdater,
  type UpdaterInfo,
  type UpdaterStatus,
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

  describe('automatic checks', () => {
    const hour = 3_600_000;
    beforeEach(() => {
      vi.useFakeTimers({ now: new Date('2026-01-01T00:00:00Z') });
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    function setup(getActiveRunCount = () => 0) {
      const mock = makeMockUpdater();
      const onRestartError = vi.fn();
      const onStatusChange = vi.fn<(status: UpdaterStatus) => void>();
      const updater = new DesktopUpdater({
        updater: mock,
        getActiveRunCount,
        onRestartError,
        onStatusChange,
      });
      const options = {
        platform: 'darwin' as const,
        packaged: true,
        powerMonitor: new EventEmitter(),
        blocked: vi.fn(() => false),
      };
      const check = vi.mocked(mock.checkForUpdates);
      return { mock, updater, options, check, onRestartError, onStatusChange };
    }

    it('requires a packaged Mac and an updater', () => {
      const { updater, options } = setup();
      updater.startAutomaticChecks({ ...options, platform: 'linux' });
      updater.startAutomaticChecks({ ...options, packaged: false });
      new DesktopUpdater({ getActiveRunCount: () => 0 }).startAutomaticChecks(
        options,
      );
      expect(vi.getTimerCount()).toBe(0);
      expect(options.powerMonitor.listenerCount('resume')).toBe(0);
    });

    it('defers startup, coalesces overdue wakes and stops only on disposal', async () => {
      const { updater, options, check } = setup();
      const wake = () => options.powerMonitor.emit('resume');
      updater.startAutomaticChecks(options);
      updater.startAutomaticChecks(options);
      expect(check).not.toHaveBeenCalled();
      expect(options.powerMonitor.listenerCount('resume')).toBe(1);
      await vi.advanceTimersByTimeAsync(0);
      expect(check).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(hour - 1);
      wake();
      expect(check).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(check).toHaveBeenCalledTimes(2);

      vi.setSystemTime(Date.now() + 5 * hour);
      wake();
      wake();
      await vi.advanceTimersByTimeAsync(hour - 1);
      expect(check).toHaveBeenCalledTimes(3);
      await vi.advanceTimersByTimeAsync(1);
      expect(check).toHaveBeenCalledTimes(4);
      options.blocked.mockReturnValueOnce(true);
      await vi.advanceTimersByTimeAsync(hour);
      expect(check).toHaveBeenCalledTimes(4);
      await vi.advanceTimersByTimeAsync(hour);
      expect(check).toHaveBeenCalledTimes(5);

      updater.stopAutomaticChecks();
      expect(options.powerMonitor.listenerCount('resume')).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(hour);
      wake();
      expect(check).toHaveBeenCalledTimes(5);
      const relaunched = setup();
      relaunched.updater.startAutomaticChecks(relaunched.options);
      await vi.advanceTimersByTimeAsync(0);
      expect(relaunched.check).toHaveBeenCalledOnce();
    });

    it.each(['manual', 'scheduled'])(
      'shares a pending %s check even across early events',
      async (first) => {
        const { updater, options, check, mock } = setup();
        let finish!: () => void;
        check.mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              finish = () => resolve(null);
            }),
        );
        updater.startAutomaticChecks(options);
        if (first === 'manual') void updater.checkForUpdates();
        await vi.advanceTimersByTimeAsync(0);
        expect(updater.getStatus().state).toBe('checking');
        mock.trigger('update-not-available');
        await updater.checkForUpdates();
        await vi.advanceTimersByTimeAsync(hour);
        expect(check).toHaveBeenCalledOnce();
        finish();
        await vi.advanceTimersByTimeAsync(hour);
        expect(check).toHaveBeenCalledTimes(2);
      },
    );

    it('keeps a single download and publishes readiness without scheduling a restart', async () => {
      let runs = 1;
      const { updater, mock, options, check, onStatusChange } = setup(
        () => runs,
      );
      const send = vi.fn();
      const frame = { origin: 'http://localhost' };
      const bridge = bindUpdateBridge(
        {
          mainFrame: frame,
          send,
          ipc: { handle: vi.fn(), on: vi.fn() },
          on: vi.fn(),
          isDestroyed: () => false,
        } as never,
        frame.origin,
        updater,
      );
      onStatusChange.mockImplementation((status) => bridge.publish(status));
      const info = { version: '1.2.3', releaseNotes: 'Release notes' };
      check.mockImplementationOnce(() => {
        mock.trigger('update-available', info);
        return Promise.resolve({ downloadPromise: Promise.resolve([]) });
      });
      updater.startAutomaticChecks(options);
      await vi.advanceTimersByTimeAsync(hour);
      await updater.checkForUpdates();
      expect(updater.getStatus().state).toBe('available');
      mock.trigger('update-downloaded', { version: info.version });
      await vi.advanceTimersByTimeAsync(hour);
      expect(send).toHaveBeenLastCalledWith(
        'updates:changed',
        expect.objectContaining({
          ...info,
          state: 'downloaded',
          restartDeferred: false,
        }),
      );
      expect(mock.autoDownload && mock.autoInstallOnAppQuit).toBe(true);
      expect(mock.quitAndInstall).not.toHaveBeenCalled();
      await updater.requestRestartToApply();
      await vi.advanceTimersByTimeAsync(hour);
      expect(updater.getStatus().restartDeferred).toBe(true);
      expect(check).toHaveBeenCalledOnce();
      expect(mock.quitAndInstall).not.toHaveBeenCalled();
      runs = 0;
      await updater.onRunsChanged();
      expect(mock.quitAndInstall).toHaveBeenCalledOnce();
    });

    it('handles an offline error event and rejection once, then retries on schedule', async () => {
      const { updater, options, mock, check, onStatusChange, onRestartError } =
        setup();
      check.mockImplementationOnce(() => {
        const error = new Error('Offline');
        mock.trigger('error', error);
        return Promise.reject(error);
      });
      updater.startAutomaticChecks(options);
      await vi.advanceTimersByTimeAsync(hour - 1);
      expect(check).toHaveBeenCalledOnce();
      expect(onStatusChange.mock.calls.map(([status]) => status.state)).toEqual(
        ['checking', 'error'],
      );
      expect(onRestartError).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(check).toHaveBeenCalledTimes(2);
      expect(updater.getStatus().state).toBe('idle');
    });

    it('catches late download rejection during quit and permits manual recovery', async () => {
      const { updater, options, mock, check, onRestartError } = setup();
      let reject!: (error: Error) => void;
      const downloadPromise = new Promise((_, fail) => {
        reject = fail;
      });
      check.mockImplementationOnce(() => {
        mock.trigger('update-available');
        return Promise.resolve({ downloadPromise });
      });
      updater.startAutomaticChecks(options);
      await vi.advanceTimersByTimeAsync(hour);
      options.blocked.mockReturnValue(true);
      reject(new Error('Download interrupted'));
      await vi.advanceTimersByTimeAsync(0);
      expect(updater.getStatus().state).toBe('error');
      expect(onRestartError).not.toHaveBeenCalled();
      options.blocked.mockReturnValue(false);
      await updater.checkForUpdates();
      expect(check).toHaveBeenCalledTimes(2);
      expect(updater.getStatus().state).toBe('idle');
      mock.trigger('update-downloaded');
      vi.mocked(mock.quitAndInstall).mockImplementation(() => {
        throw new Error('Installation failed');
      });
      await updater.requestRestartToApply();
      expect(onRestartError).toHaveBeenCalledOnce();
    });

    it('keeps a provider reset deadline across a failed manual retry', async () => {
      const { updater, options, check } = setup();
      const reset = String((Date.now() + 3 * hour) / 1000);
      const headers = JSON.stringify({ 'x-ratelimit-reset': [reset] }, null, 2);
      check
        .mockRejectedValueOnce(new Error('403 Forbidden\nHeaders: ' + headers))
        .mockRejectedValueOnce(new Error('Offline'));
      updater.startAutomaticChecks(options);
      await vi.advanceTimersByTimeAsync(0);
      await updater.checkForUpdates();
      await vi.advanceTimersByTimeAsync(3 * hour - 1);
      expect(check).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(check).toHaveBeenCalledTimes(3);
    });

    it.each([
      ['["8100"]', 2.25],
      ['"Thu, 01 Jan 2026 03:00:00 GMT"', 3],
      ['"invalid"', 1],
      ['broken', 1],
    ] as const)(
      'respects Retry-After %s without blocking a manual check',
      async (value, hours) => {
        const { updater, options, check } = setup();
        check.mockRejectedValueOnce(
          new Error(
            'HttpError: 429 Too Many Requests\nHeaders: {\n  "retry-after": ' +
              value +
              '\n}\n    at request',
          ),
        );
        updater.startAutomaticChecks(options);
        await vi.advanceTimersByTimeAsync(0);
        await updater.checkForUpdates();
        expect(check).toHaveBeenCalledTimes(2);
        await vi.advanceTimersByTimeAsync(hours * hour - 1);
        options.powerMonitor.emit('resume');
        expect(check).toHaveBeenCalledTimes(2);
        await vi.advanceTimersByTimeAsync(1);
        expect(check).toHaveBeenCalledTimes(3);
      },
    );
  });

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
