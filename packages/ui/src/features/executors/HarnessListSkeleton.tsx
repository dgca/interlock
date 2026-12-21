import {
  Stack,
  Placeholder,
  PageHeader,
  PageTabsSkeleton,
  workspacePage,
} from '../../design-system';

import {
  ListTableSkeleton,
  type ListTableLayout,
} from '../../components/ListTable/ListTable';

import styles from './Harnesses.module.css';
import { useLocation } from 'react-router';
import { aiSettingsTab, aiSettingsTabs } from './aiSettingsNavigation';

export const harnessTable: ListTableLayout = {
  minWidth: 810,
  stackRows: true,
  columns: [
    { label: 'Harness' },
    { label: 'Model & effort', width: '28%' },
    { label: 'Permissions', width: '248px' },
    { label: 'Actions', width: '127px' },
  ],
};
export function HarnessRowsSkeleton() {
  return (
    <ListTableSkeleton {...harnessTable} label="Loading harnesses…">
      <Stack gap={7}>
        <Placeholder h={12} w="55%" />
        <Placeholder h={9} w="80%" />
      </Stack>
      <Placeholder h={40} w="100%" />
      <Placeholder h={40} w="100%" />
      <span>
        <Placeholder h={30} w={100} />
      </span>
    </ListTableSkeleton>
  );
}
export function HarnessLibrarySkeleton() {
  const tab = aiSettingsTab(useLocation());
  return (
    <section className={`${workspacePage.page} ${styles.aiPage}`}>
      <PageHeader title="AI Settings" />
      <PageTabsSkeleton items={aiSettingsTabs} value={tab} showCounts={false} />
      <div className={workspacePage.content}>
        <HarnessRowsSkeleton />
      </div>
    </section>
  );
}
