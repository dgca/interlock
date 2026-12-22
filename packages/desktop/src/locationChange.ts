import type {
  DesktopStatus,
  LibraryMode,
  LocationOutcome,
  FolderChoice,
} from '@interlock/core/desktop';
import type { DesktopEngineLifecycle } from './lifecycle.js';
import {
  location,
  override,
  policy,
  validateExisting,
  reviewDigest,
  selectFolder,
  type Selection,
  identity,
} from './libraryFolders.js';
import {
  beginTransfer,
  cleanOriginals,
  commitTransfer,
  leaveResidue,
  forgetTransfer,
  prepare,
  readTransfer,
  rollback,
} from './libraryTransfer.js';
import { readDesktopSettings } from './settings.js';

function reason(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
const success = (mode: LibraryMode) =>
  mode === 'move'
    ? 'Library moved. Worktrees, trials, backups, keys, token and config stayed in their original locations.'
    : mode === 'copy'
      ? 'Library copied. The original is unchanged.'
      : mode === 'open'
        ? 'Library opened.'
        : 'Empty library created.';

export class LocationChange {
  private choice?: Selection;
  private interrupted?: ReturnType<typeof readTransfer>;
  private outcome?: LocationOutcome;
  busy = false;
  constructor(private lifecycle: DesktopEngineLifecycle) {}
  status(): DesktopStatus {
    const paths = this.lifecycle.getPaths();
    return {
      path: location(paths),
      defaultLocation: !paths.dataDir && !override(),
      override: override(),
      workdir: this.lifecycle.getWorkdir(),
      pending: this.lifecycle.getPendingWorkdir(),
      outcome: this.outcome,
    };
  }
  select(path: string): FolderChoice {
    const current = this.lifecycle.getPaths();
    const selected = selectFolder(
      path,
      current,
      this.lifecycle.getOwnedEngine()?.getAllowedRoots(),
    );
    if (this.outcome?.kind === 'failure') {
      const old = readTransfer();
      if (old && old.mode !== 'open' && old.folderId === selected.folderId)
        throw new Error(
          'This folder contains an unfinished transfer. Inspect remaining files or choose another folder.',
        );
      leaveResidue();
    }
    this.interrupted = undefined;
    this.choice = selected;
    this.outcome = undefined;
    return {
      path: selected.path,
      existing: selected.existing,
      notice: selected.notice,
      emptyBlocked: selected.emptyBlocked,
    };
  }
  recover() {
    const record = readTransfer();
    if (!record || override()) return;
    if (record.id === readDesktopSettings().committedSwitch) {
      if (record.mode === 'move') {
        this.outcome = {
          kind: 'cleanup',
          mode: record.mode,
          path: record.from,
          message: 'The move finished but cleanup was interrupted.',
        };
      } else {
        this.outcome = {
          kind: 'success',
          mode: record.mode,
          path: record.from,
          message: success(record.mode),
        };
        forgetTransfer();
      }
    } else {
      this.interrupted = record;
      let message = 'The previous switch was interrupted.';
      try {
        rollback(record);
      } catch (error) {
        message += ' ' + reason(error);
      }
      this.outcome = {
        kind: 'failure',
        path: record.to,
        mode: record.mode,
        message,
      };
    }
  }
  dismiss() {
    if (this.outcome?.kind === 'cleanup') forgetTransfer();
    if (this.outcome?.kind === 'failure') leaveResidue();
    this.interrupted = undefined;
    this.outcome = undefined;
    this.choice = undefined;
  }
  reveal() {
    if (this.outcome?.kind !== 'cleanup')
      throw new Error('No outstanding cleanup.');
    return this.outcome.path;
  }
  cleanup() {
    const record = readTransfer();
    if (!record || this.outcome?.kind !== 'cleanup')
      throw new Error('No outstanding cleanup.');
    try {
      cleanOriginals(record, this.lifecycle.getPaths());
      this.outcome = {
        kind: 'success',
        mode: 'move',
        path: record.from,
        message: success('move'),
      };
    } catch (error) {
      this.outcome.message = reason(error);
    }
  }
  async apply(mode: LibraryMode, guard: () => Promise<boolean>) {
    if (this.busy || override() || this.lifecycle.getMode() !== 'owned')
      throw new Error('Data location cannot be changed now.');
    const retry = this.outcome?.kind === 'failure' ? this.outcome : undefined;
    const path = this.choice?.path ?? retry?.path;
    if (
      !path ||
      !['copy', 'move', 'empty', 'open'].includes(mode) ||
      (retry && retry.mode !== mode)
    )
      throw new Error('Choose a folder first.');
    this.busy = true;
    const source = this.lifecycle.getPaths();
    let committed = false;
    let originalLease: (() => void) | undefined;
    let candidateLease: (() => void) | undefined;
    let record: ReturnType<typeof beginTransfer> | undefined;
    try {
      const engine = this.lifecycle.getOwnedEngine();
      if (!engine) throw new Error('The app no longer owns the engine.');
      const allowed = await guard();
      const { runs, busy } = engine.restartBlockers();
      if (!allowed || busy || runs || this.lifecycle.getPendingWorkdir()) {
        this.outcome = {
          kind: 'blocked',
          mode,
          path,
          runs,
          message: runs
            ? 'Restarting would interrupt these runs. Wait for them to finish or manage them in Runs.'
            : !allowed
              ? 'Finish loading and save or discard edits in all windows.'
              : 'Wait for pending Scripts, worktrees, trials or working directory changes to finish. Resolve blocked trial cleanup before trying again.',
        };
        return;
      }
      const outstanding = readTransfer();
      if (outstanding) {
        if (outstanding.id === readDesktopSettings().committedSwitch)
          throw new Error('Resolve outstanding cleanup first.');
        if (outstanding.to === path && retry) rollback(outstanding);
        else
          throw new Error(
            'Unresolved files remain at ' +
              outstanding.to +
              '. Check that folder before retrying.',
          );
      }
      const roots = engine.getAllowedRoots();
      const activePolicy = policy(source, roots, engine.startupSettings);
      if (
        JSON.stringify(policy(source, roots)) !== JSON.stringify(activePolicy)
      )
        throw new Error(
          'Operator settings changed since launch. Reopen Interlock to review them before switching.',
        );
      const target = selectFolder(path, source, roots);
      if (
        retry &&
        this.interrupted &&
        this.interrupted.sourceDatabaseId === identity(source.database.path) &&
        this.interrupted.review === reviewDigest(target)
      )
        this.choice = target;
      if (
        target.existing !== (mode === 'open') ||
        (this.choice &&
          JSON.stringify(target) !== JSON.stringify(this.choice)) ||
        !this.choice
      ) {
        throw new Error(
          'Review the folder and its current protections again using Choose another folder.',
        );
      }
      if (mode === 'empty' && target.emptyBlocked)
        throw new Error(target.emptyBlocked);
      if (this.lifecycle.getOwnedEngine() !== engine)
        throw new Error('Engine ownership changed.');
      record = beginTransfer(source, target, mode);
      originalLease = await this.lifecycle.suspend();
      if (!originalLease) {
        forgetTransfer();
        this.outcome = {
          kind: 'blocked',
          mode,
          path,
          runs: engine.restartBlockers().runs,
          message:
            'Wait for pending requests and active work to finish, then try again.',
        };
        return;
      }
      if (identity(record.from) !== record.sourceId)
        throw new Error('The source folder changed.');
      if (reviewDigest(selectFolder(path, source, roots)) !== record.review)
        throw new Error(
          'The folder changed during restart. Choose it again to review.',
        );
      candidateLease = prepare(record, source, target, roots);
      if (mode !== 'open') {
        const planned =
          mode === 'empty' ? { ...activePolicy, syncDir: null } : activePolicy;
        const selected = validateExisting(target.paths);
        const next = policy(target.paths, selected.roots);
        if (JSON.stringify(planned) !== JSON.stringify(next))
          throw new Error(
            'The selected library would change operator protections. Check its configuration.',
          );
      }
      const current = record;
      await this.lifecycle.resume(target.paths, candidateLease, (store) => {
        store.protectedValues.verifyAccess();
        commitTransfer(current, target);
        committed = true;
      });
      candidateLease = undefined;
      this.outcome = {
        kind: 'success',
        mode,
        path: record.from,
        message: success(mode),
      };
      if (mode === 'move') {
        try {
          cleanOriginals(record, target.paths, true);
        } catch (error) {
          this.outcome = {
            kind: 'cleanup',
            mode,
            path: record.from,
            message: reason(error),
          };
        }
      } else forgetTransfer();
    } catch (error) {
      let message = reason(error);
      candidateLease?.();
      if (committed) {
        if (this.lifecycle.getMode() !== 'owned')
          throw new Error(
            'Reopen Interlock to recover the committed library. ' + message,
            { cause: error },
          );
        this.recover();
        return;
      }
      if (originalLease) {
        const lease = originalLease;
        if (
          record &&
          identity(source.database.path) !== record.sourceDatabaseId
        )
          throw new Error('The original database is missing or changed.', {
            cause: error,
          });
        validateExisting(source, false);
        await this.lifecycle.resume(source, lease);
        originalLease = undefined;
      }
      if (record) {
        try {
          rollback(record);
        } catch (residue) {
          message += ' ' + reason(residue);
        }
      }
      this.outcome = { kind: 'failure', mode, path, message };
    } finally {
      originalLease?.();
      this.busy = false;
    }
  }
}
