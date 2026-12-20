import type { Workflow, WorkflowCatalogEntry } from '@interlock/core';
import { CornerDownRight, Folder, House } from 'lucide-react';
import { Link, type LinkProps } from 'react-router';
import type { LibraryFolder } from './WorkflowFolderSelect';
import { workflowFolderPath } from './workflowLibraryNavigation';
import styles from './WorkflowLibrary.module.css';

export function WorkflowLocation({
  workflow,
  byId,
  folders,
  navigation,
}: {
  workflow: Pick<WorkflowCatalogEntry, 'id' | 'ownerWorkflowId' | 'folderId'>;
  byId: ReadonlyMap<string, Pick<Workflow, 'id' | 'name'>>;
  folders: readonly LibraryFolder[];
  navigation: {
    linkProps: (workflowId: string, row: string) => LinkProps;
    folderProps?: (folderId: string | undefined, row: string) => LinkProps;
  };
}) {
  const { ownerWorkflowId, folderId, id } = workflow;
  if (ownerWorkflowId) {
    const owner = byId.get(ownerWorkflowId);
    return owner ? (
      <Link className={styles.location} {...navigation.linkProps(owner.id, id)}>
        <CornerDownRight size={16} aria-hidden="true" />
        Child of {owner.name}
      </Link>
    ) : (
      <span className={styles.location}>Parent unavailable</span>
    );
  }
  const folder = folderId ? folders.find((f) => f.id === folderId) : undefined;
  if (folderId && !folder)
    return <span className={styles.location}>Folder unavailable</span>;
  return (
    <Link
      className={styles.location}
      {...(navigation.folderProps?.(folderId, id) ?? {
        to: workflowFolderPath(folderId),
      })}
    >
      {folder ? (
        <Folder size={16} aria-hidden="true" />
      ) : (
        <House size={16} aria-hidden="true" />
      )}
      {folder?.name ?? 'Workflows'}
    </Link>
  );
}
