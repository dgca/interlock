import {
  Tabs,
  TextInput,
  Menu,
  ActionIcon,
  Button,
  Modal,
  ModalBody,
  ModalFooter,
  EmptyState,
  PageTabList,
  workspacePage,
} from '../../design-system';

import { useId, useRef, useState } from 'react';

import { MoveWorkflowDialog, WorkflowMoveItem } from './MoveWorkflowDialog';
import {
  Plus,
  Search,
  Trash2,
  MoreHorizontal,
  ArrowUpRight,
} from 'lucide-react';
import type { Workflow, WorkflowCatalogEntry } from '@interlock/core';

import type { Action } from '../../lib/useActionFeedback';
import { DeleteWorkflowDialog } from './DeleteWorkflowDialog';
import styles from './WorkflowChildren.module.css';

import {
  WorkflowCard,
  WorkflowGrid,
} from '../../components/WorkflowCards/WorkflowCards';

import { WorkflowPublicationBadge } from './WorkflowPublication';
import { workflowTabs } from './workflowListConfig';

export type ChildFilters = { archived: boolean; query: string };

export function WorkflowChildren({
  workflow,
  workflows,
  onOpen,
  onCreate,
  act,
  disabled,
  initialFilters,
  onFiltersChange,
}: {
  workflow: Workflow;
  workflows: WorkflowCatalogEntry[];
  onOpen: (id: string) => void;
  onCreate: (name: string) => Promise<void>;
  act: Action;
  disabled: boolean;
  initialFilters?: ChildFilters;
  onFiltersChange?: (filters: ChildFilters) => void;
}) {
  const createFormId = useId();
  const searchInput = useRef<HTMLInputElement>(null);
  const deleteTrigger = useRef<HTMLButtonElement | null>(null);
  const [name, setName] = useState('');
  const [{ archived, query }, setFilters] = useState(
    initialFilters ?? { archived: false, query: '' },
  );
  function filter(next: ChildFilters) {
    setFilters(next);
    onFiltersChange?.(next);
  }
  const [creating, setCreating] = useState(false);
  const [moving, setMoving] = useState<WorkflowCatalogEntry>();
  const [deleting, setDeleting] = useState<WorkflowCatalogEntry>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const owned = workflows.filter((w) => w.ownerWorkflowId === workflow.id);
  const scope = owned.filter((w) =>
    `${w.name} ${w.description}`.toLowerCase().includes(query.toLowerCase()),
  );
  const children = scope
    .filter((w) => w.archived === archived)
    .sort((a, b) => a.name.localeCompare(b.name));
  const canCreate = !disabled && !workflow.archived;
  const openCreate = () => {
    setName('');
    setError('');
    setCreating(true);
  };
  return (
    <Tabs
      unstyled
      className={workspacePage.page}
      aria-label="Child workflows"
      value={archived ? 'archived' : 'active'}
      onChange={(value) => filter({ archived: value === 'archived', query })}
    >
      <PageTabList
        label="Child workflow status"
        items={workflowTabs(scope)}
        toolbar={
          <>
            <TextInput
              ref={searchInput}
              className={workspacePage.search}
              aria-label="Search child workflows"
              placeholder="Search child workflows"
              leftSection={<Search size={14} />}
              value={query}
              onChange={(e) => filter({ archived, query: e.target.value })}
            />
            <Button
              variant="primary"
              disabled={!canCreate}
              onClick={openCreate}
            >
              <Plus size={14} />
              New child
            </Button>
          </>
        }
      />
      <Tabs.Panel
        value={archived ? 'archived' : 'active'}
        className={workspacePage.content}
      >
        {children.length ? (
          <WorkflowGrid>
            {children.map((child) => {
              const uses = workflow.draft.nodes.filter(
                (node) =>
                  node.kind === 'workflow' && node.workflowId === child.id,
              ).length;
              const steps = child.stepCount;
              return (
                <WorkflowCard
                  key={child.id}
                  name={child.name}
                  description={child.description}
                  disabled={disabled}
                  onOpen={() => onOpen(child.id)}
                  status={<WorkflowPublicationBadge workflow={child} />}
                  metadata={`${steps} ${steps === 1 ? 'step' : 'steps'} · ${uses ? `Used in ${uses} ${uses === 1 ? 'step' : 'steps'}` : 'Not used in draft'}${child.latestVersion ? ` · v${child.latestVersion}` : ''}`}
                  actions={
                    <Menu position="bottom-end" width={204}>
                      <Menu.Target>
                        <ActionIcon
                          aria-label={`Actions for ${child.name}`}
                          variant="subtle"
                          color="gray"
                          disabled={disabled}
                          onClick={(e) => {
                            deleteTrigger.current = e.currentTarget;
                          }}
                        >
                          <MoreHorizontal size={19} />
                        </ActionIcon>
                      </Menu.Target>
                      <Menu.Dropdown>
                        <Menu.Item
                          leftSection={<ArrowUpRight size={16} />}
                          onClick={() => onOpen(child.id)}
                        >
                          Open workflow
                        </Menu.Item>
                        <WorkflowMoveItem
                          workflow={child}
                          onClick={() => setMoving(child)}
                        />
                        <Menu.Divider />
                        <Menu.Item
                          color="red"
                          aria-label={`Delete ${child.name}`}
                          leftSection={<Trash2 size={16} />}
                          onClick={() => setDeleting(child)}
                        >
                          Delete
                        </Menu.Item>
                      </Menu.Dropdown>
                    </Menu>
                  }
                />
              );
            })}
          </WorkflowGrid>
        ) : (
          <EmptyState
            title={
              query
                ? 'No matching child workflows'
                : archived
                  ? 'No archived children'
                  : 'No child workflows yet'
            }
            description={
              !query && !archived
                ? 'Only this parent can call these workflows.'
                : undefined
            }
          >
            {query && (
              <Button
                onClick={() => {
                  filter({ archived, query: '' });
                  searchInput.current?.focus();
                }}
              >
                Clear search
              </Button>
            )}
          </EmptyState>
        )}
        {children.length > 0 && (
          <p className={styles.caption}>
            Only this parent can call these workflows.
          </p>
        )}
      </Tabs.Panel>
      {creating && (
        <Modal
          title="New child workflow"
          busy={busy}
          onClose={() => {
            if (!busy) setCreating(false);
          }}
        >
          <ModalBody>
            <form
              id={createFormId}
              onSubmit={async (event) => {
                event.preventDefault();
                if (!name.trim() || busy || !canCreate) return;
                setBusy(true);
                setError('');
                try {
                  await onCreate(name.trim());
                  setCreating(false);
                } catch (e) {
                  setError((e as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              <TextInput
                label="Child workflow name"
                placeholder="e.g. Gather evidence"
                required
                maxLength={120}
                value={name}
                disabled={busy || disabled}
                onChange={(e) => setName(e.target.value)}
                data-autofocus
              />
              <p className={styles.dialogHint}>
                This saves the parent draft, then opens the child editor. Add a
                Workflow node in the parent when you're ready to use it.
              </p>
              {error && (
                <p role="alert" className="error-text">
                  {error}
                </p>
              )}
            </form>
          </ModalBody>
          <ModalFooter>
            <Button
              type="button"
              disabled={busy}
              onClick={() => setCreating(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form={createFormId}
              variant="primary"
              disabled={!name.trim() || !canCreate || busy}
            >
              {busy ? 'Creating…' : 'Save and create child'}
            </Button>
          </ModalFooter>
        </Modal>
      )}
      {moving && (
        <MoveWorkflowDialog
          workflow={moving}
          onClose={() => setMoving(undefined)}
          act={act}
        />
      )}
      {deleting && (
        <DeleteWorkflowDialog
          workflow={deleting}
          act={act}
          returnFocusTo={() => {
            const target = deleteTrigger.current;
            return target?.isConnected && !target.disabled
              ? target
              : searchInput.current;
          }}
          onClose={() => setDeleting(undefined)}
          onDeleted={() => {
            deleteTrigger.current = null;
            setDeleting(undefined);
          }}
        />
      )}
    </Tabs>
  );
}
