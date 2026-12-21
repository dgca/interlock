import { runDisplayTitle } from '@interlock/core';
import { ChevronDown, ChevronRight, GitBranch } from 'lucide-react';
import { Link } from 'react-router';
import { ListTable, ListTableRow } from '../../components/ListTable/ListTable';
import stretched from '../../components/StretchedLink.module.css';
import { Anchor, Stack, Text } from '../../design-system';
import type { api } from '../../lib/api';
import { ComparisonContext } from './ComparisonContext';
import { RequestQueue } from './RequestQueue';
import { RunTags } from './RunTags';
import {
  attentionText,
  attentionWait,
  waitReasonText,
  runReviewLink,
} from './runAttention';
import { runTable } from './runListConfig';
import { runDisplayStatus, runProjectionText } from './runProjectionText';
import classes from './RunList.module.css';

type RunItem = Awaited<
  ReturnType<typeof api.runs.summaries.query>
>['items'][number];
type Navigation = {
  runHref: (id: string, executionId?: string) => string;
  returnTo: string;
};

const recoveryColumns = [
  { label: 'Run ID', width: '19%' },
  { label: 'Started', width: '30%' },
  { label: 'Status' },
  { label: 'Steps', width: '64px' },
  { label: 'Action', fitContent: true },
];

// Only consolidate repeated failures on the current page. Mixed requests
// must keep their own reasons and actions visible in the normal table.
function groupRecoveries(items: RunItem[]) {
  const groups = new Map<string, RunItem[]>();
  for (const run of items) {
    if (
      (run.attentionCount ?? 0) > 1 ||
      run.status !== 'failed' ||
      run.attention?.reasons.length !== 1 ||
      run.attention.reasons[0] !== 'recovery'
    )
      continue;
    const key = `${run.workflowId}:${run.version}`;
    const group = groups.get(key);
    if (group) group.push(run);
    else groups.set(key, [run]);
  }
  return [...groups.values()].filter((group) => group.length > 1);
}

export function RunRows({
  items,
  attention,
  ...navigation
}: Navigation & { items: RunItem[]; attention: boolean }) {
  const groups = attention ? groupRecoveries(items) : [];
  const grouped = new Set(groups.flat());
  const ungrouped = items.filter((run) => !grouped.has(run));
  const hasPreview = (run: RunItem) => attention && !!run.openRequests?.length;
  const requests = ungrouped.filter(hasPreview);
  const ordinary = ungrouped.filter((run) => !hasPreview(run));
  return (
    <>
      {requests.length > 0 && <RequestQueue runs={requests} {...navigation} />}
      {ordinary.length > 0 && (
        <ListTable {...runTable} label="Runs">
          {ordinary.map((run) => (
            <RunRow key={run.id} run={run} {...navigation} />
          ))}
        </ListTable>
      )}
      {groups.length > 0 && (
        <Stack gap="sm" mt={ordinary.length ? 'lg' : 0}>
          <Text component="h2" size="lg" fw={600}>
            Run recovery{' '}
            <Text component="span" c="dimmed" size="sm">
              {grouped.size}
            </Text>
          </Text>
          {groups.map((group) => {
            const { workflowId, workflowName, version } = group[0];
            return (
              <details
                className={classes.recoveryGroup}
                key={`${workflowId}:${version}`}
                open
              >
                <summary>
                  <GitBranch size={18} aria-hidden="true" />
                  <strong>{workflowName}</strong>
                  <span>v{version}</span>
                  <span className={classes.total}>{group.length} runs</span>
                  <ChevronDown size={18} aria-hidden="true" />
                </summary>
                <ListTable
                  label={`Recovery for ${workflowName} v${version}`}
                  columns={recoveryColumns}
                  minWidth={720}
                  stackRows
                >
                  {group.map((run) => (
                    <RunRow key={run.id} run={run} grouped {...navigation} />
                  ))}
                </ListTable>
              </details>
            );
          })}
        </Stack>
      )}
    </>
  );
}

function RunRow({
  run,
  grouped,
  runHref,
  returnTo,
}: Navigation & { run: RunItem; grouped?: boolean }) {
  const started = new Date(run.createdAt);
  const review = runReviewLink(run, runHref, returnTo);
  const status = runDisplayStatus(run);
  const id = run.id.slice(0, 8);
  const hasTitle = run.title || run.externalTask?.title;
  const identity = (
    <span className={classes.identity}>
      <strong>
        <Link className={stretched.link} to={runHref(run.id)}>
          {grouped ? (
            <span className={classes.runId} title={run.id}>
              {id}
            </span>
          ) : (
            runDisplayTitle(run)
          )}
        </Link>
      </strong>
      {hasTitle && (
        <small>{grouped ? runDisplayTitle(run) : run.workflowName}</small>
      )}
      {!grouped && (
        <small>
          v{run.version} · {id}
          {run.routine ? ' · routine' : ''}
        </small>
      )}
      {grouped && run.routine && <small>routine</small>}
      <ComparisonContext comparison={run.comparison} />
      <RunTags tags={run.tags} compact />
      {run.parentMode === 'detached' && (
        <small>
          Started independently · from{' '}
          {run.parentWorkflowName ?? run.parentRunId?.slice(0, 8)}
        </small>
      )}
    </span>
  );
  const action = review && (
    <Anchor
      component={Link}
      to={review.href}
      size="sm"
      className={stretched.action}
      aria-label={grouped ? `${review.label} for run ${id}` : undefined}
    >
      {review.label}
      {grouped && <ChevronRight size={16} aria-hidden="true" />}
    </Anchor>
  );
  const state = (
    <span className={classes.status}>
      <span className={classes.state} data-status={status}>
        {status}
      </span>
      {run.actor ? (
        <small className={classes.reason}>
          {runProjectionText(
            run,
            attentionWait(run) && run.attention
              ? attentionText(run.attention)
              : undefined,
          )}
        </small>
      ) : run.waitReason && !run.attention ? (
        <small className={classes.reason}>
          {waitReasonText[run.waitReason]}
        </small>
      ) : null}
      {!grouped && run.attention && (!run.actor || !attentionWait(run)) && (
        <small className={classes.attention}>
          {attentionText(run.attention)}
        </small>
      )}
      {!grouped && action}
    </span>
  );
  const date = (
    <span className={classes.started}>
      <time dateTime={run.createdAt}>
        {started.toLocaleDateString(undefined, {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        })}
      </time>
      <small>
        {started.toLocaleTimeString(undefined, {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          timeZoneName: 'short',
        })}
      </small>
      {run.startedBy && <small>by {run.startedBy}</small>}
    </span>
  );
  const steps = (
    <span className={classes.steps}>
      {run.executionCount}
      <span className={classes.stepLabel}>
        {' '}
        {run.executionCount === 1 ? 'step' : 'steps'}
      </span>
    </span>
  );
  const className = `run-row ${classes.runRow} ${stretched.container}`;
  return grouped ? (
    <ListTableRow className={className}>
      {identity}
      {date}
      {state}
      {steps}
      {action}
    </ListTableRow>
  ) : (
    <ListTableRow className={`${className} ${classes.ordinary}`}>
      {identity}
      {state}
      {date}
      {steps}
    </ListTableRow>
  );
}
