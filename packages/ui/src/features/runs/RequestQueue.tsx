import { useState } from 'react';
import { trpc, useQuery } from '../../lib/query';
import {
  requestKey,
  runDisplayTitle,
  type RequestTarget,
  type RequestSummary,
} from '@interlock/core';
import {
  CircleAlert,
  ClipboardCheck,
  MessageCircleQuestion,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { Link } from 'react-router';
import {
  Button,
  LoadingSkeleton,
  Placeholder,
  Text,
} from '../../design-system';
import type { api } from '../../lib/api';
import { paths } from '../../routes/paths';
import { requestActionLabel } from './runAttention';
import classes from './RequestQueue.module.css';

type Run = Awaited<
  ReturnType<typeof api.runs.summaries.query>
>['items'][number];

function requestIcon(kind: RequestTarget['kind'], command: boolean) {
  if (command) return Terminal;
  if (kind === 'script' || kind === 'permission') return ShieldCheck;
  if (kind === 'question') return MessageCircleQuestion;
  if (kind === 'human') return ClipboardCheck;
  return CircleAlert;
}

function elapsed(since: Date) {
  const minutes = Math.floor((Date.now() - since.getTime()) / 60000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return minutes + ' min ago';
  if (minutes < 1440) return Math.floor(minutes / 60) + ' hr ago';
  return since.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}

export function RequestQueue({
  runs,
  runHref,
  returnTo,
}: {
  runs: Run[];
  runHref: (id: string) => string;
  returnTo: string;
}) {
  const total = runs.reduce((n, run) => n + (run.attentionCount ?? 0), 0);
  return (
    <section className={classes.queue} aria-label="Open requests">
      <Text component="h2" size="lg" fw={600}>
        Open requests
        {total > runs.length && (
          <Text component="span" size="sm" c="dimmed" ml="sm">
            {total} requests in {runs.length}{' '}
            {runs.length === 1 ? 'run' : 'runs'}
          </Text>
        )}
      </Text>
      <ul className={classes.list}>
        {runs.map((run) => (
          <RequestGroup
            key={run.id}
            run={run}
            runHref={runHref}
            returnTo={returnTo}
          />
        ))}
      </ul>
    </section>
  );
}

type Preview = RequestSummary & {
  workflowName?: string;
  step?: string | null;
  branch?: string | null;
};

function RequestGroup({
  run,
  runHref,
  returnTo,
}: {
  run: Run;
  runHref: (id: string) => string;
  returnTo: string;
}) {
  const title = runDisplayTitle(run);
  const preview = run.openRequests ?? [];
  const size = preview.length;
  const [page, setPage] = useState(0);
  const offset = page * size;
  const more = useQuery(
    trpc.requests.list.queryOptions(
      { runId: run.id, offset, limit: size },
      { enabled: page > 0 },
    ),
  );
  const requests: Preview[] = page ? (more.data?.items ?? []) : preview;
  const total = page ? more.data?.total : run.attentionCount;
  return (
    <>
      {requests.map(
        (
          { target, label, since, reason, workflowName, step, branch },
          index,
        ) => {
          const action = requestActionLabel(target.kind, reason, label);
          const Icon = requestIcon(target.kind, action === 'Review command');
          const context = [
            workflowName ?? run.workflowName,
            workflowName?.endsWith(' · ' + branch) ? null : branch,
            step,
          ].filter(
            (s, i, arr) =>
              s && s !== title && s !== label && arr.indexOf(s) === i,
          );
          const date = new Date(since);
          const identical = requests.some(
            (r, i) =>
              i !== index &&
              r.label === label &&
              r.step === step &&
              r.branch === branch &&
              r.workflowName === workflowName,
          );
          if (identical || offset)
            context.push('Request ' + (offset + index + 1));
          return (
            <li key={requestKey(target)} className={`run-row ${classes.row}`}>
              <span className={classes.icon}>
                <Icon size={20} aria-hidden="true" />
              </span>
              <div className={classes.context}>
                <strong>{label || action}</strong>
                <div>
                  {index === 0 ? (
                    <Link to={runHref(run.id)}>{title}</Link>
                  ) : (
                    title
                  )}
                  {context.length > 0 && ' · ' + context.join(' · ')}
                </div>
              </div>
              <time dateTime={since} title={date.toLocaleString()}>
                {elapsed(date)}
              </time>
              <Button
                component={Link}
                variant="primary"
                to={paths.request(target, returnTo)}
                aria-label={[action, label, title, ...context]
                  .filter(Boolean)
                  .join(' · ')}
              >
                {action}
              </Button>
            </li>
          );
        },
      )}
      {(page > 0 || (total ?? 0) > size) && (
        <li className={classes.pages}>
          {page > 0 && (
            <Button
              variant="ghost"
              aria-label={'Previous requests for ' + title}
              onClick={() => setPage(page - 1)}
            >
              Previous
            </Button>
          )}
          {page > 0 && more.isError ? (
            <Button variant="ghost" onClick={() => void more.refetch()}>
              Retry loading requests
            </Button>
          ) : page > 0 && more.isPending ? (
            <Placeholder h={16} w={110} />
          ) : requests.length === 0 ? (
            'No more open requests'
          ) : (
            <span>
              {offset + 1}–{offset + requests.length} of {total} requests
            </span>
          )}
          {offset + requests.length < (total ?? 0) && (
            <Button
              variant="ghost"
              aria-label={'Next requests for ' + title}
              onClick={() => setPage(page + 1)}
            >
              Next
            </Button>
          )}
        </li>
      )}
    </>
  );
}
export function RequestQueueSkeleton() {
  return (
    <LoadingSkeleton label="Loading requests…" className={classes.queue}>
      <Placeholder h={24} w={142} />
      <div className={classes.list}>
        {[0, 1, 2].map((i) => (
          <div key={i} className={classes.row}>
            <Placeholder h={36} w={36} />
            <div className={classes.context}>
              <Placeholder h={16} w="65%" />
              <Placeholder h={13} w="80%" />
            </div>
            <Placeholder h={14} w={60} />
            <Placeholder h={40} w={140} />
          </div>
        ))}
      </div>
    </LoadingSkeleton>
  );
}
