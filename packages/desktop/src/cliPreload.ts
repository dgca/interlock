import { contextBridge, ipcRenderer } from 'electron';
import type { CliBridge } from '@interlock/core/desktop';

if (process.isMainFrame && location.protocol === 'file:') {
  const bridge: CliBridge = {
    inspect: (refresh) => ipcRenderer.invoke('cli:inspect', refresh),
    apply: (id, action) => ipcRenderer.invoke('cli:apply', id, action),
    close: () => ipcRenderer.send('cli:close'),
  };
  contextBridge.exposeInMainWorld('interlockCli', bridge);
}
