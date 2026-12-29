import { requestTargetSchema, type RequestTarget } from '@interlock/core';
import { resolve } from 'node:path';
import type { BrowserWindow as BrowserWindowType } from 'electron';

export const DESKTOP_TITLEBAR_CSS = `
  body::before {
    content: '';
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    height: 28px;
    z-index: 9999;
    -webkit-app-region: drag;
  }
  .app > aside,
  .app > .main {
    padding-top: 24px;
  }
  .app > .main {
    background: linear-gradient(
      to bottom,
      var(--structural, #1a1a1a) 0,
      var(--structural, #1a1a1a) 28px,
      var(--bg, #151515) 28px,
      var(--bg, #151515) 100%
    );
  }
`;

export interface BrowserWindowLike {
  isVisible(): boolean;
  isFocused?(): boolean;
  show(): void;
  hide(): void;
  focus(): void;
  loadURL(url: string): Promise<void>;
  webContents: {
    getURL(): string;
    executeJavaScript(code: string): Promise<unknown>;
  };
  on(event: string, listener: (...args: unknown[]) => void): unknown;
  once?(event: string, listener: (...args: unknown[]) => void): unknown;
}

export function shouldConfirmQuit(
  mode: 'owned' | 'attached' | 'stopped',
  activeRuns: number,
): boolean {
  return mode === 'owned' && activeRuns > 0;
}

export interface CreateMainWindowOptions {
  uiUrl: string;
  isQuitting: () => boolean;
  BrowserWindowConstructor?: typeof BrowserWindowType;
  openExternal?: (url: string) => Promise<void> | void;
}

export function createMainWindow(
  options: CreateMainWindowOptions,
): BrowserWindowType {
  const ctor = options.BrowserWindowConstructor;

  if (!ctor) {
    throw new Error('BrowserWindow is not available outside Electron runtime');
  }

  const uiOrigin = new URL(options.uiUrl).origin;
  const webPreferences = {
    nodeIntegration: false,
    contextIsolation: true,
    preload: resolve(import.meta.dirname, 'preload.cjs'),
    additionalArguments: [`--interlock-ui-origin=${uiOrigin}`],
  };
  const win = new ctor({
    width: 1280,
    height: 840,
    minWidth: 800,
    minHeight: 600,
    title: '',
    titleBarStyle: 'hidden',
    trafficLightPosition: { x: 14, y: 10 },
    backgroundColor: '#1a1a1a',
    show: false,
    webPreferences,
  });

  win.once('ready-to-show', () => {
    win.show();
  });

  win.on('close', (event) => {
    if (!options.isQuitting()) {
      event.preventDefault();
      win.hide();
    }
  });

  win.on('page-title-updated', (event) => {
    event.preventDefault();
  });

  const webContents = win.webContents;
  if (
    typeof webContents?.on === 'function' &&
    typeof webContents?.insertCSS === 'function'
  ) {
    webContents.on('dom-ready', () => {
      void webContents.insertCSS(DESKTOP_TITLEBAR_CSS);
    });
  }

  if (typeof win.webContents?.setWindowOpenHandler === 'function') {
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (new URL(url).origin !== uiOrigin) {
        if (options.openExternal) void options.openExternal(url);
        return { action: 'deny' };
      }
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          webPreferences: {
            ...webPreferences,
            preload: resolve(import.meta.dirname, 'quitPreload.cjs'),
          },
        },
      };
    });
  }

  void win.loadURL(options.uiUrl);
  return win;
}

// Mirror the UI request route. Keep notification links bound to the exact
// target at dispatch, even when another request becomes current before a click.
function notificationPath(destination: string | RequestTarget) {
  if (typeof destination === 'string')
    return `/runs/${encodeURIComponent(destination)}`;
  const target = requestTargetSchema.safeParse(destination);
  if (!target.success) return '/runs?tab=attention';
  const query = new URLSearchParams({
    request: JSON.stringify(target.data),
    returnTo: '/runs?tab=attention',
  });
  return `/runs/request?${query}`;
}

export async function navigateToRun(
  window: BrowserWindowLike,
  engineUrl: string,
  destination: string | RequestTarget,
): Promise<void> {
  if (!window.isVisible()) {
    window.show();
  }
  window.focus();

  const targetPath = notificationPath(destination);
  const currentUrl = window.webContents.getURL();

  if (
    URL.canParse(currentUrl) &&
    new URL(currentUrl).origin === new URL(engineUrl).origin
  ) {
    const script = `
      try {
        history.pushState(null, '', ${JSON.stringify(targetPath)});
        window.dispatchEvent(new PopStateEvent('popstate'));
      } catch (e) {
        window.location.href = ${JSON.stringify(new URL(targetPath, engineUrl).href)};
      }
    `;
    try {
      await window.webContents.executeJavaScript(script);
      return;
    } catch {
      // Fall through to loadURL if script execution fails
    }
  }

  const targetUrl = new URL(targetPath, engineUrl).href;
  await window.loadURL(targetUrl);
}
