import type { Workflow } from '@interlock/core';
import { MoveWorkflowDialog, WorkflowMoveItem } from './MoveWorkflowDialog';
import { DeleteWorkflowDialog } from './DeleteWorkflowDialog';
import type { Action } from '../../lib/useActionFeedback';
import type { RefObject } from 'react';
import {
  MoreHorizontal,
  Redo2,
  RotateCcw,
  History,
  Settings2,
  Trash2,
  Undo2,
} from 'lucide-react';
import { ActionIcon, Menu } from '../../design-system';

export function WorkflowActionsMenu({
  triggerRef,
  disabled,
  rawEdited,
  history,
  onSettings,
  workflow,
  act,
  dialog,
  setDialog,
  onDiscard,
  onRestore,
  onDeleted,
}: {
  triggerRef: RefObject<HTMLButtonElement | null>;
  disabled: boolean;
  rawEdited: boolean;
  history?: {
    canUndo: boolean;
    canRedo: boolean;
    travel: (direction: 'undo' | 'redo') => void;
  };
  onSettings: () => void;
  workflow: Workflow;
  act: Action;
  dialog?: 'move' | 'delete';
  setDialog: (value?: 'move' | 'delete') => void;
  onDiscard?: () => void;
  onRestore?: () => void;
  onDeleted: () => void;
}) {
  return (
    <>
      <Menu position="bottom-end" width={onRestore ? 250 : 190}>
        <Menu.Target>
          <ActionIcon
            variant="subtle"
            color="gray"
            aria-label="Workflow actions"
            ref={triggerRef}
            disabled={disabled}
          >
            <MoreHorizontal size={19} />
          </ActionIcon>
        </Menu.Target>
        <Menu.Dropdown>
          {history && (
            <>
              <Menu.Item
                leftSection={<Undo2 size={14} />}
                disabled={!history.canUndo}
                title={
                  rawEdited
                    ? 'Save or discard raw changes before undoing workflow edits'
                    : 'Undo (Ctrl/Command+Z)'
                }
                onClick={() => history.travel('undo')}
              >
                Undo
              </Menu.Item>
              <Menu.Item
                leftSection={<Redo2 size={14} />}
                disabled={!history.canRedo}
                title={
                  rawEdited
                    ? 'Save or discard raw changes before redoing workflow edits'
                    : 'Redo (Ctrl/Command+Shift+Z)'
                }
                onClick={() => history.travel('redo')}
              >
                Redo
              </Menu.Item>
              <Menu.Divider />
            </>
          )}
          <Menu.Item
            leftSection={<Settings2 size={14} />}
            disabled={rawEdited}
            title={
              rawEdited
                ? 'Save or discard raw changes before editing settings'
                : undefined
            }
            onClick={onSettings}
          >
            Workflow settings
          </Menu.Item>
          <WorkflowMoveItem
            workflow={workflow}
            onClick={() => setDialog('move')}
          />
          {onDiscard && (
            <Menu.Item
              leftSection={<RotateCcw size={14} />}
              onClick={onDiscard}
            >
              Discard changes…
            </Menu.Item>
          )}
          {onRestore && (
            <Menu.Item leftSection={<History size={14} />} onClick={onRestore}>
              Restore published version…
            </Menu.Item>
          )}
          <Menu.Divider />
          <Menu.Item
            color="red"
            leftSection={<Trash2 size={14} />}
            onClick={() => setDialog('delete')}
          >
            Delete workflow
          </Menu.Item>
        </Menu.Dropdown>
      </Menu>
      {dialog === 'move' && (
        <MoveWorkflowDialog
          workflow={workflow}
          act={act}
          onClose={() => setDialog()}
        />
      )}
      {dialog === 'delete' && (
        <DeleteWorkflowDialog
          workflow={workflow}
          act={act}
          returnFocusTo={() => triggerRef.current}
          onClose={() => setDialog()}
          onDeleted={onDeleted}
        />
      )}
    </>
  );
}
