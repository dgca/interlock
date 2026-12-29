import './quitPreload.js';
import { contextBridge, ipcRenderer } from 'electron';
import type { UpdaterStatus } from './updater.js';

// GitHub's release feed contains HTML. Extract text in an inert template without
// inserting any downloaded markup or loading its resources into the app.
function plainStatus(status: UpdaterStatus): UpdaterStatus {
  if (!status.releaseNotes) return status;
  const template = document.createElement('template');
  template.innerHTML = status.releaseNotes;
  for (const block of template.content.querySelectorAll(
    'p, li, br, h1, h2, h3, h4',
  )) {
    block.after('\n');
  }
  return { ...status, releaseNotes: template.content.textContent?.trim() };
}

if (
  process.isMainFrame &&
  process.argv.includes(`--interlock-ui-origin=${location.origin}`)
) {
  ipcRenderer.on('cli:changed', () =>
    window.dispatchEvent(new Event('interlock-cli-changed')),
  );
  contextBridge.exposeInMainWorld('interlockSettings', {
    canOpenRunFolder: () => ipcRenderer.invoke('settings:canOpenRunFolder'),
    openRunFolder: (id: string) =>
      ipcRenderer.invoke('settings:openRunFolder', id),
    status: () => ipcRenderer.invoke('settings:status'),
    cliStatus: () => ipcRenderer.invoke('settings:cliStatus'),
    choose: () => ipcRenderer.invoke('settings:choose'),
    apply: (mode: string, id: string) =>
      ipcRenderer.invoke('settings:apply', mode, id),
    action: (name: string) => ipcRenderer.invoke('settings:action', name),
  });
  contextBridge.exposeInMainWorld('interlockUpdates', {
    getStatus: async () =>
      plainStatus(
        (await ipcRenderer.invoke('updates:status')) as UpdaterStatus,
      ),
    subscribe: (listener: (status: UpdaterStatus) => void) => {
      const receive = (
        _event: Electron.IpcRendererEvent,
        status: UpdaterStatus,
      ) => listener(plainStatus(status));
      ipcRenderer.on('updates:changed', receive);
      return () => {
        ipcRenderer.removeListener('updates:changed', receive);
      };
    },
    restart: () => ipcRenderer.invoke('updates:restart'),
    cancelRestart: () => ipcRenderer.invoke('updates:cancel'),
    setUnsaved: (value: boolean) => ipcRenderer.send('updates:unsaved', value),
  });
}
