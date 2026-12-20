import type { Workflow } from '@interlock/core';
import {
  Check,
  Folder,
  FolderInput,
  FolderPlus,
  House,
  Share2,
  TriangleAlert,
} from 'lucide-react';
import { useState, useRef } from 'react';
import {
  ActionError,
  Button,
  LoadingSkeleton,
  Menu,
  Modal,
  ModalBody,
  ModalFooter,
} from '../../design-system';
import {
  WorkspaceReadWarning,
  workspaceRead,
} from '../../components/WorkspaceReads';
import { api } from '../../lib/api';
import { trpc, useQuery } from '../../lib/query';
import type { Action } from '../../lib/useActionFeedback';
import { WorkflowFolderDialog } from './WorkflowFolderDialog';
import styles from './MoveWorkflowDialog.module.css';

type MovableWorkflow = Pick<
  Workflow,
  'id' | 'name' | 'ownerWorkflowId' | 'folderId'
>;

export function WorkflowMoveItem({
  workflow,
  onClick,
  disabled,
}: {
  workflow: MovableWorkflow;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <Menu.Item
      disabled={disabled}
      leftSection={
        workflow.ownerWorkflowId ? (
          <Share2 size={14} />
        ) : (
          <FolderInput size={14} />
        )
      }
      onClick={onClick}
    >
      {workflow.ownerWorkflowId ? 'Make reusable…' : 'Move to…'}
    </Menu.Item>
  );
}

export function MoveWorkflowDialog({
  workflow,
  act,
  onClose,
  onMoved,
}: {
  workflow: MovableWorkflow;
  act: Action;
  onClose: () => void;
  onMoved?: () => void;
}) {
  const folders = useQuery(trpc.workflows.folders.queryOptions());
  const [owner] = useState(workflow.ownerWorkflowId);
  const preview = useQuery(
    trpc.workflows.reusePreview.queryOptions(
      { id: workflow.id },
      { enabled: !!owner, gcTime: 0 },
    ),
  );
  const [destination, setDestination] = useState(workflow.folderId ?? null);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const options = [{ id: null, name: 'Workflows' }, ...(folders.data ?? [])];
  const selected = options.find((f) => f.id === destination);
  const reads = [
    workspaceRead('folders', folders),
    ...(owner ? [workspaceRead('ownership', preview)] : []),
  ];
  const ready = reads.every((r) => r.ready && !r.error);
  const details = preview.data;
  const stale =
    owner !== workflow.ownerWorkflowId ||
    (owner && details && details.ownerWorkflowId !== owner);
  const disabled =
    busy ||
    !ready ||
    !selected ||
    !!stale ||
    (!owner && destination === (workflow.folderId ?? null));
  const pins = details?.pinnedVersions.map((v) => 'v' + v).join(', ');
  async function move() {
    if (disabled || pending.current || !selected) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await act(
        async () => {
          if (owner) {
            await api.workflows.makeReusable.mutate({
              id: workflow.id,
              expectedOwnerWorkflowId: owner,
              folderId: destination,
            });
          } else {
            await api.workflows.moveToFolder.mutate({
              id: workflow.id,
              folderId: destination,
            });
          }
          onMoved?.();
          onClose();
        },
        `${workflow.name} moved to ${selected.name}.`,
        setError,
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <>
      <Modal
        title={
          owner
            ? `Make “${workflow.name}” reusable?`
            : `Move “${workflow.name}”`
        }
        busy={busy}
        covered={creating}
        onClose={onClose}
      >
        <ModalBody>
          <WorkspaceReadWarning reads={reads} inline showDetails />
          {stale ? (
            <ActionError message="The workflow’s owner changed. Close this dialog and try again." />
          ) : !ready ? (
            !reads.some((r) => r.error) && (
              <LoadingSkeleton label="Loading destinations…" />
            )
          ) : (
            <>
              {owner ? (
                <p>
                  <strong>{workflow.name}</strong> will leave Child workflows.
                  Any workflow can then call it.{' '}
                  {pins && (
                    <>
                      The parent keeps its pinned{' '}
                      {details?.pinnedVersions.length === 1
                        ? 'version'
                        : 'versions'}{' '}
                      ({pins}).{' '}
                    </>
                  )}
                  Run history stays intact.
                </p>
              ) : (
                <p>Callers keep their pinned versions.</p>
              )}
              <h3 className={styles.title}>Destination</h3>
              <div
                className={styles.options}
                role="group"
                aria-label="Destination"
              >
                {options.map((f) => (
                  <button
                    key={f.id ?? ''}
                    type="button"
                    disabled={busy}
                    aria-pressed={destination === f.id}
                    onClick={() => setDestination(f.id)}
                  >
                    {f.id ? <Folder size={16} /> : <House size={16} />}
                    {f.name}
                    {destination === f.id && <Check size={16} />}
                  </button>
                ))}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setCreating(true)}
                >
                  <FolderPlus size={16} />
                  New folder…
                </button>
              </div>
              {owner && details?.inheritedExecutor && (
                <div className={styles.warning}>
                  <TriangleAlert size={16} />
                  <span>
                    <strong>Agent executor will change</strong>
                    {workflow.name} will stop inheriting{' '}
                    {details.inheritedExecutor} from its parent. Agent steps
                    without their own executor will wait for a connected agent.
                  </span>
                </div>
              )}
              {owner && !!details?.affectedAutomationCount && (
                <div className={styles.warning}>
                  <TriangleAlert size={16} />
                  <span>
                    <strong>Automation scope will change</strong>
                    {details.affectedAutomationCount}{' '}
                    {details.affectedAutomationCount === 1
                      ? 'automation watching this parent’s children will stop'
                      : 'automations watching this parent’s children will stop'}{' '}
                    receiving events from {workflow.name}.
                  </span>
                </div>
              )}
            </>
          )}
          <ActionError message={error} />
        </ModalBody>
        <ModalFooter>
          <Button disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={disabled}
            onClick={() => void move()}
          >
            {owner ? 'Make reusable' : 'Move'}
          </Button>
        </ModalFooter>
      </Modal>
      {creating && (
        <WorkflowFolderDialog
          act={act}
          operation={{ type: 'create' }}
          onCreated={(folder) => setDestination(folder.id)}
          onClose={() => setCreating(false)}
        />
      )}
    </>
  );
}
