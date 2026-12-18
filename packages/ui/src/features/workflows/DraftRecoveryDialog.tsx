import { useState } from 'react';
import {
  ActionError,
  Button,
  Modal,
  ModalBody,
  ModalFooter,
} from '../../design-system';

type RestoreTarget = { id: string; draftRevision: number; version: number };
export type DraftRecovery = 'discard' | 'reload' | RestoreTarget;

export function DraftRecoveryDialog({
  request,
  current,
  dirty,
  busy,
  returnFocusTo,
  onClose,
  onDiscard,
  onRestore,
}: {
  request: DraftRecovery;
  current?: RestoreTarget;
  dirty: boolean;
  busy: boolean;
  returnFocusTo: () => HTMLElement | null;
  onClose: () => void;
  onDiscard: () => void;
  onRestore: (
    target: RestoreTarget,
    onError: (message: string) => void,
  ) => void;
}) {
  const [error, setError] = useState('');
  const restore = typeof request === 'object' ? request : undefined;
  const stale =
    restore &&
    (restore.id !== current?.id ||
      restore.draftRevision !== current.draftRevision ||
      restore.version !== current.version);
  const reload = request === 'reload';
  const confirmLabel = restore
    ? `Restore v${restore.version}`
    : reload
      ? 'Discard and load draft'
      : 'Discard changes';
  return (
    <Modal
      title={reload ? 'Load the latest draft?' : `${confirmLabel}?`}
      busy={busy}
      returnFocusTo={returnFocusTo}
      onClose={onClose}
    >
      <ModalBody>
        {restore ? (
          <>
            <p>
              This replaces the saved draft with published v{restore.version}.
              {dirty && ' It also discards your unsaved changes.'} This cannot
              be undone.
            </p>
            <p>
              The saved name, description, and layout stay the same. Published
              versions and runs won’t change.
            </p>
          </>
        ) : (
          <p>
            This discards your local edits and opens the latest saved draft.
          </p>
        )}
        <ActionError
          message={
            error ||
            (stale && !busy
              ? 'This workflow changed elsewhere. Review the latest draft before restoring.'
              : '')
          }
        />
      </ModalBody>
      <ModalFooter>
        <Button disabled={busy} onClick={onClose}>
          {restore ? 'Cancel' : 'Keep editing'}
        </Button>
        <Button
          variant="danger"
          loading={busy}
          disabled={busy || stale}
          onClick={() => {
            if (!restore) return onDiscard();
            setError('');
            onRestore(restore, setError);
          }}
        >
          {confirmLabel}
        </Button>
      </ModalFooter>
    </Modal>
  );
}
