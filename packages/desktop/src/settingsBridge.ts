import { spawnSync } from 'node:child_process';
import { accessSync, constants, lstatSync } from 'node:fs';
import { join } from 'node:path';
declare const INTERLOCK_SIGNING_TEAM: string;
import { BrowserWindow, dialog, shell } from 'electron';
import type { LibraryMode, CliStatus } from '@interlock/core/desktop';
import type { LocationChange } from './locationChange.js';
import type { DesktopEngineLifecycle } from './lifecycle.js';
import { blockingUpdateWindow } from './updateBridge.js';

export function bindSettings(
  win: BrowserWindow,
  lifecycle: DesktopEngineLifecycle,
  change: LocationChange,
  actions: {
    recover: (error: unknown) => void;
    workdir: () => Promise<void>;
    updates: () => Promise<void>;
    cli: () => void;
    cliStatus: () => CliStatus;
    cliOpen: () => boolean;
    blocked: () => boolean;
    refresh: () => void;
  },
) {
  const contents = win.webContents;
  const origin = lifecycle.getEngineUrl();
  function trusted(event: Electron.IpcMainInvokeEvent) {
    return (
      process.platform === 'darwin' &&
      event.senderFrame === contents.mainFrame &&
      event.senderFrame.origin === origin &&
      lifecycle.getMode() === 'owned' &&
      lifecycle.getOwnedEngine()?.startupSettings?.mode.value === 'local'
    );
  }
  function requireOwned(event: Electron.IpcMainInvokeEvent) {
    if (!trusted(event) || change.busy)
      throw new Error('Desktop settings are unavailable.');
  }
  // An old renderer cannot transfer its capability to a replacement engine.
  let owner: ReturnType<DesktopEngineLifecycle['getOwnedEngine']>;
  function opener(event: Electron.IpcMainInvokeEvent) {
    if (
      !trusted(event) ||
      change.busy ||
      actions.blocked() ||
      !process.resourcesPath
    )
      return;
    const file = join(process.resourcesPath, 'bin/interlock-open-run');
    try {
      if (!lstatSync(file).isFile()) return;
      accessSync(file, constants.X_OK);
    } catch {
      return;
    }
    const team = INTERLOCK_SIGNING_TEAM;
    const signer = team
      ? 'anchor apple generic and certificate leaf[subject.OU] = "' +
        team +
        '" and '
      : '';
    if (
      spawnSync(
        '/usr/bin/codesign',
        [
          '--verify',
          '--strict',
          '-R',
          '=' +
            signer +
            '(identifier "com.typeof.interlock-open-run" or identifier "interlock-open-run")',
          file,
        ],
        { timeout: 2000 },
      ).status === 0
    )
      return file;
  }
  contents.ipc.handle('settings:canOpenRunFolder', (event) => {
    if (!opener(event)) return false;
    owner = lifecycle.getOwnedEngine();
    return !!owner;
  });
  contents.ipc.handle('settings:openRunFolder', (event, id: unknown) => {
    requireOwned(event);
    const file = opener(event);
    if (
      !file ||
      !owner ||
      owner !== lifecycle.getOwnedEngine() ||
      typeof id !== 'string' ||
      !/^[a-f0-9-]{36}$/.test(id)
    )
      throw Error('Run folder unavailable');
    owner.folders.open(id, file);
  });
  contents.ipc.handle('settings:status', (event) =>
    trusted(event) ? change.status() : null,
  );
  contents.ipc.handle('settings:cliStatus', (event) => {
    requireOwned(event);
    return actions.cliStatus();
  });
  contents.ipc.handle('settings:choose', async (event) => {
    requireOwned(event);
    if (actions.cliOpen() || lifecycle.getPendingWorkdir() || actions.blocked())
      throw new Error('Finish pending changes before choosing a folder.');
    change.busy = true;
    let result: Electron.OpenDialogReturnValue;
    try {
      result = await dialog.showOpenDialog(win, {
        title: 'Choose data location',
        properties: ['openDirectory', 'createDirectory', 'showHiddenFiles'],
      });
    } finally {
      change.busy = false;
    }
    requireOwned(event);
    return result.canceled || !result.filePaths.length
      ? null
      : change.select(result.filePaths[0]);
  });
  contents.ipc.handle(
    'settings:apply',
    async (event, mode: LibraryMode, id: unknown) => {
      requireOwned(event);
      if (typeof id !== 'string' || !/^[a-zA-Z0-9-]{1,64}$/.test(id))
        throw new Error('Invalid request');
      if (actions.cliOpen())
        throw new Error('Close Command Line before switching libraries.');
      const previous = lifecycle.getOwnedEngine();
      const windows = BrowserWindow.getAllWindows();
      try {
        await change.apply(mode, async () => {
          for (const window of windows) window.setEnabled(false);
          if (
            actions.blocked() ||
            (await blockingUpdateWindow(windows, origin, { contents, id })) ||
            BrowserWindow.getAllWindows().some(
              (window) => !windows.includes(window),
            ) ||
            !trusted(event) ||
            actions.blocked()
          )
            return false;
          return true;
        });
      } catch (error) {
        if (lifecycle.getMode() === 'stopped') actions.recover(error);
        throw error;
      } finally {
        try {
          if (
            previous !== lifecycle.getOwnedEngine() &&
            lifecycle.getMode() === 'owned'
          ) {
            actions.refresh();
            for (const window of windows) {
              if (window.isDestroyed()) continue;
              const url = new URL(lifecycle.getUiUrl());
              url.pathname = '/settings';
              await window.loadURL(url.href);
            }
          }
        } finally {
          for (const window of windows)
            if (!window.isDestroyed()) window.setEnabled(true);
        }
      }
      return change.status();
    },
  );
  contents.ipc.handle('settings:action', async (event, name: unknown) => {
    requireOwned(event);
    switch (name) {
      case 'workdir':
        await actions.workdir();
        break;
      case 'updates':
        await actions.updates();
        break;
      case 'cli':
        actions.cli();
        break;
      case 'cleanup':
        change.cleanup();
        break;
      case 'reveal': {
        const error = await shell.openPath(change.reveal());
        if (error) throw new Error(error);
        break;
      }
      case 'dismiss':
        change.dismiss();
        break;
      default:
        throw new Error('Unknown desktop action.');
    }
    return change.status();
  });
}
