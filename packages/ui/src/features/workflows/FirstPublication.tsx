import { CircleCheck } from 'lucide-react';
import { Button } from '../../design-system';
import styles from './WorkflowEditor.module.css';

export function FirstPublication({
  callerName,
  disabled,
  onPin,
}: {
  callerName: string;
  disabled: boolean;
  onPin: () => void;
}) {
  return (
    <div className={`${styles.conflict} ${styles.firstPublication}`}>
      <span role="status">
        <CircleCheck size={16} aria-hidden="true" />
        v1 published
      </span>
      <Button
        disabled={disabled}
        title={disabled ? 'Save or discard edits first' : callerName}
        onClick={onPin}
      >
        <span className={styles.pinLabel}>
          Return to&nbsp;<span>{callerName}</span>&nbsp;and use v1
        </span>
      </Button>
    </div>
  );
}
