import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import {
  ArrowLeft,
  ArrowUpRight,
  ChevronDown,
  CircleCheck,
  RefreshCw,
} from 'lucide-react';
import { useQueries } from '@tanstack/react-query';
import {
  requestKey,
  requestTargetSchema,
  type RequestTarget,
} from '@interlock/core';
import {
  ActionError,
  Button,
  Group,
  Loader,
  Menu,
  ScrollArea,
  PageHeader,
  Stack,
  workspacePage,
} from '../../design-system';
import { api, errorMessage } from '../../lib/api';
import { trpc, useQuery } from '../../lib/query';
import { paths, runReturnLocation } from '../../routes/paths';
import { useCompactBoard } from './BoardStages';
import { RequestAction } from './RequestAction';
import { RequestAnswer } from './RequestAnswer';
import { ExternalTaskLink } from '../../components/ExternalTaskLink';
import classes from './Boards.module.css';
import { FetchReview } from './FetchRecovery';
import { MarkdownContent } from './MarkdownContent';
import { decision, RequestEvidence, SubmittedAnswer } from './RequestEvidence';
type Detail = Awaited<ReturnType<typeof api.requests.get.query>>;
const pageSize = 100;

export function parseRequestTarget(
  value: string | null,
): RequestTarget | undefined {
  if (!value) return;
  try {
    const parsed = requestTargetSchema.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

export function GlobalRequestRoute() {
  const [search] = useSearchParams();
  const target = parseRequestTarget(search.get('request'));
  const { state } = useLocation();
  const navigate = useNavigate();
  const returnTo = runReturnLocation(search.get('returnTo') ?? state?.returnTo);
  if (!target)
    return (
      <div className={classes.content}>
        <ActionError message="Request target is missing or invalid." />
      </div>
    );
  return (
    <RequestView
      target={target}
      backLabel={
        returnTo?.attentionTab
          ? 'Back to Needs attention'
          : (returnTo?.label ?? 'Back to runs')
      }
      onBack={() => void navigate(returnTo?.path ?? paths.runs('attention'))}
      requestHref={(next) => paths.request(next, returnTo?.path)}
    />
  );
}

function splitQuestion(text: string): { title: string; body?: string } {
  const normalized = text.replace(/\r\n?/g, '\n').trim();
  const breakAt = normalized.indexOf('\n');
  if (breakAt === -1) return { title: normalized };
  const title = normalized.slice(0, breakAt).trim();
  const body = normalized.slice(breakAt + 1).trim();
  return { title: title || normalized, body: body || undefined };
}

function RequestContext({
  kind,
  text,
}: {
  kind: Detail['kind'];
  text: string;
}) {
  if (kind === 'human') return <MarkdownContent>{text}</MarkdownContent>;
  if (kind === 'permission')
    return (
      <pre
        className={classes.rawContext}
        tabIndex={0}
        aria-label="Permission request details"
      >
        {text}
      </pre>
    );
  return <p className={classes.reviewText}>{text}</p>;
}

export function RequestView({
  target,
  backLabel,
  onBack,
  requestHref,
}: {
  target: RequestTarget;
  backLabel: string;
  onBack: () => void;
  requestHref: (target: RequestTarget) => string;
}) {
  const query = useQuery(trpc.requests.get.queryOptions(target));
  const detail = query.data;
  const heading = useRef<HTMLHeadingElement>(null);
  // Multiple pending workspace hooks can use the same entry execution.
  const key =
    detail?.kind === 'scriptApproval'
      ? `${requestKey(target)}:${detail.script.hash}`
      : requestKey(target);
  const fetchDetail = detail && 'fetchRecovery' in detail ? detail : undefined;
  const fetchResolved = fetchDetail?.state === 'resolved';
  const location = useLocation();
  const runLink = paths.run(target.runId, {
    tab: 'attention',
    executionId: target.executionId,
    returnTo: location.pathname + location.search,
  });
  const compact = useCompactBoard();
  const openRun = (
    <Button component={Link} to={runLink}>
      <ArrowUpRight size={16} /> Open run
    </Button>
  );
  const activeRun = detail?.run ?? {
    id: target.runId,
    title: detail?.card.title ?? 'Request',
    workflowName: detail?.card.workflowName ?? '',
  };
  const isChildRun = Boolean(detail && detail.card.id !== activeRun.id);
  const reviewed = detail?.state === 'accepted';
  const scroll = useRef<HTMLDivElement>(null);
  const [answered, setAnswered] = useState<string>();
  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0;
    heading.current?.focus({ preventScroll: true });
  }, [key, Boolean(detail), reviewed, fetchResolved]);
  const question = detail ? splitQuestion(detail.question) : undefined;
  const isCommand =
    detail?.kind === 'permission' && !!detail.request.commandLength;
  const intro = fetchDetail ? (
    <FetchReview detail={fetchDetail} heading={heading} />
  ) : (
    detail &&
    question && (
      <>
        <h2 ref={reviewed ? undefined : heading} tabIndex={-1}>
          {isCommand && question.title === 'Codex requests a command'
            ? 'Allow Codex to run this command?'
            : question.title}
        </h2>
        {detail.executionLabel !== question.title &&
          !(
            question.title === 'Approve this plan?' &&
            detail.executionLabel === 'Approve the plan'
          ) && (
            <div className={classes.executionLabel}>
              {detail.executionLabel}
            </div>
          )}
        {question.body && (
          <RequestContext kind={detail.kind} text={question.body} />
        )}
        {detail.kind === 'permission' ? (
          <RequestAction request={detail.request} />
        ) : detail.kind === 'scriptApproval' && detail.policyDetails ? (
          <p className={classes.reviewText}>
            An import or agent supplied this configuration. Approval covers this
            and future runs of this workflow with the same settings.
            {detail.policyDetails.workspace
              ? ' Managed agents can perform the listed actions in this worktree. Other actions still ask.'
              : ' Managed agents can perform the listed actions in the run workspace. Other actions still ask.'}
          </p>
        ) : (
          'context' in detail &&
          detail.context && (
            <RequestContext kind={detail.kind} text={detail.context} />
          )
        )}
        <RequestEvidence detail={detail} />
        {detail.kind === 'human' && (reviewed || detail.state === 'saved') && (
          <SubmittedAnswer detail={detail} />
        )}
      </>
    )
  );
  return (
    <div className={workspacePage.page}>
      <PageHeader
        title={detail ? activeRun.title : 'Request'}
        subtitle={
          detail && (
            <Group gap="sm">
              <span>
                {activeRun.workflowName &&
                activeRun.workflowName !== activeRun.title
                  ? `${activeRun.workflowName} · `
                  : ''}
                Run {activeRun.id.slice(0, 8)}
                {isChildRun && ` · Part of ${detail.card.title}`}
              </span>
              <ExternalTaskLink task={detail.card.externalTask} />
            </Group>
          )
        }
        actions={!compact && openRun}
      />
      <div ref={scroll} className={classes.requestScroll}>
        <div className={classes.requestBody}>
          <Group justify="space-between" className={classes.requestNav}>
            {!fetchResolved && (
              <Button variant="ghost" onClick={onBack} aria-label={backLabel}>
                <ArrowLeft size={16} /> {compact ? 'Back' : backLabel}
              </Button>
            )}
            {compact && openRun}
            {detail && (
              <RequestSelector
                key={detail.card.id}
                detail={detail}
                requestHref={requestHref}
              />
            )}
          </Group>
          {query.error && (
            <Stack gap="xs" mb="md">
              <ActionError
                message={
                  reviewed && answered === key
                    ? `Decision saved. Couldn’t refresh the run. ${errorMessage(query.error)}`
                    : errorMessage(query.error)
                }
              />
              <Group>
                <Button
                  disabled={query.isFetching}
                  onClick={() => void query.refetch()}
                >
                  <RefreshCw size={16} />
                  Reload execution
                </Button>
              </Group>
            </Stack>
          )}
          {query.isPending && <Loader aria-label="Loading request" />}
          {detail && (
            <Stack gap="md" className={classes.requestBodyContent}>
              {reviewed ? (
                <>
                  <Group gap="sm" className={classes.outcome} role="status">
                    <CircleCheck size={28} aria-hidden="true" />
                    <h2 ref={heading} tabIndex={-1}>
                      {answered === key
                        ? decision(detail)
                        : 'This request was already answered'}
                    </h2>
                  </Group>
                  <p className={classes.reviewText}>
                    {answered !== key &&
                      `${decision(detail)}${detail.kind === 'human' && detail.source === 'mcp' ? ' through MCP' : ''} · `}
                    {detail.executionLabel}
                  </p>
                  <details className={classes.reviewed}>
                    <summary>
                      {detail.kind === 'permission'
                        ? isCommand && detail.request.answer?.allow
                          ? 'View approved command'
                          : 'View requested action'
                        : 'View request'}
                    </summary>
                    <Stack gap="md">{intro}</Stack>
                  </details>
                </>
              ) : (
                intro
              )}
              {fetchResolved && (
                <Group>
                  <Button onClick={onBack}>
                    <ArrowLeft size={16} />
                    {backLabel}
                  </Button>
                </Group>
              )}
              {detail.kind === 'human' &&
                detail.state === 'open' &&
                detail.evidence && (
                  <h3 className={classes.decisionHeading}>Your answer</h3>
                )}
              <RequestAnswer
                key={key}
                detail={detail}
                reload={query.refetch}
                onAnswered={() => setAnswered(key)}
                requestHref={requestHref}
                pageSize={pageSize}
                reviewed={reviewed}
              />
            </Stack>
          )}
        </div>
      </div>
    </div>
  );
}

