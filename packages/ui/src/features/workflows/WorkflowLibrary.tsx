import {
  ActionIcon,
  Menu,
  Tabs,
  SegmentedControl,
  TextInput,
  Button,
  EmptyState,
  PageHeader,
  PageTabList,
  workspacePage,
} from '../../design-system';

import { useUiFeatures } from '../../lib/uiFeatures';
import type { Action } from '../../lib/useActionFeedback';

import { useRef, useState } from 'react';
import {
  BookOpen,
  Folders,
  FolderPlus,
  List,
  X,
  Plus,
  Search,
  Upload,
  Copy,
  Archive,
  Trash2,
  Download,
  MoreHorizontal,
} from 'lucide-react';
import type { Workflow, WorkflowCatalogEntry } from '@interlock/core';

import { WorkflowPublicationBadge } from './WorkflowPublication';
import { api, download } from '../../lib/api';
import { ImportWorkflowDialog } from './ImportWorkflowDialog';
import { DeleteWorkflowDialog } from './DeleteWorkflowDialog';
import { useWorkflowLibraryNavigation } from './workflowLibraryNavigation';
import { WorkflowLibraryResults } from './WorkflowLibraryResults';
import { FolderMenu, WorkflowFolders } from './WorkflowFolders';
import {
  WorkflowFolderDialog,
  type FolderOperation,
} from './WorkflowFolderDialog';
import type { LibraryFolder } from './WorkflowFolderSelect';
import { MoveWorkflowDialog, WorkflowMoveItem } from './MoveWorkflowDialog';
import styles from './WorkflowLibrary.module.css';

import {
  WorkflowCard,
  WorkflowGrid,
} from '../../components/WorkflowCards/WorkflowCards';

