import { RunDetails } from './RunDetails';
import {
  Tabs,
  PageTabList,
  VisuallyHidden,
  CopyButton,
  Menu,
  Button,
  JsonEditor,
  Group,
  ActionError,
  PageHeader,
} from '../../design-system';
import { formatDuration } from '../workflows/DurationInput';
import { PauseBanner } from '../pauses/PauseControls';
import {
  runDisplayTitle,
  type NodeExecution,
  type RequestTarget,
  type WorkRequest,
  type Run,
  type RunStatus,
} from '@interlock/core';
import type { Action } from '../../lib/useActionFeedback';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { RunTimeline, rowsFor } from './RunTimeline';
type Choice = { nodeId: string; runId?: string; executionId?: string };

import { paths } from '../../routes/paths';
import { needsManagedAttention } from '../executors/managedStatus';
import {
  createManagedMessageDrafts,
  ManagedMessageDrafts,
} from '../executors/managedMessageDrafts';
import {
  ArrowLeft,
  ShieldCheck,
  ArrowUpRight,
  ChevronRight,
  Square,
  Download,
  MoreHorizontal,
} from 'lucide-react';

import { isConfirmedWriteRejection } from '../../lib/isConfirmedWriteRejection';
import { api, download } from '../../lib/api';
import { useRunSnapshot } from './useRunSnapshot';
import { InspectorSkeleton, views } from './InspectorSkeleton';
import { StatusBadge } from '../../components/StatusBadge/StatusBadge';
import { RunGraph } from './RunGraph';
import {
  findRunVisit,
  graphRepresents,
  runProgress,
  statusLabels,
  isConnectedClaim,
} from './runProgress';
import { ExecutionProposals } from '../proposals/ExecutionProposals';
import { detachedBoundary } from './runScope';
import { AgentHandoff } from './AgentHandoff';
import { StepData } from './StepData';
import { WorkPanel } from './WorkPanel';
import { manualClaims } from './manualClaims';
import styles from './RunInspector.module.css';
import { RetryFailedStep } from './RetryFailedStep';
import { RunVersionDialog } from './RunVersionDialog';
import { RunCancellationDialog } from './RunCancellationDialog';
import { runDisplayStatus, runProjectionLabels } from './runProjectionText';
import { ChildRunLinks, ToolCallLinks } from './LinkedRuns';
import { nodeTypeLabel } from '../workflows/nodePresentation';
import {
  agentReviews,
  InspectorReviews,
  type InspectorTarget,
} from './InspectorReviews';
import { requestActionLabel } from './runAttention';
const stallLabels = {
  unclaimedStallMs: 'Unclaimed stall',
  claimedIdleStallMs: 'Claimed idle stall',
  humanWaitStallMs: 'External input stall',
  runStallMs: 'Run transition stall',
};
type RunReturn = { executionId: string; label: string };

