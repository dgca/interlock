import { useId, useRef, useState } from 'react';
import {
  ActionError,
  Button,
  Modal,
  ModalBody,
  ModalFooter,
  TextInput,
} from '../../design-system';
import { api } from '../../lib/api';
import type { Action } from '../../lib/useActionFeedback';
import type { LibraryFolder } from './WorkflowFolderSelect';

export type FolderOperation =
  { type: 'create' } | { type: 'rename' | 'remove'; folder: LibraryFolder };

export function WorkflowFolderDialog({
  operation,
  act,
  onClose,
  onCreated,
  onRemoved,
}: {
  operation: FolderOperation;
  act: Action;
  onClose: () => void;
  onRemoved?: () => void;
  onCreated?: (folder: LibraryFolder) => void;
}) {
  const id = useId();
  const [name, setName] = useState(
    operation.type === 'rename' ? operation.folder.name : '',
  );
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [error, setError] = useState('');
  const removing = operation.type === 'remove';
  const title =
    operation.type === 'create'
      ? 'New folder'
      : removing
        ? `Remove “${operation.folder.name}”?`
        : 'Rename folder';
  const disabled =
    busy ||
    (!removing && !name.trim()) ||
    (operation.type === 'rename' && name.trim() === operation.folder.name);
  async function save() {
    if (pending.current || disabled) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await act(
        async () => {
          if (operation.type === 'create') {
            const folder = await api.workflows.createFolder.mutate({
              name: name.trim(),
            });
            onCreated?.(folder);
          } else if (operation.type === 'rename') {
            await api.workflows.renameFolder.mutate({
              id: operation.folder.id,
              name: name.trim(),
            });
          } else {
            await api.workflows.removeFolder.mutate({
              id: operation.folder.id,
            });
            onRemoved?.();
          }
          onClose();
        },
        removing
          ? 'Folder removed.'
          : operation.type === 'rename'
            ? 'Folder renamed.'
            : 'Folder created.',
        setError,
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <Modal title={title} busy={busy} onClose={onClose}>
      <ModalBody>
        <form
          id={id}
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          {removing ? (
            <p>
              Its contents will move to Workflows. No workflows will be deleted.
            </p>
          ) : (
            <TextInput
              label="Folder name"
              value={name}
              onChange={(e) => setName(e.currentTarget.value)}
              data-autofocus
              disabled={busy}
              maxLength={60}
            />
          )}
          <ActionError message={error} />
        </form>
      </ModalBody>
      <ModalFooter>
        <Button onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button
          variant={removing ? 'danger' : 'primary'}
          type="submit"
          form={id}
          disabled={disabled}
        >
          {removing
            ? 'Remove folder'
            : operation.type === 'rename'
              ? 'Rename'
              : 'Create folder'}
        </Button>
      </ModalFooter>
    </Modal>
  );
}