function RequestSelector({
  detail,
  requestHref,
}: {
  detail: Detail;
  requestHref: (target: RequestTarget) => string;
}) {
  const [pages, setPages] = useState(1);
  const results = useQueries({
    queries: Array.from({ length: pages }, (_, index) =>
      trpc.requests.list.queryOptions({
        runId: detail.card.id,
        offset: index * pageSize,
        limit: pageSize,
      }),
    ),
  });
  const selected = requestKey(detail.target);
  const choices = new Map(
    results
      .flatMap((result) => result.data?.items ?? [])
      .map((item) => [requestKey(item.target), item]),
  );
  if (!choices.has(selected))
    choices.set(selected, {
      target: detail.target,
      label: detail.executionLabel,
      cardId: detail.card.id,
      since: '',
    });
  if (choices.size < (detail.state === 'accepted' ? 3 : 2)) return null;
  const labelCounts = new Map<string, number>();
  for (const { label } of choices.values())
    labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1);
  return (
    <Group gap="xs">
      <Menu position="bottom-end" withinPortal>
        <Menu.Target>
          <Button
            variant="secondary"
            rightSection={<ChevronDown size={16} aria-hidden="true" />}
          >
            Switch request
          </Button>
        </Menu.Target>
        <Menu.Dropdown>
          <ScrollArea.Autosize mah={280}>
            {[...choices].map(([key, item]) => (
              <Menu.Item
                key={key}
                component={Link}
                to={requestHref(item.target)}
                aria-current={key === selected ? 'page' : undefined}
                replace
                preventScrollReset
              >
                {item.label}
                {(labelCounts.get(item.label) ?? 0) > 1 &&
                  ` · ${('requestId' in item.target ? item.target.requestId : (item.target.executionId ?? item.target.runId)).slice(0, 8)}`}
              </Menu.Item>
            ))}
          </ScrollArea.Autosize>
        </Menu.Dropdown>
      </Menu>
      {results.at(-1)?.data?.nextOffset != null && (
        <Button variant="ghost" onClick={() => setPages((count) => count + 1)}>
          More requests
        </Button>
      )}
    </Group>
  );
}
