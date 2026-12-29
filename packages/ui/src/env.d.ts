/// <reference types="vite/client" />

interface Window {
  __INTERLOCK_CONFIG__?: unknown;
  interlockQuit?: {
    subscribe(
      request: (id: string, phase: 'inspect' | 'confirm') => void,
      reset: (id: string) => void,
    ): () => void;
    answer(
      id: string,
      phase: 'inspect' | 'confirm',
      decision: 'clean' | 'dirty' | 'discard' | 'cancel' | 'blocked',
    ): void;
    closePermitted(id: string): boolean;
  };
  interlockUpdates?: {
    getStatus(): Promise<DesktopUpdateStatus>;
    subscribe(listener: (status: DesktopUpdateStatus) => void): () => void;
    restart(): Promise<void>;
    cancelRestart(): Promise<void>;
    setUnsaved(value: boolean): void;
  };
}

interface DesktopUpdateStatus {
  state: 'idle' | 'checking' | 'available' | 'downloaded' | 'error';
  version?: string;
  restartDeferred?: boolean;
  activeRuns: number;
  releaseNotes?: string;
  error?: string;
}

interface ImportMetaEnv {
  /** True only in the Vite dev server and the `gallery` mode build. */
  readonly INTERLOCK_GALLERY?: boolean;
}
