import table from './WorkflowTable.module.css';
import {
  Placeholder,
  PageHeader,
  PageTabsSkeleton,
  workspacePage,
} from '../../design-system';

import { useSearchParams } from 'react-router';
import { ListTableSkeleton } from '../../components/ListTable/ListTable';
import { WorkflowCardsSkeleton } from '../../components/WorkflowCards/WorkflowCards';
import { workflowLibraryFilters } from './workflowLibraryNavigation';
import styles from './WorkflowLibrary.module.css';
import { workflowViews, workflowResultsTable } from './workflowListConfig';
export function WorkflowLibrarySkeleton() {
  const [search] = useSearchParams();
  const { archived, query, all } = workflowLibraryFilters(search);
  return (
    <section className={workspacePage.page}>
      <PageHeader
        title="Workflows"
        controls={<Placeholder h={40} w={240} />}
        actions={
          <>
            <Placeholder h={40} w={110} />
            <Placeholder h={40} w={170} />
          </>
        }
      />
      <div className={styles.strip}>
        <PageTabsSkeleton
          items={workflowViews}
          value={archived ? 'archived' : 'active'}
        />
        <div className={styles.scope}>
          <div className={styles.placeholder}>
            <Placeholder h={40} />
          </div>
        </div>
      </div>
      <div className={workspacePage.content}>
        {all || query.trim() ? (
          <div className={`${styles.results} ${table.stacked}`}>
            <Placeholder h={20} w={145} mb={16} />
            <ListTableSkeleton
              {...workflowResultsTable}
              label="Loading workflows…"
            >
              <Placeholder h={14} w="65%" />
              <Placeholder h={12} w="70%" />
              <Placeholder h={20} w={78} />
              <Placeholder h={12} w={32} />
              <Placeholder h={40} w={40} />
            </ListTableSkeleton>
          </div>
        ) : (
          <WorkflowCardsSkeleton />
        )}
      </div>
    </section>
  );
}
