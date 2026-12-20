import { ArrowUp } from 'lucide-react';
import styles from './WorkflowVersionHint.module.css';

export function WorkflowVersionHint({
  pinned,
  latest,
  step,
  onReview,
}: {
  pinned: number | null;
  latest: number;
  step: string;
  onReview: () => void;
}) {
  if (latest <= (pinned ?? 0)) return null;
  const label = pinned === null ? 'Choose version' : `v${latest} available`;
  return (
    <button
      type="button"
      className={`${styles.hint} nodrag nopan`}
      aria-label={`${label} for ${step}`}
      onDoubleClick={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        onReview();
      }}
    >
      {pinned !== null && <ArrowUp size="1em" aria-hidden="true" />}
      {label}
    </button>
  );
}
