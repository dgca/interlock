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
