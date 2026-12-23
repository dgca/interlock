export type UpdaterState =
  'idle' | 'checking' | 'available' | 'downloaded' | 'error';

export interface UpdaterStatus {
  state: UpdaterState;
  version?: string;
  releaseNotes?: string;
  activeRuns: number;
  restartDeferred: boolean;
  error?: string;
}

export interface RestartResult {
  applied: boolean;
  deferred: boolean;
}

export interface UpdaterInfo {
  version?: string;
  releaseNotes?: string;
}

interface CheckResult {
  downloadPromise?: Promise<unknown> | null;
}

export interface UpdaterLike {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  checkForUpdates: () => Promise<CheckResult | null | undefined>;
  quitAndInstall: (isSilent?: boolean, isForceRunAfter?: boolean) => void;
  on: (event: string, listener: (...args: unknown[]) => void) => unknown;
  removeListener?: (
    event: string,
    listener: (...args: unknown[]) => void,
  ) => unknown;
}

export interface DesktopUpdaterOptions {
  updater?: UpdaterLike;
  getActiveRunCount: () => number;
  canRestart?: () => Promise<boolean>;
  beforeRestart?: () => Promise<void> | void;
  onRestartError?: () => void;
  onStatusChange?: (status: UpdaterStatus) => void;
}

const hour = 60 * 60 * 1000;

// builder-util-runtime appends pretty-printed response headers to HttpError.
// GitHubProvider can wrap that message in another error with a trailing stack.
function retryDeadline(error: unknown, now: number): number {
  const fallback = now + hour;
  if (!(error instanceof Error)) return fallback;
  const json = /\nHeaders: (\{.*?^\})/ms.exec(error.message)?.[1];
  if (!json) return fallback;
  try {
    const headers = Object.entries(JSON.parse(json) as Record<string, unknown>);
    function header(name: string) {
      const value = headers.find(([key]) => key.toLowerCase() === name)?.[1];
      const first: unknown = Array.isArray(value) ? value[0] : value;
      return typeof first === 'string' ? first.trim() : '';
    }
    const retry = header('retry-after');
    const reset = header('x-ratelimit-reset');
    const deadline = /^\d+$/.test(retry)
      ? now + Number(retry) * 1000
      : Date.parse(retry);
    const resetAt = Number(reset) * 1000;
    return Math.max(
      fallback,
      Number.isSafeInteger(deadline) ? deadline : 0,
      Number.isSafeInteger(resetAt) ? resetAt : 0,
    );
  } catch {
    return fallback;
  }
}

export class DesktopUpdater {
  private state: UpdaterState = 'idle';
  private version?: string;
  private releaseNotes?: string;
  private restartDeferred = false;
  private restarting = false;
  private lastRunCount = 0;
  private error?: string;
  private unsaved = false;
  private pending = false;
  private retryAt = 0;
  private stopSchedule?: () => void;

  constructor(private readonly options: DesktopUpdaterOptions) {
    const { updater } = options;
    if (!updater) return;
    updater.autoDownload = true;
    updater.autoInstallOnAppQuit = true;

    updater.on('checking-for-update', () => {
      this.state = 'checking';
      this.error = undefined;
      this.emitStatus();
    });

    updater.on('update-available', (info) => {
      this.receiveUpdate('available', info as UpdaterInfo);
    });

    updater.on('update-not-available', () => {
      this.state = 'idle';
      this.emitStatus();
    });

    updater.on('update-downloaded', (info) => {
      this.receiveUpdate('downloaded', info as UpdaterInfo);
    });

    updater.on('error', (err) => this.fail(err));
  }

  startAutomaticChecks(options: {
    packaged: boolean;
    platform: NodeJS.Platform;
    powerMonitor: {
      on(event: 'resume', listener: () => void): void;
      removeListener(event: 'resume', listener: () => void): void;
    };
    blocked: () => boolean;
  }) {
    if (
      !options.packaged ||
      options.platform !== 'darwin' ||
      !this.options.updater ||
      this.stopSchedule
    )
      return;

    let due = Date.now();
    const tick = () => {
      if (!this.stopSchedule) return;
      clearTimeout(timer);
      const now = Date.now();
      // A delayed timer and resume can both fire after the same sleep.
      due = Math.max(due, this.retryAt);
      if (now >= due) {
        due = now + hour;
        if (!options.blocked()) void this.checkForUpdates();
      }
      // Long Retry-After values can exceed the maximum timer delay.
      timer = setTimeout(tick, Math.min(hour, due - now));
    };
    let timer = setTimeout(tick, 0);
    options.powerMonitor.on('resume', tick);
    this.stopSchedule = () => {
      clearTimeout(timer);
      options.powerMonitor.removeListener('resume', tick);
    };
  }

