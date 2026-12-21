import {
  Checkbox,
  Textarea,
  Button,
  ActionError,
  JsonEditor,
} from '../../design-system';

import { ManagedExecutionPanel } from '../executors/ManagedExecutionPanel';

import { Link } from 'react-router';
import {
  useState,
  useEffect,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from 'react';

import { api, errorMessage } from '../../lib/api';
import { Plug } from 'lucide-react';
import type { WorkRequest, ExecutorRequest } from '@interlock/core';
import { isConnectedClaim } from './runProgress';
import { manualClaims } from './manualClaims';
import styles from './RunForms.module.css';
export function WorkPanel({
  work,
  onRefresh,
  draft,
  onDraftChange,
  details,
  linkedRequests,
}: {
  work: Omit<WorkRequest, 'token'>;
  onRefresh: () => void;
  draft?: string;
  details?: ReactNode;
  linkedRequests?: Pick<ExecutorRequest, 'id'>[];
  onDraftChange: (value?: string) => void;
}) {
  const stored = useSyncExternalStore(manualClaims.subscribe, () =>
    manualClaims.get(work.id),
  );
  const claim =
    stored &&
    work.status === 'claimed' &&
    stored.attempt === work.attempt &&
    stored.workerId === work.workerId
      ? stored
      : undefined;
  const [stopped, setStopped] = useState(false);
  const hasManagedExecution =
    !!work.executor && !!work.managedExecution?.executionId;
  const managedRecovery = ['interrupted', 'needs_model'].includes(
    work.managedExecution?.state ?? '',
  );
  const uncertain =
    work.resourceReservations?.filter((r) => r.state === 'uncertain') ?? [];
  useEffect(() => {
    setStopped(false);
  }, [work.id, work.attempt]);
  const [entered, setEntered] = useState<{ attempt: number; value: string }>(),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const output =
    entered?.attempt === work.attempt ? entered.value : (draft ?? '{}');
  const resultInput = useRef<HTMLTextAreaElement>(null);
  const focusResult = useRef(false);
  useEffect(() => {
    if (claim && !busy && focusResult.current) {
      focusResult.current = false;
      resultInput.current?.focus();
    }
  }, [claim, busy]);
  useEffect(() => {
    manualClaims.observe(work);
  }, [work, stored]);
  const perform = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
      onRefresh();
    } catch (e) {
      setError(errorMessage(e));
      onRefresh();
    } finally {
      setBusy(false);
    }
  };
  const managedBusy =
    managedRecovery ||
    ['starting', 'running', 'needs_human'].includes(
      work.managedExecution?.state ?? '',
    );
  const claimBlocker =
    work.cwdBlocked?.reason ??
    (managedBusy
      ? (work.managedExecution?.reason ??
        'Resolve the managed execution before claiming this assignment.')
      : undefined);
  const manualEligible =
    work.status === 'available' &&
    !work.cwdBlocked &&
    !managedBusy &&
    !work.budgetBlocked &&
    !work.resourceBlocked &&
    work.context.mode === 'current' &&
    !work.context.continuityGroup &&
    !work.context.tools.length &&
    !work.context.skills.length;
  const connected = isConnectedClaim(work);
  const assignment = (
    <>
      {work.executionInstructions && (
        <details>
          <summary>Execution instructions</summary>
          <p className="assignment-prompt">{work.executionInstructions}</p>
        </details>
      )}
      {!!work.savedPrompts?.length && (
        <ul>
          {work.savedPrompts.map((prompt) => (
            <li key={prompt.id}>
              {prompt.name} · revision {prompt.revision}
            </li>
          ))}
        </ul>
      )}
      {work.context.continuityGroup && (
        <p className="hint">
          Continuity group: {work.context.continuityGroup}.{' '}
          {work.continuity?.session
            ? `Expected session: ${work.continuity.session.executorId} / ${work.continuity.session.sessionId}.`
            : 'The first executor claim binds a session.'}{' '}
          {work.status === 'available' &&
            'The manual UI cannot claim grouped work.'}
        </p>
      )}
      {[
        { label: 'Context policy', value: work.context },
        { label: 'Assignment input', value: work.input },
        { label: 'Expected output schema', value: work.outputSchema },
      ].map(({ label, value }) =>
        connected ? (
          <details key={label}>
            <summary>{label}</summary>
            <JsonEditor label={label} value={value} rows={6} />
          </details>
        ) : (
          <JsonEditor key={label} label={label} value={value} rows={6} />
        ),
      )}
    </>
  );
  const assignmentDetails = connected ? (
    <div className={styles.assignment}>
      <h3>Assignment</h3>
      <p>{work.prompt}</p>
      {assignment}
    </div>
  ) : (
    <details>
      <summary>Prompt and context</summary>
      <p className="assignment-prompt">{work.prompt}</p>
      {assignment}
    </details>
  );
  return (
    <section
      className={`work-panel ${styles.workPanel} ${hasManagedExecution ? styles.managed : styles.connected}`}
    >
      {work.status === 'available' && claimBlocker ? (
        <p className="hint">{claimBlocker}</p>
      ) : connected ? (
        <div className={styles.claim}>
          <div>
            <Plug size={16} aria-hidden />
            Connected agent · Attempt {work.attempt}
          </div>
          <dl>
            <dt>Claimed by</dt>
            <dd>
              <code>{work.workerId}</code>
            </dd>
            {work.leaseUntil && (
              <>
                <dt>Lease ends</dt>
                <dd>
                  <time dateTime={work.leaseUntil}>
                    {new Date(work.leaseUntil).toLocaleTimeString()}
                  </time>
                </dd>
              </>
            )}
          </dl>
          <p>
            To guide this agent, send a message in the conversation where it
            claimed the work.
          </p>
        </div>
      ) : !hasManagedExecution ? (
        <p className="hint">
          {work.status === 'available'
            ? work.pauseBlocked
              ? 'Execution paused. Resolve the pause shown above before claiming.'
              : work.budgetBlocked
                ? 'Budget blocked. Adjust the governing run budget through MCP or the CLI to resume claims.'
                : work.resourceBlocked
                  ? 'Waiting for a shared resource.'
                  : (work.managedExecution?.reason ??
                    (work.executor
                      ? 'Queued for automatic execution.'
                      : manualEligible
                        ? 'An agent can claim this step, or you can claim it and submit the result yourself.'
                        : 'An agent can claim this step.'))
            : work.status === 'held'
              ? 'Held for an external blocker. Resume explicitly, then obtain a fresh claim.'
              : work.status === 'claimed'
                ? `Claimed by ${work.workerId}. Lease ends ${new Date(work.leaseUntil!).toLocaleTimeString()}.`
                : work.status === 'timed_out'
                  ? 'Nobody claimed this assignment before its deadline. The run followed Timeout with the original input.'
                  : `Assignment ${work.status}.`}
        </p>
      ) : (
        work.status === 'available' && (
          <p className="hint">
            {work.budgetBlocked
              ? 'Budget blocked. Adjust the governing run budget to resume claims.'
              : (work.managedExecution?.reason ??
                'Queued for automatic execution.')}
          </p>
        )
      )}
      {hasManagedExecution && (
        <ManagedExecutionPanel
          linkedRequests={linkedRequests}
          work={work}
          onRefresh={onRefresh}
        >
          {assignmentDetails}
          {details}
        </ManagedExecutionPanel>
      )}
      {work.resourceBlocked && (
        <ul>
          {work.resourceBlocked.owners.map((owner) => (
            <li key={owner.name}>
              <code>{owner.name}</code> ·{' '}
              <Link to={'/runs/' + owner.runId}>Owning run</Link>
              {owner.state === 'uncertain'
                ? ' · confirmation that the owner stopped is required'
                : ' · in use'}
            </li>
          ))}
        </ul>
      )}
      {uncertain.length > 0 && !managedRecovery && (
        <div>
          <p>
            Attempt {uncertain[0].attempt} ended, but these resources remain
            reserved: {uncertain.map((r) => r.name).join(', ')}.
          </p>
          <Checkbox
            label="This attempt and its subprocesses have stopped using these resources"
            checked={stopped}
            onChange={(e) => setStopped(e.currentTarget.checked)}
            mb="sm"
          />
        </div>
      )}
      {work.hold && !managedRecovery && (
        <div>
          <p>
            <strong>{work.hold.category.replaceAll('_', ' ')}</strong> · held
            since {new Date(work.hold.heldAt).toLocaleString()}
          </p>
          <p>{work.hold.reason}</p>
          <p>
            Checkpoint: <code>{work.hold.checkpointRef}</code>
          </p>
        </div>
      )}
      {work.holdHistory && work.holdHistory.total > 0 && (
        <details>
          <summary>External holds · {work.holdHistory.total}</summary>
          <p className="hint">
            Wall time: {(work.holdHistory.wallMs / 1000).toFixed(1)}s · Declared
            holds: {(work.holdHistory.declaredHeldMs / 1000).toFixed(1)}s · Time
            excluding holds:{' '}
            {(work.holdHistory.elapsedExcludingHoldsMs / 1000).toFixed(1)}s
          </p>
          <ul>
            {work.holdHistory.items.map((hold) => (
              <li key={hold.id}>
                {hold.category.replaceAll('_', ' ')} ·{' '}
                {new Date(hold.heldAt).toLocaleString()} ·{' '}
                {hold.endedAt
                  ? `${hold.endReason} ${new Date(hold.endedAt).toLocaleString()}`
                  : 'Still held'}
              </li>
            ))}
          </ul>
          {work.holdHistory.nextOffset !== null && (
            <p className="hint">
              Older intervals are available through manage_work_hold history or
              the work-hold CLI command.
            </p>
          )}
        </details>
      )}
      {work.status === 'claimed' && work.workerId === 'manual-ui' && !claim && (
        <p className="hint">
          This page does not hold the claim token. Continue in the page that
          claimed this assignment, or wait for the lease to expire. Reclaim it
          only when it becomes available; expiry consumes the configured
          recovery budget and may fail the run.
        </p>
      )}
      {work.status === 'available' &&
        !work.pauseBlocked &&
        !work.budgetBlocked &&
        !work.resourceBlocked &&
        work.availableUntil && (
          <p className="hint">
            Timeout at {new Date(work.availableUntil).toLocaleString()} if
            nobody claims it.
          </p>
        )}
      <div className="actions">
        {uncertain.length > 0 && !managedRecovery && (
          <Button
            variant="primary"
            disabled={busy || !stopped}
            onClick={() =>
              void perform(() =>
                api.work.resources.mutate({
                  action: 'release',
                  workId: work.id,
                  expectedAttempt: uncertain[0].attempt,
                  confirmStopped: true,
                  actor: 'manual-ui',
                }),
              )
            }
          >
            Release resources
          </Button>
        )}
        {work.status === 'held' && !managedRecovery && (
          <Button
            disabled={busy}
            onClick={() =>
              void perform(() =>
                api.work.hold.mutate({
                  action: 'resume',
                  workId: work.id,
                  expectedAttempt: work.attempt,
                  expectedRevision: work.holdRevision ?? 0,
                  actor: 'manual-ui',
                }),
              )
            }
          >
            Resume assignment
          </Button>
        )}
        {manualEligible && (
          <Button
            disabled={busy || !!work.pauseBlocked}
            onClick={() =>
              void perform(async () => {
                const claimed = await api.work.claim.mutate({
                  workId: work.id,
                  workerId: 'manual-ui',
                });
                focusResult.current = true;
                manualClaims.remember(claimed);
              })
            }
          >
            Claim for manual completion
          </Button>
        )}
      </div>
      {!hasManagedExecution && assignmentDetails}
      {work.status === 'available' &&
        !work.context.continuityGroup &&
        (work.context.mode === 'fresh' ||
          work.context.tools.length > 0 ||
          work.context.skills.length > 0) && (
          <p className="hint">
            This assignment needs an executor with the declared capabilities.
            The manual UI cannot claim it.
          </p>
        )}
      {claim && work.status === 'claimed' && (
        <div className={styles.manualForm}>
          <p className="hint">
            You can navigate within Interlock while keeping this claim.
            Reloading or closing this page loses the token; the lease remains
            active until it expires.
          </p>
          <Textarea
            mb="md"
            label="Result JSON"
            ref={resultInput}
            classNames={{ input: styles.monoInput }}
            rows={8}
            value={output}
            onChange={(e) => {
              const value = e.target.value;
              setEntered({ attempt: work.attempt, value });
              onDraftChange(value);
            }}
          />

          <div className="actions">
            {uncertain.length > 0 && !managedRecovery && (
              <Button
                variant="primary"
                disabled={busy || !stopped}
                onClick={() =>
                  void perform(() =>
                    api.work.resources.mutate({
                      action: 'release',
                      workId: work.id,
                      expectedAttempt: uncertain[0].attempt,
                      confirmStopped: true,
                      actor: 'manual-ui',
                    }),
                  )
                }
              >
                Release resources
              </Button>
            )}
            <Button
              disabled={busy}
              onClick={() =>
                void perform(async () =>
                  manualClaims.remember(
                    await api.work.renew.mutate({
                      workId: work.id,
                      token: manualClaims.token(work.id),
                    }),
                  ),
                )
              }
            >
              Renew claim
            </Button>
            <Button
              variant="primary"
              disabled={busy}
              onClick={() =>
                void perform(async () => {
                  await api.work.submit.mutate({
                    workId: work.id,
                    token: manualClaims.token(work.id),
                    output: JSON.parse(output),
                  });
                  onDraftChange();
                  manualClaims.forget(work.id);
                })
              }
            >
              Submit result
            </Button>
          </div>
        </div>
      )}
      <ActionError message={error} />
    </section>
  );
}
