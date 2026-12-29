import type { BrowserWindow, WebContents } from 'electron';
import type { DesktopUpdater, UpdaterStatus } from './updater.js';

export function bindUpdateBridge(
  contents: WebContents,
  origin: string,
  updater: DesktopUpdater,
) {
  function trusted(frame: Electron.WebFrameMain | null) {
    return (
      frame !== null && frame === contents.mainFrame && frame.origin === origin
    );
  }

  contents.ipc.handle('updates:status', (event) => {
    if (!trusted(event.senderFrame)) throw new Error('Invalid update request');
    return updater.getStatus();
  });
  contents.ipc.handle('updates:restart', async (event) => {
    if (!trusted(event.senderFrame)) throw new Error('Invalid update request');
    const result = await updater.requestRestartToApply();
    if (!result.applied && !result.deferred)
      throw new Error('Restart unavailable');
  });
  contents.ipc.handle('updates:cancel', (event) => {
    if (!trusted(event.senderFrame)) throw new Error('Invalid update request');
    updater.cancelRestart();
  });
  contents.ipc.on('updates:unsaved', (event, value: unknown) => {
    if (trusted(event.senderFrame) && typeof value === 'boolean')
      updater.setUnsaved(value);
  });
  contents.on('did-navigate', () => updater.setUnsaved(false));

  return {
    publish(status: UpdaterStatus) {
      if (!contents.isDestroyed() && trusted(contents.mainFrame)) {
        contents.send('updates:changed', status);
      }
    },
  };
}

// Secondary windows can edit Variables and Harnesses, and older attached web
// UIs have unload guards even when they don't know about the update bridge.
export async function blockingUpdateWindow(
  windows: BrowserWindow[],
  origin: string,
  exception?: { contents: WebContents; id: string; quit?: true },
) {
  for (const win of windows) {
    try {
      const contents = win.webContents;
      if (contents.mainFrame.origin !== origin || contents.isLoadingMainFrame())
        return win;
      const allowed: unknown = await contents.executeJavaScript(
        exception?.contents === contents
          ? `window.dispatchEvent(new CustomEvent('beforeunload',{cancelable:true,detail:${JSON.stringify(exception.quit ? 'quit:' + exception.id : exception.id)}}))`
          : "window.dispatchEvent(new Event('beforeunload', { cancelable: true }))",
      );
      if (allowed !== true) return win;
    } catch {
      // If a renderer isn't reachable we can't establish that its edits are safe.
      return win;
    }
  }
  return undefined;
}
