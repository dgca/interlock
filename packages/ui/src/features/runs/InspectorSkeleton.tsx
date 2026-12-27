import {
  LoadingSkeleton,
  PageTabsSkeleton,
  Placeholder,
  workspacePage,
} from '../../design-system';
import styles from './RunInspector.module.css';
export const views = [
  { value: 'activity', label: 'Activity' },
  { value: 'graph', label: 'Graph' },
  { value: 'details', label: 'Run details' },
];
export function InspectorSkeleton() {
  return (
    <LoadingSkeleton
      label="Loading run…"
      className={`${styles.page} ${styles.loading}`}
    >
      <header className={workspacePage.header} data-two-line>
        <div className={workspacePage.headerHeading}>
          <Placeholder h={28} w={32} />
          <div>
            <Placeholder h={16} w="min(42vw, 200px)" />
            <Placeholder mt={8} h={10} w={60} />
          </div>
        </div>
      </header>
      <div className={styles.liveSummary}>
        <Placeholder h={15} w="min(55vw, 220px)" />
      </div>
      <PageTabsSkeleton items={views} value="activity" showCounts={false} />
      <div className={styles.body}>
        <div className={styles.detail}>
          <div className="inspector-heading">
            <Placeholder h={16} w="55%" />
          </div>
          <div className="inspector-fields">
            <Placeholder h={100} />
          </div>
        </div>
        <div className={styles.overview}>
          <div className={styles.log}>
            <Placeholder h={18} w="min(60%, 180px)" />
            <Placeholder mt="lg" h={60} />
            <Placeholder mt="xs" h={60} />
            <Placeholder mt="xs" h={60} />
          </div>
        </div>
      </div>
    </LoadingSkeleton>
  );
}