  stopAutomaticChecks() {
    this.stopSchedule?.();
    this.stopSchedule = undefined;
  }

  private receiveUpdate(state: 'available' | 'downloaded', info?: UpdaterInfo) {
    this.state = state;
    if (info?.version) this.version = info.version;
    if (typeof info?.releaseNotes === 'string')
      this.releaseNotes = info.releaseNotes;
    this.emitStatus();
  }

  private fail(error: unknown) {
    // The updater can both emit an error and reject the same operation.
    if (this.state === 'error') return;
    const restartFailed = this.restarting;
    this.retryAt = Math.max(this.retryAt, retryDeadline(error, Date.now()));
    this.state = 'error';
    this.restartDeferred = false;
    this.restarting = false;
    if (restartFailed) this.options.onRestartError?.();
    this.error = error instanceof Error ? error.message : String(error);
    this.emitStatus();
  }

  getStatus(): UpdaterStatus {
    return {
      state: this.state,
      version: this.version,
      releaseNotes: this.releaseNotes,
      activeRuns: this.options.getActiveRunCount(),
      restartDeferred: this.restartDeferred,
      error: this.error,
    };
  }

  async checkForUpdates(): Promise<void> {
    if (
      this.pending ||
      !this.options.updater ||
      !['idle', 'error'].includes(this.state)
    )
      return;
    this.pending = true;
    this.version = undefined;
    this.releaseNotes = undefined;
    this.state = 'checking';
    this.error = undefined;
    this.emitStatus();
    try {
      const result = await this.options.updater.checkForUpdates();
      // Settings waits for discovery only. The download can fail later.
      if (result?.downloadPromise) {
        void this.observeDownload(result.downloadPromise);
        return;
      }
      // Unpackaged builds may skip the check without emitting an event.
      if (result == null && this.state === 'checking') {
        this.state = 'idle';
        this.emitStatus();
      }
    } catch (err: unknown) {
      this.fail(err);
    }
    this.pending = false;
  }

  private async observeDownload(download: Promise<unknown>) {
    try {
      await download;
    } catch (err) {
      this.fail(err);
    } finally {
      this.pending = false;
    }
  }

  get hasUnsavedEdits() {
    return this.unsaved;
  }

  setUnsaved(unsaved: boolean) {
    this.unsaved = unsaved;
    if (unsaved) this.cancelRestart();
  }

  cancelRestart() {
    if (!this.restartDeferred) return;
    this.restartDeferred = false;
    this.emitStatus();
  }

  async requestRestartToApply(): Promise<RestartResult> {
    const skipped = { applied: false, deferred: false };
    if (this.state !== 'downloaded' || this.restarting || this.unsaved)
      return skipped;

    if (this.options.getActiveRunCount() > 0) {
      this.restartDeferred = true;
      this.emitStatus();
      return { applied: false, deferred: true };
    }

    this.restarting = true;
    const wasDeferred = this.restartDeferred;
    try {
      const allowed = await this.options.canRestart?.();
      // The renderer round trip can race a cancellation, an edit or a new run.
      if (
        allowed === false ||
        this.unsaved ||
        !this.restarting ||
        (wasDeferred && !this.restartDeferred)
      ) {
        this.restarting = false;
        this.cancelRestart();
        return skipped;
      }
      if (this.options.getActiveRunCount() > 0) {
        this.restarting = false;
        this.restartDeferred = true;
        this.emitStatus();
        return { applied: false, deferred: true };
      }
      this.restartDeferred = false;
      this.emitStatus();
      await this.options.beforeRestart?.();
      if (!this.restarting) return skipped;
      this.options.updater?.quitAndInstall(false, true);
      return { applied: true, deferred: false };
    } catch (err) {
      this.fail(err);
      return skipped;
    }
  }

  async onRunsChanged(): Promise<RestartResult | undefined> {
    if (this.state !== 'downloaded' || this.restarting) return;
    const activeRuns = this.options.getActiveRunCount();
    if (this.restartDeferred && activeRuns === 0)
      return this.requestRestartToApply();
    if (activeRuns !== this.lastRunCount) this.emitStatus();
    return undefined;
  }

  private emitStatus(): void {
    const status = this.getStatus();
    this.lastRunCount = status.activeRuns;
    this.options.onStatusChange?.(status);
  }
}
