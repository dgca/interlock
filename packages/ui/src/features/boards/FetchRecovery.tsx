import { Fragment, useState, type Ref } from 'react';
import { CircleCheck } from 'lucide-react';
import { Badge, Button, Checkbox, Group, Stack } from '../../design-system';
import type { api } from '../../lib/api';
import classes from './FetchRecovery.module.css';

type Detail = Awaited<ReturnType<typeof api.requests.get.query>>;
type FetchDetail = Extract<Detail, { fetchRecovery: unknown }>;

function resources(names: string[]) {
  return names.map((name, index) => (
    <span key={name}>
      {index > 0 && ', '}
      <code>{name}</code>
    </span>
  ));
}

export function FetchReview({
  detail,
  heading,
}: {
  detail: FetchDetail;
  heading: Ref<HTMLHeadingElement>;
}) {
  const {
    resources: names,
    startedAt,
    method,
    endpoint,
    runFailed,
  } = detail.fetchRecovery;
  if (detail.state === 'resolved')
    return (
      <Stack gap="xs" role="status" className={classes.review}>
        <h2 ref={heading} tabIndex={-1}>
          <CircleCheck size={22} aria-hidden="true" />
          {names.length > 1
            ? 'Reservations released'
            : names.length
              ? 'Reservation released'
              : 'Request confirmed stopped'}
        </h2>
        <p>
          {names.length ? (
            <>Other runs can now use {resources(names)}.</>
          ) : (
            'This recovery request is closed.'
          )}{' '}
          {runFailed ? (
            <>
              Run {detail.run.id.slice(0, 8)} is still failed. Confirming didn’t
              resend the request.
            </>
          ) : (
            names.length > 0 && 'Queued work may already have started.'
          )}
        </p>
      </Stack>
    );

  const error = detail.context;
  const prefix = detail.executionLabel + ': ';
  return (
    <Stack gap="lg" className={classes.review}>
      <Stack gap="xs">
        <Group justify="space-between" gap="xs">
          <h2 ref={heading} tabIndex={-1}>
            {detail.question}
          </h2>
          <Badge className={classes.badge} color="yellow" variant="light">
            Recovery needed
          </Badge>
        </Group>
        <p>
          Interlock didn’t receive a complete response. The server may still be
          processing the request.
        </p>
      </Stack>
      <dl className={classes.facts}>
        <dt>Fetch node</dt>
        <dd>
          <strong>{detail.executionLabel}</strong> · Attempt{' '}
          {detail.target.attempt}
        </dd>
        <dt>Started</dt>
        <dd>
          <time dateTime={startedAt}>
            {new Date(startedAt).toLocaleString(undefined, {
              year: 'numeric',
              month: 'short',
              day: 'numeric',
              hour: 'numeric',
              minute: '2-digit',
              second: '2-digit',
              timeZoneName: 'short',
            })}
          </time>
        </dd>
        <dt>Request</dt>
        <dd>
          <code>
            <strong>{method}</strong>{' '}
            {endpoint
              ? endpoint.split('/').map((part, i) => (
                  <Fragment key={i}>
                    {i > 0 && (
                      <>
                        <wbr />/
                      </>
                    )}
                    {part}
                  </Fragment>
                ))
              : 'Endpoint unavailable'}
          </code>
        </dd>
        {error && (
          <>
            <dt>Error</dt>
            <dd>
              <code className={classes.error}>
                {error.startsWith(prefix) ? error.slice(prefix.length) : error}
              </code>
            </dd>
          </>
        )}
        <dt>{names.length === 1 ? 'Resource held' : 'Resources held'}</dt>
        <dd>{names.length ? resources(names) : 'None'}</dd>
      </dl>
      <Stack gap={4}>
        <h3>Check the remote service</h3>
        <p>
          Check the service’s logs for this path and time, or ask the service
          owner. If you can’t confirm that processing ended, leave recovery
          open.
        </p>
      </Stack>
    </Stack>
  );
}

export function FetchConfirmation({
  recovery,
  disabled,
  busy,
  onConfirm,
}: {
  recovery: FetchDetail['fetchRecovery'];
  disabled: boolean;
  busy: boolean;
  onConfirm: () => void;
}) {
  const [confirmed, setConfirmed] = useState(false);
  const names = recovery.resources;
  return (
    <>
      <Checkbox
        checked={confirmed}
        onChange={(event) => setConfirmed(event.currentTarget.checked)}
        label="I verified that the server is no longer processing this request."
        disabled={disabled}
      />
      <Group className={classes.actions} justify="flex-end" gap="lg">
        <p>
          {names.length ? (
            <>
              Releasing the{' '}
              {names.length === 1 ? 'reservation' : 'reservations'} lets other
              runs use {resources(names)}.
            </>
          ) : (
            'Confirming clears this recovery request.'
          )}{' '}
          {recovery.runFailed
            ? 'This run stays failed. Retrying it sends a new request.'
            : names.length
              ? 'Waiting work, including a queued retry, may start immediately.'
              : 'Confirming won’t resend the request.'}
        </p>
        <Button
          variant="primary"
          disabled={disabled || !confirmed}
          aria-busy={busy}
          onClick={onConfirm}
        >
          {names.length > 1
            ? 'Release reservations'
            : names.length
              ? 'Release reservation'
              : 'Confirm request stopped'}
        </Button>
      </Group>
    </>
  );
}
