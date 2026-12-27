import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch } from '../packages/desktop/src/launch.js';
import { expect, it, vi } from 'vitest';
import {
  claimInstance,
  isLocalQuit,
  quitForLocalUpdate,
} from '../packages/desktop/src/localQuit.js';

it('only requests shutdown in the same local bundle and never starts a server for the quit flag', () => {
  const args = ['Interlock', '--interlock-local-quit'];
  const data = { localQuit: process.execPath };
  const app = { requestSingleInstanceLock: vi.fn(() => true) };
  expect(claimInstance(app, false, args)).toBe(false);
  expect(app.requestSingleInstanceLock).not.toHaveBeenCalled();
  expect(claimInstance(app, true, args)).toBe(false);
  expect(app.requestSingleInstanceLock).toHaveBeenCalledWith(data);
  expect(isLocalQuit(true, args, data)).toBe(true);
  expect(isLocalQuit(false, args, data)).toBe(false);
  expect(isLocalQuit(true, args, { localQuit: '/other' })).toBe(false);
  expect(isLocalQuit(true, args, undefined)).toBe(false);
  expect(isLocalQuit(true, ['--interlock-local-quit=no'], data)).toBe(false);
  expect(claimInstance(app, true, [])).toBe(true);
  app.requestSingleInstanceLock.mockReturnValue(false);
  expect(claimInstance(app, false, [])).toBe(false);
  expect(app.requestSingleInstanceLock).toHaveBeenLastCalledWith();
});

const origin = 'http://127.0.0.1:4310';
function windowFixture() {
  return {
    isEnabled: () => true,
    isDestroyed: () => false,
    setEnabled: vi.fn(),
    webContents: {
      mainFrame: { origin },
      isLoadingMainFrame: () => false,
      executeJavaScript: vi.fn(() => Promise.resolve(true)),
    },
  };
}

function fixture() {
  const windows = [windowFixture(), windowFixture()];
  const release = vi.fn();
  const lifecycle = {
    getMode: vi.fn<() => 'owned' | 'attached'>(() => 'owned'),
    getPendingWorkdir: vi.fn<() => string | undefined>(),
    getEngineUrl: () => origin,
    suspend: vi.fn<() => Promise<undefined | (() => void)>>(() =>
      Promise.resolve(release),
    ),
  };
  const change = { busy: false };
  const blocked = vi.fn(() => false);
  const quit = vi.fn();
  const request = () =>
    quitForLocalUpdate(
      lifecycle,
      change,
      () => [...windows] as never,
      blocked,
      quit,
    );
  return { windows, release, lifecycle, change, blocked, quit, request };
}

it('serializes requests, guards all windows and quits once the engine releases the library', async () => {
  const { request, lifecycle, release, quit, change, windows } = fixture();
  const first = request();
  expect(change.busy).toBe(true);
  await Promise.all([first, request()]);
  expect(lifecycle.suspend).toHaveBeenCalledOnce();
  for (const win of windows) {
    expect(win.setEnabled).toHaveBeenCalledWith(false);
    expect(win.webContents.executeJavaScript).toHaveBeenCalledBefore(
      lifecycle.suspend,
    );
  }
  expect(release).toHaveBeenCalledBefore(quit);
  expect(quit).toHaveBeenCalledOnce();
});

it('leaves attached engines, pending workdirs and library operations alone', async () => {
  const { request, lifecycle, change, windows, blocked } = fixture();
  lifecycle.getMode.mockReturnValueOnce('attached');
  await request();
  lifecycle.getPendingWorkdir.mockReturnValueOnce('/next');
  await request();
  blocked.mockReturnValueOnce(true);
  await request();
  change.busy = true;
  await request();
  expect(change.busy).toBe(true);
  expect(windows[0].setEnabled).not.toHaveBeenCalled();
  expect(lifecycle.suspend).not.toHaveBeenCalled();
});

it('honors unsaved changes in secondary windows and rechecks after waiting', async () => {
  const { request, lifecycle, windows, blocked } = fixture();
  windows[1].webContents.executeJavaScript.mockResolvedValueOnce(false);
  await request();
  blocked.mockReturnValueOnce(false).mockReturnValueOnce(true);
  await request();
  const check = request();
  windows.push(windowFixture());
  await check;
  expect(lifecycle.suspend).not.toHaveBeenCalled();
  expect(windows[0].setEnabled).toHaveBeenLastCalledWith(true);
});

it('re-enables windows if a renderer hangs or the server refuses to suspend', async () => {
  const { request, lifecycle, quit, change, windows } = fixture();
  vi.useFakeTimers();
  try {
    windows[0].webContents.executeJavaScript.mockReturnValueOnce(
      new Promise(() => {}),
    );
    const pending = request();
    await vi.advanceTimersByTimeAsync(3000);
    await pending;
    expect(lifecycle.suspend).not.toHaveBeenCalled();
    lifecycle.suspend.mockResolvedValueOnce(undefined);
    await request();
    expect(lifecycle.suspend).toHaveBeenCalledOnce();
    expect(change.busy).toBe(false);
    expect(quit).not.toHaveBeenCalled();
    for (const win of windows)
      expect(win.setEnabled).toHaveBeenLastCalledWith(true);
  } finally {
    vi.useRealTimers();
  }
});

it('rejects guarded launches against a different library, login shell override or changed port', async () => {
  const home = mkdtempSync(join(tmpdir(), 'desktop-local-launch-'));
  const expectedDatabase = join(home, '.interlock/interlock.db');
  const dialog = {
    showMessageBoxSync: vi.fn(() => 1),
    showOpenDialog: vi.fn(),
    showErrorBox: vi.fn(),
  };
  const probeHealth = vi.fn(() => Promise.resolve(false));
  const options = { ui: home, port: 4310, expectedDatabase, probeHealth };
  try {
    vi.stubEnv('HOME', home);
    vi.stubEnv('XDG_CONFIG_HOME', join(home, '.config'));
    for (const key of Object.keys(process.env))
      if (key.startsWith('INTERLOCK_')) vi.stubEnv(key, undefined);
    await expect(launch(dialog, options)).rejects.toThrow(
      'Local update stopped',
    );
    mkdirSync(join(home, '.interlock'));
    writeFileSync(expectedDatabase, '');
    await expect(
      launch(dialog, { ...options, expectedDatabase: join(home, 'other') }),
    ).rejects.toThrow('Local update stopped');
    await expect(launch(dialog, { ...options, port: 4311 })).rejects.toThrow(
      'Local update stopped',
    );
    for (const key of [
      'INTERLOCK_DB',
      'INTERLOCK_CONFIG',
      'INTERLOCK_SECRET_KEY_FILE',
    ]) {
      vi.stubEnv(key, expectedDatabase);
      await expect(launch(dialog, options)).rejects.toThrow(
        'Local update stopped',
      );
      vi.stubEnv(key, undefined);
    }
    expect(probeHealth).not.toHaveBeenCalled();
    probeHealth.mockRejectedValueOnce(
      new Error('checked the selected library'),
    );
    await expect(launch(dialog, options)).rejects.toThrow(
      'checked the selected library',
    );
    expect(dialog.showMessageBoxSync).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
    rmSync(home, { recursive: true, force: true });
  }
});
