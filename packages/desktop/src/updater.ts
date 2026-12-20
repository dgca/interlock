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

export interface UpdaterLike {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  checkForUpdates: () => Promise<unknown>;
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
  onStatusChange?: (status: UpdaterStatus) => void;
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

  private receiveUpdate(state: 'available' | 'downloaded', info?: UpdaterInfo) {
    this.state = state;
    if (info?.version) this.version = info.version;
    if (typeof info?.releaseNotes === 'string')
      this.releaseNotes = info.releaseNotes;
    this.emitStatus();
  }

  private fail(error: unknown) {
    this.state = 'error';
    this.restartDeferred = false;
    this.restarting = false;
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
    if (!this.options.updater || !['idle', 'error'].includes(this.state))
      return;
    this.version = undefined;
    this.releaseNotes = undefined;
    this.state = 'checking';
    this.error = undefined;
    this.emitStatus();
    try {
      const result = await this.options.updater.checkForUpdates();
      // Unpackaged builds may skip the check without emitting an event.
      if (result == null && this.state === 'checking') {
        this.state = 'idle';
        this.emitStatus();
      }
    } catch (err: unknown) {
      this.fail(err);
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
