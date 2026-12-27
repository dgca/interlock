import type { BrowserWindow } from 'electron';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { CliManager } from './cliInstall.js';

export class CliWindow {
  private child?: BrowserWindow;
  constructor(
    private manager: CliManager,
    private html: string,
    private blocked: () => boolean,
    private Window: typeof BrowserWindow,
    private error: (title: string, body: string) => void,
  ) {}
  get open() {
    return Boolean(this.child);
  }
  get busy() {
    return this.manager.busy;
  }
  dismiss() {
    if (this.busy) return false;
    this.child?.destroy();
    return true;
  }
  show(parent: BrowserWindow) {
    if (this.blocked()) return;
    if (parent.isMinimized()) parent.restore();
    parent.show();
    if (this.child) {
      this.child.focus();
      return;
    }
    const win = new this.Window({
      parent,
      modal: true,
      frame: false,
      show: false,
      width: 660,
      height: 680,
      minWidth: 340,
      minHeight: 340,
      backgroundColor: '#151515',
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        preload: join(import.meta.dirname, 'cliPreload.cjs'),
      },
    });
    this.child = win;
    const notify = () => {
      if (!parent.isDestroyed()) parent.webContents.send('cli:changed');
    };
    const contents = win.webContents;
    const url = pathToFileURL(this.html).href;
    const trusted = (
      event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent,
    ) => {
      if (
        this.child !== win ||
        event.senderFrame !== contents.mainFrame ||
        event.senderFrame.url !== url ||
        this.blocked()
      )
        throw new Error('Command line is unavailable.');
    };
    contents.on('will-navigate', (e) => e.preventDefault());
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.ipc.handle('cli:inspect', (e, refresh: unknown) => {
      trusted(e);
      return this.manager.inspect(refresh === true);
    });
    contents.ipc.handle('cli:apply', (e, id: unknown, action: unknown) => {
      trusted(e);
      if (
        typeof id !== 'string' ||
        (action !== 'install' && action !== 'remove' && action !== 'repair')
      )
        throw new Error('Invalid request.');
      return this.manager.apply(id, action).finally(notify);
    });
    contents.ipc.on('cli:close', (e) => {
      if (
        e.senderFrame === contents.mainFrame &&
        contents.mainFrame.url === url &&
        !this.busy
      )
        win.close();
    });
    win.on('close', (e) => {
      if (this.busy) e.preventDefault();
    });
    win.once('closed', () => {
      this.manager.invalidate();
      this.child = undefined;
      notify();
      if (!parent.isDestroyed()) parent.focus();
    });
    win.once('ready-to-show', () => win.show());
    void win.loadFile(this.html).catch(() => {
      if (!win.isDestroyed()) {
        win.destroy();
        this.error(
          'Command line unavailable',
          'Could not load the bundled dialog.',
        );
      }
    });
  }
}