import { workflowTabs } from './workflowListConfig';
export function WorkflowLibrary({
  workflows,
  folders,
  onOpen,
  onSaved,
  act,
}: {
  workflows: WorkflowCatalogEntry[];
  folders: LibraryFolder[];
  onOpen: (id: string) => void;
  onSaved: (workflow: Workflow) => void;
  act: Action;
}) {
  const features = useUiFeatures();
  const navigation = useWorkflowLibraryNavigation(folders);
  const { query, archived, all, setFilters, linkProps, panelRef } = navigation;
  const term = query.trim().toLowerCase();
  const showAll = all || Boolean(term);
  const folder = showAll ? undefined : navigation.folder;
  const [operation, editFolder] = useState<FolderOperation>();
  const [moving, setMoving] = useState<WorkflowCatalogEntry>();
  const [importing, setImporting] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const [deleting, setDeleting] = useState<WorkflowCatalogEntry>();
  const [importedIds, setImportedIds] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);
  const createPending = useRef(false);
  const create = async () => {
    if (createPending.current) return;
    createPending.current = true;
    setCreating(true);
    try {
      await act(async () => {
        const workflow = await api.workflows.create.mutate({
          name: 'Untitled workflow',
          ...(folder && { folderId: folder.id }),
        });
        onSaved(workflow);
        onOpen(workflow.id);
      }, 'Workflow created.');
    } finally {
      createPending.current = false;
      setCreating(false);
    }
  };
  const folderNames = new Map(folders.map((f) => [f.id, f.name]));
  const byId = new Map(workflows.map((w) => [w.id, w]));
  const childCounts = new Map<string, number>();
  const folderCounts = new Map<string, number>();
  for (const w of workflows) {
    const { ownerWorkflowId } = w;
    if (w.folderId && w.archived === archived)
      folderCounts.set(w.folderId, (folderCounts.get(w.folderId) ?? 0) + 1);
    if (ownerWorkflowId)
      childCounts.set(
        ownerWorkflowId,
        (childCounts.get(ownerWorkflowId) ?? 0) + 1,
      );
  }
  const shownFolders =
    showAll || folder
      ? []
      : folders.filter((f) => !archived || folderCounts.has(f.id));
  const scope = workflows.filter((w) => {
    if (!term)
      return (
        all || (!w.ownerWorkflowId && (!folder || w.folderId === folder.id))
      );
    const owner = w.ownerWorkflowId && byId.get(w.ownerWorkflowId);
    return [
      w.name,
      w.description,
      owner && owner.name,
      w.folderId && folderNames.get(w.folderId),
    ].some((value) => value?.toLowerCase().includes(term));
  });
  // Root Browse counts the contents of folders but shows their cards only inside.
  const visible = scope.filter(
    (w) => w.archived === archived && (showAll || folder || !w.folderId),
  );
  if (showAll) visible.sort((a, b) => a.name.localeCompare(b.name));
  const clearSearch = () => {
    setFilters({ query: '' });
    searchInput.current?.focus();
  };
  const actions = (w: WorkflowCatalogEntry) => (
    <Menu position="bottom-end" width={190}>
      <Menu.Target>
        <ActionIcon
          variant="subtle"
          color="gray"
          aria-label={`Actions for ${w.name}`}
        >
          <MoreHorizontal size={19} />
        </ActionIcon>
      </Menu.Target>
      <Menu.Dropdown>
        <WorkflowMoveItem workflow={w} onClick={() => setMoving(w)} />
        {!w.ownerWorkflowId && (
          <>
            <Menu.Item
              leftSection={<Copy size={14} />}
              disabled={childCounts.has(w.id)}
              onClick={() =>
                void act(async () => {
                  const copy = await api.workflows.clone.mutate({
                    id: w.id,
                  });
                  onSaved(copy);
                  onOpen(copy.id);
                }, 'Workflow cloned.')
              }
            >
              Clone
            </Menu.Item>
            <Menu.Item
              leftSection={<Download size={14} />}
              onClick={() =>
                void act(
                  async () =>
                    download(
                      `${w.name}.json`,
                      await api.workflows.export.query({
                        id: w.id,
                      }),
                    ),
                  'Workflow exported.',
                )
              }
            >
              Export
            </Menu.Item>
            <Menu.Item
              leftSection={<Archive size={14} />}
              onClick={() =>
                void act(
                  () =>
                    api.workflows.update.mutate({
                      id: w.id,
                      archived: !w.archived,
                    }),
                  w.archived ? 'Workflow restored.' : 'Workflow archived.',
                )
              }
            >
              {w.archived ? 'Restore' : 'Archive'}
            </Menu.Item>
            <Menu.Divider />
            <Menu.Item
              color="red"
              leftSection={<Trash2 size={14} />}
              onClick={() => setDeleting(w)}
            >
              Delete
            </Menu.Item>
          </>
        )}
      </Menu.Dropdown>
    </Menu>
  );
  return (
    <Tabs
      unstyled
      value={archived ? 'archived' : 'active'}
      onChange={(value) => setFilters({ archived: value === 'archived' })}
      className={workspacePage.page}
    >
      <PageHeader
        title={folder?.name ?? 'Workflows'}
        onBack={folder ? navigation.exitFolder : undefined}
        backLabel={navigation.folderBackLabel}
        titleAction={
          folder && <FolderMenu folder={folder} onEdit={editFolder} />
        }
        controls={
          <TextInput
            ref={searchInput}
            className={styles.librarySearch}
            aria-label="Search all workflows"
            placeholder="Search all workflows"
            leftSection={<Search size={14} />}
            value={query}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && query) clearSearch();
            }}
            onChange={(e) => setFilters({ query: e.currentTarget.value })}
            rightSection={
              query && (
                <ActionIcon
                  variant="subtle"
                  color="gray"
                  aria-label="Clear workflow search"
                  onClick={clearSearch}
                >
                  <X size={16} />
                </ActionIcon>
              )
            }
          />
        }
        actions={
          <div className={styles.headerActions}>
            <Button onClick={() => setImporting(true)}>
              <Upload size={14} />
              Import
            </Button>
            <Button
              variant="primary"
              disabled={creating}
              aria-busy={creating}
              onClick={() => void create()}
            >
              <Plus size={14} />
              New workflow
            </Button>
          </div>
        }
      />
      <div className={styles.strip}>
        <PageTabList label="Workflow status" items={workflowTabs(scope)} />
        <div className={styles.scope}>
          {!folder && !archived && !term && (
            <Button
              variant="ghost"
              className={styles.createFolder}
              aria-label="New folder"
              title="New folder"
              onClick={() => editFolder({ type: 'create' })}
            >
              <FolderPlus size={16} aria-hidden="true" />
              <span className={styles.folderLabel}>New folder</span>
            </Button>
          )}
          <SegmentedControl
            aria-label="Workflow scope"
            classNames={{ label: styles.label }}
            value={showAll ? 'all' : 'browse'}
            onChange={(value) =>
              setFilters({ all: value === 'all', query: '' })
            }
            data={[
              {
                value: 'browse',
                label: (
                  <span className={styles.mode}>
                    <Folders size={16} aria-hidden="true" />
                    Browse
                  </span>
                ),
              },
              {
                value: 'all',
                label: (
                  <span className={styles.mode}>
                    <List size={16} aria-hidden="true" />
                    All workflows
                  </span>
                ),
              },
            ]}
          />
        </div>
      </div>
      <Tabs.Panel
        ref={panelRef}
        value={archived ? 'archived' : 'active'}
        className={workspacePage.content}
      >
        {shownFolders.length > 0 && (
          <>
            <WorkflowFolders
              folders={shownFolders}
              counts={folderCounts}
              folderProps={navigation.folderProps}
              onEdit={editFolder}
            />
            {visible.length > 0 && (
              <h2 className={styles.sectionTitle}>Workflows</h2>
            )}
          </>
        )}
        {visible.length && showAll ? (
          <WorkflowLibraryResults
            workflows={visible}
            byId={byId}
            folders={folders}
            term={term}
            navigation={navigation}
            actions={actions}
          />
        ) : visible.length ? (
          <WorkflowGrid>
            {visible.map((w) => {
              const childCount = childCounts.get(w.id);
              return (
                <WorkflowCard
                  key={w.id}
                  name={w.name}
                  description={w.description}
                  {...linkProps(w.id)}
                  highlighted={importedIds.includes(w.id)}
                  status={<WorkflowPublicationBadge workflow={w} />}
                  metadata={[
                    `${w.nodeCount} nodes`,
                    childCount
                      ? `${childCount} ${childCount === 1 ? 'child' : 'children'}`
                      : '',
                    w.latestVersion
                      ? `v${w.latestVersion}${w.latestPublishedBy ? ` by ${w.latestPublishedBy}` : ''}`
                      : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                  actions={actions(w)}
                />
              );
            })}
          </WorkflowGrid>
        ) : shownFolders.length ? null : (
          <EmptyState
            title={
              term
                ? 'No matching workflows'
                : archived
                  ? 'No archived workflows'
                  : folder
                    ? 'This folder is empty'
                    : workflows.length
                      ? 'No active workflows'
                      : 'No workflows yet'
            }
          >
            {term ? (
              <Button onClick={clearSearch}>Clear search</Button>
            ) : (
              !archived &&
              !folder &&
              (!workflows.length ? (
                <Button onClick={() => setImporting(true)}>
                  <BookOpen size={16} />
                  Browse starter workflows
                </Button>
              ) : (
                <Button onClick={() => setFilters({ archived: true })}>
                  View archived workflows
                </Button>
              ))
            )}
          </EmptyState>
        )}
      </Tabs.Panel>
      {operation && (
        <WorkflowFolderDialog
          operation={operation}
          act={act}
          onClose={() => editFolder(undefined)}
          onRemoved={() => {
            if (folder) setFilters({ folderId: undefined, query: '' });
          }}
          onCreated={() => {
            if (all) setFilters({ all: false, folderId: undefined });
          }}
        />
      )}
      {moving && (
        <MoveWorkflowDialog
          workflow={moving}
          act={act}
          onClose={() => setMoving(undefined)}
        />
      )}
      {importing && (
        <ImportWorkflowDialog
          act={act}
          onImported={(ids) => {
            if (ids.length === 1) onOpen(ids[0]);
            else {
              setImportedIds(ids);
              setFilters({
                query: '',
                archived: false,
                all: false,
                folderId: undefined,
              });
            }
          }}
          onClose={() => setImporting(false)}
          allowLocalFile={features.localFileImport}
        />
      )}
      {deleting && (
        <DeleteWorkflowDialog
          workflow={deleting}
          act={act}
          onClose={() => setDeleting(undefined)}
          onDeleted={() => setDeleting(undefined)}
        />
      )}
    </Tabs>
  );
}
