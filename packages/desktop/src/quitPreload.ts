import { contextBridge, ipcRenderer } from 'electron';

const trusted =
  process.isMainFrame &&
  process.argv.includes(`--interlock-ui-origin=${location.origin}`);

if (trusted) {
  contextBridge.exposeInMainWorld('interlockQuit', {
    subscribe: (
      request: (id: string, phase: 'inspect' | 'confirm') => void,
      reset: (id: string) => void,
    ) => {
      const onRequest = (
        _event: Electron.IpcRendererEvent,
        id: string,
        phase: 'inspect' | 'confirm',
      ) => request(id, phase);
      const onReset = (_event: Electron.IpcRendererEvent, id: string) =>
        reset(id);
      ipcRenderer.on('quit:request', onRequest);
      ipcRenderer.on('quit:reset', onReset);
      ipcRenderer.send('quit:ready');
      return () => {
        ipcRenderer.removeListener('quit:request', onRequest);
        ipcRenderer.removeListener('quit:reset', onReset);
      };
    },
    answer: (id: string, phase: 'inspect' | 'confirm', decision: string) =>
      ipcRenderer.send('quit:answer', id, phase, decision),
    closePermitted: (id: string) =>
      ipcRenderer.sendSync('quit:close-permitted', id) === true,
  });
}
