import { Folder, MoreHorizontal, Pencil, Trash2 } from 'lucide-react';
import { Link } from 'react-router';
import { ActionIcon, Menu } from '../../design-system';
import type { LibraryFolder } from './WorkflowFolderSelect';
import type { FolderOperation } from './WorkflowFolderDialog';
import type { useWorkflowLibraryNavigation } from './workflowLibraryNavigation';
import styles from './WorkflowLibrary.module.css';

type EditFolder = (operation: FolderOperation) => void;

export function FolderMenu({
  folder,
  onEdit,
}: {
  folder: LibraryFolder;
  onEdit: EditFolder;
}) {
  return (
    <Menu position="bottom-end" width={190}>
      <Menu.Target>
        <ActionIcon
          variant="subtle"
          aria-label={`Folder actions for ${folder.name}`}
        >
          <MoreHorizontal size={19} />
        </ActionIcon>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Item
          leftSection={<Pencil size={14} />}
          onClick={() => onEdit({ type: 'rename', folder })}
        >
          Rename…
        </Menu.Item>
        <Menu.Item
          leftSection={<Trash2 size={14} />}
          onClick={() => onEdit({ type: 'remove', folder })}
        >
          Remove folder…
        </Menu.Item>
      </Menu.Dropdown>
    </Menu>
  );
}

export function WorkflowFolders({
  folders,
  counts,
  folderProps,
  onEdit,
}: {
  folders: readonly LibraryFolder[];
  counts: Map<string, number>;
  folderProps: ReturnType<typeof useWorkflowLibraryNavigation>['folderProps'];
  onEdit: EditFolder;
}) {
  return (
    <>
      <h2 className={styles.sectionTitle}>Folders</h2>
      <ul className={styles.folders} role="list">
        {folders.map((f) => {
          const count = counts.get(f.id) ?? 0;
          return (
            <li key={f.id}>
              <Link {...folderProps(f.id)} aria-label={f.name} title={f.name}>
                <Folder size={22} aria-hidden="true" />
                <span>{f.name}</span>
                <small
                  title={count === 1 ? '1 workflow' : `${count} workflows`}
                >
                  {count}
                </small>
              </Link>
              <FolderMenu folder={f} onEdit={onEdit} />
            </li>
          );
        })}
      </ul>
    </>
  );
}