export function RunInspector({
  id,
  onBack,
  onOpen,
  act,
  onConnect,
  initialExecutionId,
  initialTab,
  onTab,
  returnLabel,
  requestHref,
}: {
  id: string;
  onBack: (status: RunStatus) => void;
  onOpen: (id: string, executionId?: string, returnTo?: RunReturn) => void;
  initialExecutionId?: string;
  initialTab?: string;
  onTab?: (tab: string) => void;
  returnLabel?: string;
  requestHref?: (target: RequestTarget, executionId: string) => string;
  act: Action;
  onConnect?: () => void;
}) {
  const detailRef = useRef<HTMLElement>(null);
  const focusReview = useRef(false);
  const resultDrafts = useRef(new Map<string, string>());
  const [messageDrafts] = useState(createManagedMessageDrafts);
  const retryPending = useRef(false);
  const [retrying, setRetrying] = useState(false);
  const [retryRequested, setRetryRequested] = useState(false);
  const [retryError, setRetryError] = useState('');
  const pageRef = useRef<HTMLDivElement>(null);
  const overview = useRef<HTMLElement>(null);
  const origin = useRef<HTMLElement | null>(null);
  const position = useRef(0);
  const [narrow, setNarrow] = useState(false);
  const [drill, setDrill] = useState(!!initialExecutionId);
  const [tab, setTab] = useState(initialTab ?? 'activity');
  const [visited, setVisited] = useState(initialTab === 'graph');
  const [result, setResult] = useState<boolean>();
  const [follow, setFollow] = useState(!initialExecutionId);
  const [activity, setActivity] = useState<Choice>();
  const [graph, setGraph] = useState<Choice>();
  const [jump, setJump] = useState(0);
  const [versionDialog, setVersionDialog] = useState(false);
  const runActions = useRef<HTMLButtonElement>(null);
  const [cancellationDialog, setCancellationDialog] = useState(false);
  const { data, detail, error, refresh, retryReads, snapshot } =
    useRunSnapshot(id);
  const selected = tab === 'graph' ? graph : activity;
  const current = data?.currentVisit;
  const [linked, setLinked] = useState(initialExecutionId);
  const targetId = linked ?? current?.executionId;
  useLayoutEffect(() => {
    const page = pageRef.current;
    if (!page) return;
    // The first keyboard activation can precede ResizeObserver delivery.
    const measure = () => {
      const width = page.getBoundingClientRect().width;
      if (width > 0) setNarrow(width < 900);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(page);
    return () => observer.disconnect();
  }, [!!data]);
  useEffect(() => {
    if (!data || tab !== 'activity' || (!follow && !linked) || !targetId)
      return;
    const frame = requestAnimationFrame(() => {
      const pane = overview.current;
      const row = pane?.querySelector<HTMLElement>(
        '[data-visit="' + CSS.escape(targetId) + '"]',
      );
      const scroll = narrow ? pageRef.current : pane;
      if (!row || !scroll) return;
      const r = row.getBoundingClientRect(),
        box = scroll.getBoundingClientRect();
      if (r.bottom > box.bottom || r.top < box.top)
        scroll.scrollTop += r.top - box.top - box.height / 2 + r.height / 2;
    });
    return () => cancelAnimationFrame(frame);
  }, [!!data, follow, tab, targetId, jump, narrow, linked]);
  function changeTab(value: string | null) {
    if (!value) return;
    if (value === 'graph') setVisited(true);
    setTab(value);
    onTab?.(value);
    setDrill(false);
    if (narrow && pageRef.current) pageRef.current.scrollTop = 0;
  }
  function back() {
    const previous = origin.current;
    origin.current = null;
    setDrill(false);
    requestAnimationFrame(() => {
      if (previous && pageRef.current?.contains(previous)) {
        previous.focus({ preventScroll: true });
        pageRef.current.scrollTop = position.current;
        return;
      }
      const row =
        tab === 'activity' && execution
          ? overview.current?.querySelector<HTMLElement>(
              '[data-visit="' + CSS.escape(execution.id) + '"]',
            )
          : undefined;
      (
        row ??
        pageRef.current?.querySelector<HTMLElement>(
          '[role="tab"][aria-selected="true"]',
        )
      )?.focus();
    });
  }
  useEffect(() => {
    if (!focusReview.current) return;
    focusReview.current = false;
    detailRef.current?.focus();
    detailRef.current?.scrollIntoView?.({ block: 'start' });
  }, [selected, drill, result]);
  useEffect(() => {
    if (!data) return;
    const drafts = resultDrafts.current;
    const active = new Set(
      (data.descendantWork ?? data.work)
        .filter(
          (work) =>
            work.status === 'claimed' &&
            manualClaims.get(work.id)?.attempt === work.attempt &&
            manualClaims.get(work.id)?.workerId === work.workerId,
        )
        .map((work) => `${work.id}:${work.attempt}`),
    );
    for (const key of drafts.keys()) if (!active.has(key)) drafts.delete(key);
  }, [data]);
  if (!data || data.run.id !== id)
    return error ? (
      <div className="content-page" role="alert">
        {error}
        <Button onClick={retryReads}>Retry run details</Button>
      </div>
    ) : (
      <InspectorSkeleton />
    );
  const { run, definition, events, children, work } = data;
  const select = (target: NonNullable<typeof selected>, focus = false) => {
    if (narrow && !drill) {
      origin.current = document.activeElement as HTMLElement;
      position.current = pageRef.current?.scrollTop ?? 0;
    }
    focusReview.current = focus || narrow;
    setFollow(false);
    if (tab !== 'graph' || target.executionId) setLinked(undefined);
    if (tab === 'graph' && !target.executionId && !activity && targetId) {
      const visit = findRunVisit(targetId, [run, ...data.descendants]);
      if (visit)
        setActivity({
          nodeId: visit.execution.nodeId,
          executionId: visit.execution.id,
          runId: visit.owner.id,
        });
    }
    setDrill(narrow);
    if (target.executionId || tab !== 'graph') {
      setActivity(target);
      setResult(false);
    }
    const stepOwner = target.runId ? runIndex.get(target.runId) : run;
    if (stepOwner && graphRepresents(definition, run, target.nodeId, stepOwner))
      setGraph(target);
  };
  const retry = async (
    closeDialog?: () => void,
    onError: (message: string) => void = setRetryError,
  ) => {
    if (retryPending.current) return;
    retryPending.current = true;
    setRetrying(true);
    setRetryRequested(false);
    setRetryError('');
    try {
      await act(
        async () => {
          try {
            await api.runs.retry.mutate({ id });
            setRetryRequested(true);
          } catch (error) {
            if (isConfirmedWriteRejection(error)) throw error;
            // Finish the action so act refreshes the run before unlocking retry.
            setRetryError(
              'The retry may have started. Check the latest attempt and any external changes before retrying.',
            );
          }
          closeDialog?.();
        },
        undefined,
        onError,
      );
    } finally {
      retryPending.current = false;
      setRetrying(false);
    }
  };
  const descendants = data.descendants ?? [];
  const allWork = data.descendantWork ?? work;
  const runIndex = new Map([run, ...descendants].map((r) => [r.id, r]));
  const childWorkflows = children.filter(
    (child) => !child.parallelBranch && !child.batchNodeId,
  );
  const attention = allWork.filter(
    (w) =>
      needsManagedAttention(w) && !detachedBoundary(w.runId, run.id, runIndex),
  );
  const reviewHref = (target: InspectorTarget) => {
    const { executionId } = target;
    return (
      requestHref?.(target, executionId) ??
      paths.request(target, paths.run(run.id, { executionId }))
    );
  };
  const independent = descendants.filter(
    (r) =>
      r.parentMode === 'detached' &&
      ['queued', 'running', 'waiting'].includes(r.status),
  );
  const target =
    !selected && targetId
      ? findRunVisit(targetId, [run, ...descendants])
      : undefined;
  const requested =
    tab === 'graph' &&
    target &&
    !graphRepresents(definition, run, target.execution.nodeId, target.owner)
      ? undefined
      : target;
  const requestedOwner = requested?.owner;
  const requestedExecution = requested?.execution;
  const nodeId =
    selected?.nodeId ??
    requestedExecution?.nodeId ??
    run.executions.at(-1)?.nodeId;
  const node = definition?.nodes.find((node) => node.id === nodeId);
  const owner = selected?.runId
    ? runIndex.get(selected.runId)
    : requestedOwner
      ? (runIndex.get(requestedOwner.id) ?? requestedOwner)
      : (node?.batchId && node.batchId !== run.batchNodeId) ||
          (node?.parallelId &&
            (node.parallelId !== run.parallelBranch?.nodeId ||
              node.parallelBranchId !== run.parallelBranch?.id))
        ? undefined
        : run;
  const execution = selected?.executionId
    ? owner?.executions.find((e) => e.id === selected.executionId)
    : (requestedExecution ??
      owner?.executions.findLast((e) => e.nodeId === nodeId));
  const pathOwner =
    owner?.parallelBranch && owner.parentRunId === run.id ? owner : undefined;
  const parallelVisit = pathOwner
    ? run.executions.find(
        (e) =>
          e.id === pathOwner.parentExecutionId ||
          e.childRunIds.includes(pathOwner.id),
      )
    : execution?.kind === 'parallel'
      ? execution
      : undefined;
  const progress = runProgress(run, definition, descendants, allWork);
  const graphProgress =
    execution && owner
      ? runProgress(run, definition, descendants, allWork, parallelVisit, {
          owner,
          execution,
        }).nodes
      : progress.nodes;
  const nodeProgress = nodeId ? graphProgress[nodeId] : undefined;
  const projection = runProjectionLabels(run);
  const attentionStatus =
    attention.length && ['queued', 'running', 'waiting'].includes(run.status)
      ? progress.status
      : undefined;
  const summaryTitle = run.chain?.nextRunId
    ? 'Continued as new'
    : run.waiting?.kind === 'human_request' && attentionStatus
      ? attentionStatus
      : (projection.waiting ?? projection.activity ?? progress.status);
  const currentLabel =
    runIndex
      .get(current?.runId ?? '')
      ?.executions.find((e) => e.id === current?.executionId)?.label ??
    progress.nodeLabel;
  const summaryContext = [
    projection.stage,
    currentLabel !== projection.stage ? currentLabel : null,
    projection.actor,
  ]
    .filter(Boolean)
    .join(' · ');
  const waitingForInput =
    execution?.kind === 'input' && execution.status === 'waiting';
  const progressLabel =
    execution?.kind === 'input' && !waitingForInput
      ? execution.status[0].toUpperCase() + execution.status.slice(1)
      : execution?.kind === 'parallel'
        ? undefined
        : nodeProgress?.label;
  let holdScope = waitingForInput ? owner : undefined;
  while (
    holdScope &&
    holdScope.id !== run.id &&
    !holdScope.externalInputHold?.heldAt &&
    holdScope.parentMode !== 'detached'
  ) {
    holdScope = holdScope.parentRunId
      ? runIndex.get(holdScope.parentRunId)
      : undefined;
  }
  const inputHeld =
    run.waiting?.kind === 'pause' ||
    Boolean(
      holdScope?.externalInputHold?.heldAt ||
      (holdScope?.id === run.id && data.externalInputHeldByRunId),
    );
  const selectedWork = allWork.filter((w) => w.executionId === execution?.id);
  const selectExecution = (
    step: NodeExecution,
    stepOwner: Run = run,
    focus = false,
  ) =>
    select(
      { nodeId: step.nodeId, runId: stepOwner.id, executionId: step.id },
      focus,
    );
  const openWorkflow = (child: Run, executionId?: string) => {
    const parent = child.parentRunId && runIndex.get(child.parentRunId);
    const caller =
      parent && runIndex.has(parent.id)
        ? parent.executions.find((step) => step.childRunIds.includes(child.id))
        : undefined;
    if (caller)
      onOpen(child.id, executionId, {
        executionId: caller.id,
        label: caller.label,
      });
    else onOpen(child.id, executionId);
  };
  const executionScope = (runId: string, nodeId: string) => {
    if (runId === run.id) return undefined;
    const owner = runIndex.get(runId);
    if (owner?.parallelBranch) return owner.parallelBranch.key;
    if (owner?.batchNodeId) {
      const index =
        owner.batchItemIndex ??
        progress.nodes[nodeId]?.items.find((item) => item.run.id === runId)
          ?.index;
      if (index !== undefined) return `Item ${index + 1}`;
    }
  };
  const assignmentScope = (work: WorkRequest) =>
    executionScope(work.runId, work.nodeId) ??
    (work.runId !== run.id
      ? `${runIndex.get(work.runId)?.workflowName ?? 'Child run'} · ${work.runId.slice(0, 8)}`
      : undefined);
  const reviews = attention.flatMap((work) =>
    agentReviews(work, assignmentScope(work)),
  );
  for (const source of [run, ...descendants]) {
    if (detachedBoundary(source.id, run.id, runIndex)) continue;
    for (const step of source.executions) {
      if (step.status !== 'waiting') continue;
      const kind = step.scriptApproval
        ? 'script'
        : step.humanInput && !step.externalInput?.acceptedAt
          ? 'human'
          : undefined;
      if (!kind) continue;
      const scope =
        executionScope(source.id, step.nodeId) ??
        (source.id !== run.id ? source.workflowName : undefined);
      reviews.push({
        key: step.id,
        target: { kind, runId: source.id, executionId: step.id },
        label: requestActionLabel(
          kind,
          kind === 'script' ? 'approval' : undefined,
          step.kind === 'entry' ? undefined : step.label,
        ),
        context: [step.label, scope].filter(Boolean).join(' · '),
      });
    }
  }
  const command = reviews.length === 1 ? reviews[0].command : undefined;
  const reviewWork = (w: (typeof allWork)[number]) => {
    changeTab('activity');
    const owner = runIndex.get(w.runId);
    if (
      owner &&
      owner.id !== run.id &&
      !owner.batchNodeId &&
      !owner.parallelBranch
    ) {
      openWorkflow(owner, w.executionId);
      return;
    }
    // Choosing a request moves focus to its details after the menu releases its trap.
    select(
      {
        nodeId: w.nodeId,
        runId: w.runId,
        executionId: w.executionId,
      },
      true,
    );
  };
  const itemRuns =
    node?.kind === 'batch'
      ? (execution?.childRunIds ?? []).flatMap((id) => {
          const child = descendants.find((child) => child.id === id);
          return child ? [child] : [];
        })
      : [];
  const pathRows = rowsFor(
    parallelVisit,
    runIndex,
    pathOwner ? run : (owner ?? run),
    data.undispatchedParallelPaths,
  );
  const parallelParent = run.parallelBranch ? run.parentRunId : undefined;
  const managedSelection = selectedWork.some(
    (work) => work.executor && work.managedExecution?.executionId,
  );
  const connectedClaim = selectedWork.some(isConnectedClaim);

  const stepState =
    execution &&
    !nodeProgress?.items.some((item) => item.execution?.id === execution.id)
      ? execution.status
      : (nodeProgress?.state ?? execution?.status);
  const stepStatus =
    stepState === 'pending' ? 'not_started' : (stepState ?? 'not_started');
  const kind = nodeTypeLabel(
    execution?.kind ?? node?.kind ?? 'entry',
    Boolean(
      execution?.humanInput ?? (node?.kind === 'input' && node.humanInput),
    ),
  );
  const kindLabel = kind[0].toUpperCase() + kind.slice(1);
  const stepTitle = execution?.label ?? node?.label ?? 'Workflow input';
  const hasHandoff =
    ['queued', 'running', 'waiting'].includes(run.status) &&
    data.availableWork.some(
      (w) => !w.executor && !detachedBoundary(w.runId, run.id, runIndex),
    );
  const hasWorkflowResult =
    (run.status === 'completed' ||
      (run.status === 'failed' && run.output !== undefined)) &&
    !run.chain?.nextRunId;
  const showResult =
    tab === 'activity' &&
    hasWorkflowResult &&
    (result ?? (!activity && !linked));
  const stopFollowing = () => {
    if (follow && execution && tab === 'activity') {
      setActivity({
        executionId: execution.id,
        nodeId: execution.nodeId,
        runId: owner?.id,
      });
      setFollow(false);
    }
  };
  function jumpToCurrent() {
    setFollow(true);
    setActivity(undefined);
    setGraph(undefined);
    setLinked(undefined);
    setResult(false);
    setJump((n) => n + 1);
  }

  const headerActions = (
    <div className={styles.headerActions}>
      {data.chain &&
        !data.chain.cancelledAt &&
        ['queued', 'running', 'waiting', 'failed'].includes(
          data.chain.latestStatus,
        ) && (
          <Button
            onClick={() =>
              void act(async () => {
                await api.runs.cancel.mutate({ id, scope: 'chain' });
              }, 'Run chain stopped.')
            }
          >
            <Square />
            Stop chain
          </Button>
        )}
      {run.status === 'failed' &&
        definition &&
        !detail.error &&
        !detail.isPaused &&
        !data.handledFailure &&
        !run.parallelBranch && (
          <RetryFailedStep
            key={`${run.id}:${run.version}:${run.versionRevision}:${run.cursor}:${run.executions.at(-1)?.id}`}
            run={run}
            runIndex={runIndex}
            definition={definition}
            busy={retrying}
            retry={retry}
          />
        )}
      <Menu position="bottom-end" withinPortal returnFocus={!versionDialog}>
        <Menu.Target>
          <Button
            ref={runActions}
            aria-label="Run actions"
            variant="secondary"
            leftSection={<MoreHorizontal size={16} aria-hidden="true" />}
          >
            {!narrow && 'Run actions'}
          </Button>
        </Menu.Target>
        <Menu.Dropdown>
          {data.cancellableRunCount > 0 && (
            <Menu.Item
              leftSection={<Square size={16} />}
              onClick={() => setCancellationDialog(true)}
            >
              Cancel run…
            </Menu.Item>
          )}
          {!run.parallelBranch && (
            <Menu.Item onClick={() => setVersionDialog(true)}>
              Run version
            </Menu.Item>
          )}
          {run.chain?.previousRunId && (
            <Menu.Item onClick={() => onOpen(run.chain!.previousRunId!)}>
              Previous run
            </Menu.Item>
          )}
          {run.chain?.nextRunId && (
            <Menu.Item onClick={() => onOpen(run.chain!.nextRunId!)}>
              Next run
            </Menu.Item>
          )}
          {data.counterpartRunId && (
            <Menu.Item onClick={() => onOpen(data.counterpartRunId!)}>
              {run.comparison?.side === 'baseline'
                ? 'Candidate run'
                : 'Baseline run'}
            </Menu.Item>
          )}
          {run.parentRunId && !returnLabel && !parallelParent && (
            <Menu.Item
              onClick={() => onOpen(run.parentRunId!, run.parentExecutionId)}
            >
              {run.parentMode === 'detached' ? 'Started by' : 'Parent run'}
            </Menu.Item>
          )}
          <Menu.Item
            leftSection={<Download size={16} />}
            onClick={() => download(`run-${id}.json`, data)}
          >
            Export run
          </Menu.Item>
        </Menu.Dropdown>
      </Menu>
    </div>
  );
  return (
    <div
      ref={pageRef}
      data-narrow={narrow}
      data-tab={tab}
      className={`${styles.page} ${!definition ? styles.withoutDefinition : ''} ${run.comparison ? styles.comparison : ''}`}
    >
      <PageHeader
        title={runDisplayTitle(run)}
        onBack={() =>
          !returnLabel && parallelParent
            ? onOpen(parallelParent, run.parentExecutionId)
            : onBack(run.status)
        }
        backLabel={
          returnLabel ??
          (parallelParent ? 'Back to Parallel group' : 'Back to runs')
        }
        subtitle={
          <div className={styles.metadata}>
            <StatusBadge status={runDisplayStatus(run)} />
            <span aria-hidden="true">{summaryContext}</span>
          </div>
        }
        actions={narrow ? undefined : headerActions}
        titleAction={narrow ? headerActions : undefined}
      />
      {versionDialog && (
        <RunVersionDialog
          key={id}
          runId={id}
          workflowId={run.workflowId}
          status={run.status}
          onClose={() => setVersionDialog(false)}
          returnFocusTo={() => runActions.current}
          onChanged={refresh}
        />
      )}
      {cancellationDialog && (
        <RunCancellationDialog
          key={id}
          runId={id}
          onClose={() => setCancellationDialog(false)}
          onOpen={onOpen}
        />
      )}
      <PauseBanner workflowId={run.workflowId} run />
      <div className={styles.liveSummary} role="status" aria-live="polite">
        {command ? (
          <div className={styles.requestContext}>
            <ShieldCheck size={20} aria-hidden />
            <div>
              <strong>{command.agent} needs permission to run a command</strong>
              <span>{command.context}</span>
            </div>
          </div>
        ) : (
          <strong>
            {hasHandoff && summaryTitle === 'Waiting'
              ? 'Waiting for an agent'
              : summaryTitle}
          </strong>
        )}
        <VisuallyHidden>{summaryContext}</VisuallyHidden>
        {run.chain && data.chain && (
          <span>
            Chain run {run.chain.index} · {data.chain.maxRuns} run limit
          </span>
        )}
        {data.handledFailure && (
          <span>Failure handled by parent recovery.</span>
        )}

        {!command && attentionStatus && attentionStatus !== summaryTitle && (
          <span>{attentionStatus}</span>
        )}
        {run.cancellationReason && (
          <span className={styles.cancellationReason}>
            Cancellation reason: {run.cancellationReason}
          </span>
        )}
        {progress.detail && <span>{progress.detail}</span>}
        {retryRequested && <span>Retry requested.</span>}
        <InspectorReviews
          items={reviews}
          href={reviewHref}
          onSelect={reviewWork}
        />
        {hasWorkflowResult && (
          <Button
            onClick={() => {
              origin.current = document.activeElement as HTMLElement;
              position.current = pageRef.current?.scrollTop ?? 0;
              changeTab('activity');
              setResult(true);
              setDrill(narrow);
              focusReview.current = true;
            }}
          >
            View result
          </Button>
        )}
        {hasHandoff && (
          <AgentHandoff key={run.id} runId={run.id} onConnect={onConnect} />
        )}
      </div>
      {error && (
        <Group align="center">
          {snapshot && (
            <span>
              Showing the last update from{' '}
              {new Date(snapshot.at).toLocaleTimeString()}.
            </span>
          )}
          <ActionError message={error} />
          <Button onClick={retryReads}>Retry run details</Button>
        </Group>
      )}
      <ActionError message={retryError} />
      {independent.length > 0 && (
        <div className={styles.independent}>
          <p>
            {['queued', 'running', 'waiting'].includes(run.status)
              ? 'These independent runs keep running unless you include them in the cancellation.'
              : 'These independent runs are still active.'}
          </p>
          <div className="actions">
            {independent.map((child) => (
              <Button key={child.id} onClick={() => openWorkflow(child)}>
                {child.workflowName} · {child.id.slice(0, 8)}
              </Button>
            ))}
          </div>
        </div>
      )}
      <Tabs
        keepMounted
        keepMountedMode="display-none"
        unstyled
        value={tab}
        onChange={changeTab}
        className={styles.views}
      >
        <PageTabList items={views} label="Run views" />
        <RunDetails data={data} />
        <div className={styles.body} hidden={tab === 'details'}>
          <aside
            hidden={narrow && !drill}
            ref={detailRef}
            tabIndex={-1}
            aria-label="Selected step"
            className={`${styles.detail} ${managedSelection ? styles.managedDetail : ''}`}
          >
            {narrow && (
              <Button variant="ghost" onClick={back}>
                <ArrowLeft size={16} />
                Back to {tab === 'graph' ? 'graph' : 'activity'}
              </Button>
            )}
            {showResult ? (
              <div className={styles.log}>
                {' '}
                {hasWorkflowResult && (
                  <section id="workflow-result" className={styles.result}>
                    <h3>Workflow result</h3>
                    {typeof run.output === 'string' ? (
                      <pre>{run.output}</pre>
                    ) : (
                      <JsonEditor label="Output" value={run.output} />
                    )}
                  </section>
                )}
              </div>
            ) : (
              <>
                <div className="inspector-heading">
                  <div className={styles.stepTitle}>
                    <h2>{stepTitle}</h2>
                    {connectedClaim && <StatusBadge status="claimed" />}
                  </div>
                  {!managedSelection && !connectedClaim && (
                    <div className={styles.stepMeta}>
                      {kindLabel !== stepTitle && <span>{kindLabel}</span>}
                      <StatusBadge status={stepStatus} />
                    </div>
                  )}
                  {pathOwner && parallelVisit ? (
                    <div className={styles.pathScope}>
                      <button
                        type="button"
                        className={styles.pathBack}
                        aria-label={`Back to ${parallelVisit.label}`}
                        onClick={() =>
                          selectExecution(parallelVisit, run, true)
                        }
                      >
                        <ArrowLeft size={14} />
                        {parallelVisit.label}
                      </button>
                      <span aria-hidden="true">/</span>
                      <span>{pathOwner.parallelBranch?.key}</span>
                    </div>
                  ) : (
                    selectedWork[0] &&
                    assignmentScope(selectedWork[0]) && (
                      <p className={styles.stepScope}>
                        {assignmentScope(selectedWork[0])}
                      </p>
                    )
                  )}
                </div>
                <div className="inspector-fields">
                  <ManagedMessageDrafts.Provider value={messageDrafts}>
                    {selectedWork.map((w) => {
                      const key = `${w.id}:${w.attempt}`;
                      return (
                        <WorkPanel
                          key={w.id}
                          work={w}
                          linkedRequests={
                            attention.includes(w)
                              ? w.pendingAgentRequests
                              : undefined
                          }
                          details={
                            <StepData
                              execution={execution}
                              input={owner?.input ?? run.input}
                              assignments={[w]}
                            />
                          }
                          onRefresh={refresh}
                          draft={resultDrafts.current.get(key)}
                          onDraftChange={(value) => {
                            if (value === undefined)
                              resultDrafts.current.delete(key);
                            else resultDrafts.current.set(key, value);
                          }}
                        />
                      );
                    })}
                  </ManagedMessageDrafts.Provider>
                  {progressLabel &&
                    !waitingForInput &&
                    !execution?.resumeAt &&
                    !execution?.check &&
                    !selectedWork.length &&
                    !statusLabels.has(progressLabel.toLowerCase()) && (
                      <p className={styles.progressLabel}>{progressLabel}</p>
                    )}
                  {owner && execution && (
                    <ExecutionProposals
                      runId={owner.id}
                      executionId={execution.id}
                    />
                  )}
                  {node?.batchId && (
                    <section>
                      <h3>Item executions</h3>
                      <p className="hint">
                        Select an item to inspect its own input, output, and
                        assignment.
                      </p>
                      <div className={styles.linkedRuns}>
                        {nodeProgress?.items.length ? (
                          nodeProgress.items.map((item) => (
                            <button
                              key={item.run.id}
                              className={`${styles.child} ${owner?.id === item.run.id ? styles.selected : ''}`}
                              onClick={() =>
                                select({
                                  nodeId: node.id,
                                  runId: item.run.id,
                                  executionId: item.execution?.id,
                                })
                              }
                            >
                              <span>
                                Item {item.index + 1}
                                <small>{item.run.id.slice(0, 8)}</small>
                              </span>
                              <StatusBadge status={item.state} />
                            </button>
                          ))
                        ) : (
                          <p className="hint">No items have started yet.</p>
                        )}
                      </div>
                    </section>
                  )}
                  {itemRuns.length > 0 && (
                    <section>
                      <h3>Batch items</h3>
                      <div className={styles.linkedRuns}>
                        {itemRuns.map((child, index) => (
                          <button
                            key={child.id}
                            className={styles.child}
                            onClick={() => openWorkflow(child)}
                          >
                            <span>
                              Item {index + 1}
                              <small>{child.id.slice(0, 8)}</small>
                            </span>
                            <StatusBadge
                              status={
                                progress.runStates[child.id] ?? child.status
                              }
                            />
                            <ArrowUpRight size={14} />
                          </button>
                        ))}
                      </div>
                    </section>
                  )}
                  {execution?.kind === 'parallel' && pathRows.length > 0 && (
                    <section aria-label="Parallel paths">
                      <h3>Paths</h3>
                      <div className={styles.linkedRuns}>
                        {pathRows.map(({ id, key, run: child, status }) => {
                          const step = child?.executions.at(-1);
                          const pathStatus = child
                            ? (progress.runStates[child.id] ?? child.status)
                            : (status ?? 'queued');
                          return step && child ? (
                            <button
                              key={id}
                              type="button"
                              className={styles.child}
                              onClick={() => selectExecution(step, child, true)}
                            >
                              <span className={styles.branchName}>{key}</span>
                              <StatusBadge status={pathStatus} />
                              <ChevronRight size={14} />
                            </button>
                          ) : (
                            <div key={id} className={styles.branchPending}>
                              <span className={styles.branchName}>{key}</span>
                              <StatusBadge status={pathStatus} />
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  )}
                  {execution?.kind === 'workflow' && (
                    <ChildRunLinks
                      execution={execution}
                      runIndex={runIndex}
                      states={progress.runStates}
                      onOpen={(child) => openWorkflow(child)}
                    />
                  )}
                  {execution?.kind === 'agent' && (
                    <ToolCallLinks
                      execution={execution}
                      runIndex={runIndex}
                      states={progress.runStates}
                      onSelect={(step, call) =>
                        selectExecution(step, call, true)
                      }
                    />
                  )}
                  {owner?.batchNodeId && owner.id !== run.id && (
                    <Button onClick={() => onOpen(owner.id, execution?.id)}>
                      Open item run
                    </Button>
                  )}
                  {selected && !execution && (
                    <p className={styles.statePanel}>
                      {node?.batchId && !owner
                        ? 'Choose an item above to see its data.'
                        : 'This step has not started.'}
                    </p>
                  )}
                  {execution?.humanInput && owner && (
                    <section
                      className={styles.statePanel}
                      aria-label="Human input"
                    >
                      <p>{execution.humanInput.question}</p>
                      <Button
                        component={Link}
                        to={reviewHref({
                          kind: 'human',
                          runId: owner.id,
                          executionId: execution.id,
                        })}
                      >
                        {execution.externalInput?.acceptedAt
                          ? 'View answer and evidence'
                          : requestActionLabel(
                              'human',
                              undefined,
                              execution.label,
                            )}
                      </Button>
                    </section>
                  )}
                  {waitingForInput && owner && !execution.humanInput && (
                    <section
                      className={styles.statePanel}
                      aria-label="External input status"
                    >
                      {(inputHeld ||
                        Boolean(execution.externalInput?.revision) ||
                        progressLabel !== 'Waiting for external input') && (
                        <p className="hint" role="status">
                          {inputHeld
                            ? 'Acceptance on hold'
                            : execution.externalInput?.revision
                              ? 'Waiting for acceptance'
                              : 'Waiting for external input'}
                          {execution.externalInput?.revision
                            ? ` · Revision ${execution.externalInput.revision} pending`
                            : ''}
                        </p>
                      )}
                      <p className="hint">
                        Waiting since{' '}
                        {new Date(execution.startedAt).toLocaleString()}
                      </p>
                      <CopyButton
                        value={JSON.stringify({
                          runId: owner.id,
                          executionId: execution.id,
                        })}
                      >
                        {({ copied, copy }) => (
                          <Button variant="secondary" onClick={copy}>
                            {copied ? 'Copied' : 'Copy submission target'}
                          </Button>
                        )}
                      </CopyButton>
                    </section>
                  )}
                  {execution?.resumeAt && (
                    <p className={styles.statePanel}>
                      {execution.status === 'waiting'
                        ? 'Resumes at'
                        : 'Scheduled for'}{' '}
                      {new Date(execution.resumeAt).toLocaleString()}
                    </p>
                  )}
                  {execution?.port === 'timeout' && (
                    <p className={styles.statePanel}>
                      Followed Timeout with the original input.
                    </p>
                  )}
                  {(execution?.kind === 'script' ||
                    execution?.kind === 'fetch' ||
                    execution?.kind === 'workflow') &&
                    execution.port === 'failed' && (
                      <p className={styles.statePanel}>
                        Followed Failed with error data.
                      </p>
                    )}
                  {execution?.background && (
                    <section>
                      <h3>Script execution</h3>
                      <div className={styles.statePanel}>
                        <p className="hint">
                          Background Script: {execution.background.state}.
                          Deadline{' '}
                          {new Date(
                            execution.background.deadline,
                          ).toLocaleString()}
                          .
                        </p>
                        {execution.background.progress && (
                          <details>
                            <summary>Script progress</summary>
                            <pre className={styles.errorDetails}>
                              {execution.background.progress}
                            </pre>
                          </details>
                        )}
                      </div>
                    </section>
                  )}
                  {execution?.check && (
                    <section>
                      <h3>Latest check</h3>
                      <div className={styles.statePanel}>
                        <p className="hint">
                          Check {execution.check.count} at{' '}
                          {new Date(execution.check.at).toLocaleString()}
                          {execution.check.error
                            ? ` failed: ${execution.check.error}`
                            : ''}
                        </p>
                        {execution.nextCheckAt && (
                          <p className="hint">
                            Next check{' '}
                            {new Date(execution.nextCheckAt).toLocaleString()}
                          </p>
                        )}
                        {execution.timeoutAt && (
                          <p className="hint">
                            Deadline{' '}
                            {new Date(execution.timeoutAt).toLocaleString()}
                          </p>
                        )}
                        {execution.check.output !== undefined && (
                          <JsonEditor
                            label="Last check output"
                            rows={5}
                            value={execution.check.output}
                          />
                        )}
                      </div>
                    </section>
                  )}
                  {(execution?.kind === 'switch' ||
                    execution?.kind === 'condition') &&
                    execution.port && (
                      <p className={styles.statePanel}>
                        Followed route <strong>{execution.port}</strong>.
                      </p>
                    )}
                  {data.stalls?.items
                    .filter((s) => s.executionId === execution?.id)
                    .map((s) => (
                      <section key={s.id}>
                        <h3>Stalled</h3>
                        <p className={styles.statePanel}>
                          {stallLabels[s.kind]} after{' '}
                          {formatDuration(s.thresholdMs)} of active time.
                          Waiting since {new Date(s.since).toLocaleString()}.
                        </p>
                      </section>
                    ))}
                  {execution &&
                    allWork
                      .filter(
                        (w) =>
                          w.executionId === execution.id && w.maxExecutionMs,
                      )
                      .map((w) => (
                        <p className="hint" key={w.id}>
                          {w.status === 'claimed'
                            ? `Attempt ${w.attempt} active execution limit`
                            : 'Active execution limit per attempt'}
                          : {formatDuration(w.maxExecutionMs!)}. Lease renewal
                          does not extend this limit.
                        </p>
                      ))}
                  {execution?.error && (
                    <details
                      key={execution.id}
                      className={styles.errorPanel}
                      open
                    >
                      <summary>Error details</summary>
                      <pre className={styles.errorDetails}>
                        {execution.error}
                      </pre>
                    </details>
                  )}
                  {execution?.request && (
                    <section>
                      <div className={styles.statePanel}>
                        <JsonEditor
                          label="HTTP request"
                          rows={5}
                          value={execution.request}
                        />
                        {execution.completedAt && (
                          <p className="hint">
                            Duration:{' '}
                            {Date.parse(execution.completedAt) -
                              Date.parse(execution.startedAt)}{' '}
                            ms
                          </p>
                        )}
                      </div>
                    </section>
                  )}
                  {!managedSelection && (execution || !nodeId) && (
                    <StepData
                      execution={execution}
                      input={owner?.input ?? run.input}
                      assignments={selectedWork}
                    />
                  )}
                </div>
              </>
            )}
          </aside>
          <section
            ref={overview}
            hidden={narrow && drill}
            id="run-timeline"
            className={styles.overview}
            onPointerDown={(e) => {
              if (e.target === e.currentTarget) stopFollowing();
            }}
            onWheel={stopFollowing}
            onTouchMove={stopFollowing}
            onKeyDown={(e) => {
              if (
                [
                  'PageUp',
                  'PageDown',
                  'Home',
                  'End',
                  'ArrowUp',
                  'ArrowDown',
                ].includes(e.key)
              )
                stopFollowing();
            }}
          >
            <Tabs.Panel
              value="graph"
              className={`${styles.graph} ${!definition ? styles.unavailableGraph : ''}`}
            >
              {definition ? (
                visited && (
                  <RunGraph
                    key={run.id}
                    definition={definition}
                    progress={graphProgress}
                    selected={nodeId}
                    onSelect={(nodeId) => {
                      if (
                        nodeId === execution?.nodeId &&
                        owner &&
                        graphRepresents(definition, run, nodeId, owner)
                      ) {
                        selectExecution(execution, owner);
                        return;
                      }
                      if (parallelVisit?.nodeId === nodeId) {
                        selectExecution(parallelVisit);
                        return;
                      }
                      const member = definition.nodes.find(
                        (node) => node.id === nodeId,
                      );
                      const items = graphProgress[nodeId]?.items;
                      const branch =
                        items?.find(
                          (item) => item.execution?.id === execution?.id,
                        ) ?? (member?.batchId ? undefined : items?.[0]);
                      select({
                        nodeId,
                        ...(branch
                          ? {
                              runId: branch.run.id,
                              executionId: branch.execution?.id,
                            }
                          : {}),
                      });
                    }}
                  />
                )
              ) : (
                <p className="hint">
                  Published version v{run.version} was removed. Graph inspection
                  and retry are unavailable. Stored results, execution details,
                  events, and child runs remain available.{' '}
                  <Button onClick={() => changeTab('activity')}>
                    View activity
                  </Button>
                </p>
              )}
            </Tabs.Panel>
            <Tabs.Panel value="activity" className={styles.log}>
              <div className={styles.timelineTitle}>
                <h2>Execution timeline</h2>
                {current?.executionId && (
                  <Button variant="ghost" onClick={jumpToCurrent}>
                    Jump to current
                  </Button>
                )}
              </div>
              {!run.executions.length && (
                <p className="hint">No steps recorded yet.</p>
              )}
              {narrow && showResult && !drill && (
                <section className={styles.result}>
                  <h3>Workflow result</h3>
                  <pre>
                    {typeof run.output === 'string'
                      ? run.output
                      : JSON.stringify(run.output, null, 2)}
                  </pre>
                </section>
              )}
              {run.error &&
                !run.executions.some(
                  (execution) => execution.error === run.error,
                ) && (
                  <details>
                    <summary>Run error details</summary>
                    <pre className={styles.errorDetails}>{run.error}</pre>
                  </details>
                )}
              <RunTimeline
                run={run}
                selected={showResult ? undefined : execution?.id}
                graphProgress={graphProgress}
                runIndex={runIndex}
                selectExecution={selectExecution}
                states={progress.runStates}
                undispatchedPaths={data.undispatchedParallelPaths}
              />
              {childWorkflows.length > 0 && (
                <>
                  <h3 className={styles.childTitle}>Child runs</h3>
                  {childWorkflows.map((child) => (
                    <button
                      key={child.id}
                      className={styles.child}
                      onClick={() => openWorkflow(child)}
                    >
                      <span>
                        {child.workflowName}
                        <small>
                          {child.parentMode === 'detached'
                            ? 'Started independently · '
                            : ''}
                          {child.id.slice(0, 8)}
                        </small>
                      </span>
                      <StatusBadge
                        status={progress.runStates[child.id] ?? child.status}
                      />
                      <ArrowUpRight size={14} />
                    </button>
                  ))}
                </>
              )}
              <details className={styles.events}>
                <summary>Run events · {events.length}</summary>
                {events.map((e) => (
                  <div key={e.id}>
                    <time>{new Date(e.at).toLocaleTimeString()}</time>
                    <span>{e.message}</span>
                  </div>
                ))}
              </details>
            </Tabs.Panel>
          </section>
        </div>
      </Tabs>
    </div>
  );
}
