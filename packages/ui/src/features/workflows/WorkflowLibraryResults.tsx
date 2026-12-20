import table from './WorkflowTable.module.css';
import type { WorkflowCatalogEntry } from '@interlock/core';
import { GitBranch } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { ListTable, ListTableRow } from '../../components/ListTable/ListTable';
import { WorkflowPublicationBadge } from './WorkflowPublication';
import { WorkflowLocation } from './WorkflowLocation';
import type { LibraryFolder } from './WorkflowFolderSelect';
import type { useWorkflowLibraryNavigation } from './workflowLibraryNavigation';
import { workflowResultsTable } from './workflowListConfig';
import styles from './WorkflowLibrary.module.css';

function matchDescription(workflow: WorkflowCatalogEntry, term: string) {
  const description = workflow.description;
  if (!term || !description || workflow.name.toLowerCase().includes(term))
    return;
  const index = description.toLowerCase().indexOf(term);
  if (index === -1) return;
  const start = Math.max(index - 50, 0);
  const end = index + term.length;
  return (
    <small className={styles.snippet}>
      {start > 0 && '…'}
      {description.slice(start, index)}
      <mark>{description.slice(index, end)}</mark>
      {description.slice(end, end + 70)}
      {description.length > end + 70 && '…'}
    </small>
  );
}

export function WorkflowLibraryResults({
  workflows,
  byId,
  folders,
  term,
  navigation,
  actions,
}: {
  workflows: WorkflowCatalogEntry[];
  byId: Map<string, WorkflowCatalogEntry>;
  folders: readonly LibraryFolder[];
  term: string;
  navigation: ReturnType<typeof useWorkflowLibraryNavigation>;
  actions: (workflow: WorkflowCatalogEntry) => ReactNode;
}) {
  return (
    <div className={`${styles.results} ${table.stacked}`}>
      <h2>
        {term ? 'Search results' : 'All workflows'}
        <span role="status">
          {workflows.length} {workflows.length === 1 ? 'workflow' : 'workflows'}
        </span>
      </h2>
      <ListTable {...workflowResultsTable} label="All workflows">
        {workflows.map((w) => (
          <ListTableRow key={w.id}>
            <div>
              <Link className={styles.name} {...navigation.linkProps(w.id)}>
                <GitBranch size={18} aria-hidden="true" />
                {w.name}
              </Link>
              {matchDescription(w, term)}
            </div>
            <WorkflowLocation
              workflow={w}
              byId={byId}
              folders={folders}
              navigation={navigation}
            />
            <WorkflowPublicationBadge workflow={w} />
            <span>{w.latestVersion ? 'v' + w.latestVersion : '—'}</span>
            {actions(w)}
          </ListTableRow>
        ))}
      </ListTable>
    </div>
  );
}
