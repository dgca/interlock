import { RotateCcw } from 'lucide-react';
import { Button, Checkbox } from '../../design-system';
import type { ManagedExecution, WorkRequest } from '@interlock/core';
import styles from './ManagedExecutionPanel.module.css';

export function ManagedRecoverySection({
  record,
  work,
  authHold,
  confirmed,
  onConfirmedChange,
  busy,
  onReconcile,
}: {
  record: Pick<ManagedExecution, 'id' | 'error' | 'cwd' | 'sessionId'>;
  work: Pick<WorkRequest, 'status'>;
  authHold: boolean;
  confirmed: boolean;
  onConfirmedChange: (checked: boolean) => void;
  busy?: string;
  onReconcile: () => void;
}) {
  return (
    <section
      className={styles.recovery}
      aria-labelledby={`recovery-${record.id}`}
    >
      <div className={styles.noticeTitle}>
        <RotateCcw size={19} aria-hidden="true" />
        <h3 id={`recovery-${record.id}`}>
          {authHold
            ? 'Sign in to continue'
            : work.status === 'held'
              ? 'Check before retrying'
              : 'Check the stopped agent'}
        </h3>
      </div>
      {authHold ? (
        <p>
          {record.error ??
            'This harness needs to be signed in before the step can run.'}
        </p>
      ) : (
        <>
          <p>
            {work.status === 'held'
              ? 'This attempt was interrupted. Interlock is holding its work to avoid starting it twice.'
              : 'This attempt was interrupted. Check its session before releasing its resource reservations.'}
          </p>
          <ol>
            <li>
              Check the agent session and any commands it started. Stop anything
              still running.
            </li>
            <li>
              Review files and other changes it may have made. Retrying can
              repeat those changes.
            </li>
          </ol>
          <details className={styles.details}>
            <summary>How to check this session</summary>
            <p className={styles.explanation}>
              Use your terminal or system process monitor to check the agent and
              commands started in this directory. A missing session alone does
              not prove its commands stopped.
            </p>
            <dl>
              <dt>Directory</dt>
              <dd>{record.cwd}</dd>
              <dt>Session</dt>
              <dd>{record.sessionId ?? 'No session ID was reported'}</dd>
              <dt>Stopped because</dt>
              <dd>{record.error ?? 'The previous attempt was interrupted.'}</dd>
            </dl>
          </details>
        </>
      )}
      <div className={styles.confirmation}>
        <Checkbox
          checked={confirmed}
          disabled={!!busy}
          onChange={(e) => onConfirmedChange(e.currentTarget.checked)}
          label={
            authHold
              ? 'I signed in and am ready to continue'
              : "I've checked that this agent and its commands have stopped"
          }
        />
        <p>
          {authHold
            ? 'Continuing resumes this step with a fresh attempt without counting a failure.'
            : work.status === 'held'
              ? 'Retry starts a new attempt and releases this attempt’s resource reservations. The agent may ask for approval again.'
              : 'Confirmation releases this attempt’s resource reservations. It does not restart the run.'}
        </p>
        <Button
          variant="primary"
          disabled={!confirmed || !!busy}
          aria-busy={busy === 'reconcile'}
          onClick={onReconcile}
        >
          {busy === 'reconcile'
            ? 'Confirming…'
            : authHold
              ? 'Continue step'
              : work.status === 'held'
                ? 'Retry assignment'
                : 'Confirm stopped'}
        </Button>
      </div>
    </section>
  );
}
