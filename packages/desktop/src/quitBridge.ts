import type { BrowserWindow, WebContents, WebFrameMain } from 'electron';

const responseTimeout = 3000;

export async function withQuitTimeout<T>(operation: Promise<T>, fallback: T) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallback), responseTimeout);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

type Decision = 'clean' | 'dirty' | 'discard' | 'cancel' | 'blocked';

export function bindQuitBridge(window: BrowserWindow, origin: string) {
  const contents = window.webContents;
  let ready: WebFrameMain | undefined;
  let pending:
    | {
        id: string;
        phase: 'inspect' | 'confirm';
        finish: (decision: Decision) => void;
      }
    | undefined;
  let closing: string | undefined;

  const trusted = (frame: WebFrameMain | null) =>
    frame !== null && frame === contents.mainFrame && frame.origin === origin;

  contents.ipc.on('quit:ready', (event) => {
    if (trusted(event.senderFrame)) ready = event.senderFrame!;
  });
  contents.ipc.on(
    'quit:answer',
    (event, id: unknown, phase: unknown, answer: unknown) => {
      if (
        !trusted(event.senderFrame) ||
        event.senderFrame !== ready ||
        pending?.id !== id ||
        pending?.phase !== phase
      )
        return;
      if (
        (phase === 'inspect' && (answer === 'clean' || answer === 'dirty')) ||
        (phase === 'confirm' && (answer === 'discard' || answer === 'cancel'))
      ) {
        pending?.finish(answer);
      } else {
        pending?.finish('blocked');
      }
    },
  );
  contents.ipc.on('quit:close-permitted', (event, id: unknown) => {
    event.returnValue =
      trusted(event.senderFrame) &&
      event.senderFrame === ready &&
      closing !== undefined &&
      closing === id;
  });
  const invalidate = () => {
    ready = undefined;
    closing = undefined;
    pending?.finish('blocked');
  };
  contents.on('did-start-navigation', (event) => {
    if (event.isMainFrame && !event.isSameDocument) {
      closing = undefined;
      pending?.finish('blocked');
    }
  });
  contents.on('did-navigate', invalidate);
  contents.on('render-process-gone', invalidate);
  contents.on('destroyed', invalidate);
  window.on('unresponsive', () => pending?.finish('blocked'));

  return {
    async ask(id: string, phase: 'inspect' | 'confirm'): Promise<Decision> {
      if (contents.isDestroyed() || contents.isLoadingMainFrame())
        return 'blocked';
      if (!ready || !trusted(ready))
        return phase === 'inspect' ? 'clean' : 'blocked';
      return new Promise((resolve) => {
        const timer =
          phase === 'inspect'
            ? setTimeout(() => pending?.finish('blocked'), responseTimeout)
            : undefined;
        pending = {
          id,
          phase,
          finish: (decision) => {
            clearTimeout(timer);
            pending = undefined;
            resolve(decision);
          },
        };
        try {
          ready?.send('quit:request', id, phase);
        } catch {
          pending.finish('blocked');
        }
      });
    },
    clear(id: string) {
      closing = undefined;
      if (pending?.id === id) pending.finish('blocked');
      if (!contents.isDestroyed() && ready && trusted(ready)) {
        try {
          ready.send('quit:reset', id);
        } catch {
          invalidate();
        }
      }
    },
    allowClose(id: string) {
      closing = id;
    },
  };
}

export type QuitBridge = ReturnType<typeof bindQuitBridge>;

export function closeForQuit(
  window: BrowserWindow,
  contents: WebContents,
  authorize: () => void,
): Promise<boolean> {
  return new Promise((resolve) => {
    const finish = (closed: boolean) => {
      clearTimeout(timer);
      window.off('closed', closedWindow);
      contents.off('will-prevent-unload', veto);
      resolve(closed);
    };
    const closedWindow = () => finish(true);
    const veto = () => finish(false);
    const timer = setTimeout(veto, responseTimeout);
    window.once('closed', closedWindow);
    contents.once('will-prevent-unload', veto);
    try {
      authorize();
      window.close();
    } catch {
      veto();
    }
  });
}
