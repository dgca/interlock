import { randomUUID } from 'node:crypto';
import type { BrowserWindow, Event } from 'electron';
import {
  closeForQuit,
  withQuitTimeout,
  type QuitBridge,
} from './quitBridge.js';
import { blockingUpdateWindow } from './updateBridge.js';

type Options = {
  windows: () => BrowserWindow[];
  mainWindow: () => BrowserWindow | undefined;
  bridge: (window: BrowserWindow) => QuitBridge | undefined;
  origin: () => string;
  blocked: () => boolean;
  dismissCommandLine: () => boolean;
  confirmActiveRuns: () => boolean;
  explainRefusal: (window?: BrowserWindow) => void;
  quiesce: () => void;
  stop: () => Promise<void>;
  reportStopError: (error: unknown) => void;
  quit: () => void;
  exit: (code: number) => void;
};

export class InteractiveQuit {
  private state:
    'idle' | 'checking' | 'closing' | 'quitting' | 'stopping' | 'stopped' =
    'idle';
  private closing?: BrowserWindow;

  constructor(private readonly options: Options) {}

  get active() {
    return this.state !== 'idle';
  }

  get finishing() {
    return (
      this.state === 'quitting' ||
      this.state === 'stopping' ||
      this.state === 'stopped'
    );
  }

  canClose(window: BrowserWindow | undefined) {
    return this.state === 'closing' && this.closing === window;
  }

  beforeQuit(event: Pick<Event, 'preventDefault'>) {
    if (this.state === 'quitting' || this.state === 'stopped') return;
    event.preventDefault();
    if (this.active) return;
    this.state = 'checking';
    setImmediate(() => void this.check());
  }

  willQuit(event: Pick<Event, 'preventDefault'>) {
    if (this.state === 'stopping') {
      event.preventDefault();
      return;
    }
    if (this.state !== 'quitting') return;
    event.preventDefault();
    this.state = 'stopping';
    void this.stop();
  }

  private async stop() {
    try {
      this.options.quiesce();
      await this.options.stop();
    } catch (error) {
      try {
        this.options.reportStopError(error);
      } finally {
        this.options.exit(1);
      }
      return;
    }
    this.state = 'stopped';
    // Electron must finish the canceled will-quit even when stop resolves immediately.
    setImmediate(() => this.options.quit());
  }

  private async check() {
    const options = this.options;
    const id = randomUUID();
    const bridges = new Map<BrowserWindow, QuitBridge>();
    const approved = new Set<BrowserWindow>();
    try {
      if (options.blocked() || !options.dismissCommandLine()) return;
      const main = options.mainWindow();
      const windows = options.windows();
      // Preserve the main editor if a secondary window refuses to close.
      const ordered = [
        ...windows.filter((window) => window !== main),
        ...windows.filter((window) => window === main),
      ];
      for (const window of ordered) {
        const bridge = options.bridge(window);
        if (!bridge) continue;
        bridges.set(window, bridge);
        const status = await bridge.ask(id, 'inspect');
        if (status === 'clean') continue;
        if (status !== 'dirty' || options.blocked()) {
          options.explainRefusal(window);
          return;
        }
        if (window.isMinimized()) window.restore();
        window.show();
        window.focus();
        const decision = await bridge.ask(id, 'confirm');
        if (decision === 'cancel') return;
        if (decision !== 'discard') {
          options.explainRefusal(window);
          return;
        }
        approved.add(window);
      }

      if (options.blocked()) return;
      for (const window of ordered) {
        const blocked = await withQuitTimeout(
          blockingUpdateWindow(
            [window],
            options.origin(),
            bridges.has(window)
              ? { contents: window.webContents, id, quit: true }
              : undefined,
          ),
          window,
        );
        if (blocked) {
          options.explainRefusal(blocked);
          return;
        }
      }
      if (options.blocked() || !options.confirmActiveRuns()) return;
      this.state = 'closing';
      for (const window of ordered) {
        if (
          options.blocked() ||
          options.windows().some((open) => !windows.includes(open))
        ) {
          options.explainRefusal();
          return;
        }
        if (window.isDestroyed()) {
          options.explainRefusal();
          return;
        }
        this.closing = window;
        if (
          !(await closeForQuit(window, window.webContents, () => {
            if (approved.has(window)) bridges.get(window)?.allowClose(id);
          }))
        ) {
          options.explainRefusal(window);
          return;
        }
      }
      if (options.windows().length) {
        options.explainRefusal();
        return;
      }
      this.state = 'quitting';
      options.quit();
    } catch (error) {
      console.error('Quit check failed:', error);
      options.explainRefusal();
    } finally {
      this.closing = undefined;
      for (const bridge of bridges.values()) bridge.clear(id);
      if (!this.finishing) this.state = 'idle';
    }
  }
}
