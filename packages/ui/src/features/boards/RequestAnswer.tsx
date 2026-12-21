import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { ArrowRight, Copy } from 'lucide-react';
import {
  requestKey,
  type HumanResponse,
  type Json,
  type RequestTarget,
} from '@interlock/core';
import {
  ActionError,
  Button,
  Checkbox,
  CopyButton,
  Group,
  Stack,
  Text,
  Textarea,
} from '../../design-system';
import { api, errorMessage } from '../../lib/api';
import {
  refreshQueries,
  trpc,
  useQuery,
  useQueryClient,
} from '../../lib/query';
import { ManagedRequestControls } from '../executors/ManagedExecutionPanel';
import { ModelPicker } from '../executors/ModelPicker';
import { requestActionLabel } from '../runs/runAttention';
import classes from './Boards.module.css';
import { FetchConfirmation } from './FetchRecovery';
import {
  HumanForm,
  type HumanDetail,
  type HumanDraft as Draft,
} from './RequestHumanForm';
type Detail = Awaited<ReturnType<typeof api.requests.get.query>>;
const drafts = new Map<string, Draft>();

export function RequestAnswer({
  detail,
  reload,
  requestHref,
  pageSize,
  onAnswered,
  reviewed,
}: {
  detail: Detail;
  pageSize: number;
  onAnswered: () => void;
  reviewed: boolean;
  reload: () => Promise<{ isError: boolean; data?: Detail }>;
  requestHref: (target: RequestTarget) => string;
}) {
  const queryClient = useQueryClient();
  const siblings = useQuery(
    trpc.requests.list.queryOptions({
      runId: detail.card.id,
      offset: 0,
      limit: pageSize,
    }),
  );
  const currentKey = requestKey(detail.target);
  const next = !siblings.isError
    ? siblings.data?.items.find(
        (item) => requestKey(item.target) !== currentKey,
      )
    : undefined;
  const [draft, setDraft] = useState<Draft>(() => drafts.get(currentKey) ?? {});
  const [model, setModel] = useState<string>();
  const [confirmed, setConfirmed] = useState(false);
  const [recoveryReason, setRecoveryReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [uncertainState, setUncertainState] = useState<Detail['state']>();
  const [error, setError] = useState<{
    state: Detail['state'];
    message: string;
  }>();
  const uncertain = uncertainState === detail.state;
  const lock = useRef(false);
  const changeDraft = (change: Partial<Draft>) => {
    const updated = { ...draft, submission: undefined, ...change };
    drafts.set(currentKey, updated);
    setDraft(updated);
    setError(undefined);
  };
  const verify = async () => {
    const check = await reload();
    setUncertainState(check.isError ? detail.state : undefined);
    return check;
  };
  // Acknowledged decisions stay read-only even if the next GET fails.
  const acknowledge = (record: Detail) => {
    onAnswered();
    queryClient.setQueryData(trpc.requests.get.queryKey(detail.target), record);
  };
  const perform = async (
    mutate: () => Promise<unknown>,
    clearDraft = false,
  ) => {
    if (lock.current || uncertain) return;
    lock.current = true;
    setBusy(true);
    setError(undefined);
    try {
      await mutate();
      if (clearDraft) {
        drafts.delete(currentKey);
        setDraft({});
      }
      await verify();
      void refreshQueries(queryClient);
    } catch (e) {
      const check = await verify();
      if (!check.data || check.data.state === detail.state)
        setError({ state: detail.state, message: errorMessage(e) });
    } finally {
      setBusy(false);
      lock.current = false;
    }
  };
  const release = (target: Extract<RequestTarget, { kind: 'resource' }>) =>
    void perform(() =>
      api.work.resources.mutate({
        action: 'release',
        expectedAttempt: target.attempt,
        confirmStopped: true,
        actor: 'operator',
        ...(target.workId
          ? { workId: target.workId }
          : {
              runId: target.runId,
              executionId: target.executionId,
            }),
      }),
    );
  const respond = (human: HumanDetail, value: Json) => {
    const saved = draft.submission;
    const submission: Extract<HumanResponse, { action: 'answer' }> =
      saved && JSON.stringify(saved.value) === JSON.stringify(value)
        ? saved
        : {
            action: 'answer',
            target: human.target,
            expectedRevision: human.status.revision,
            submissionId: crypto.randomUUID(),
            value,
          };
    changeDraft({ submission });
    void perform(async () => {
      const receipt = await api.requests.answer.mutate({ request: submission });
      const acceptedAt =
        'acceptedAt' in receipt && typeof receipt.acceptedAt === 'string'
          ? receipt.acceptedAt
          : undefined;
      acknowledge({
        ...human,
        value,
        state: acceptedAt ? 'accepted' : 'saved',
        status: {
          ...human.status,
          revision: receipt.revision,
          submittedAt: receipt.submittedAt,
          acceptedAt,
        },
        actions: [],
        source: 'ui',
      });
    }, true);
  };

  const disabled = busy || uncertain;
  const actionable = detail.state === 'open' || detail.state === 'saved';
  const receipt = reviewed
    ? detail.remainingBlocker
    : detail.state === 'cancelled'
      ? 'Request cancelled.'
      : detail.state === 'superseded'
        ? 'This request was replaced.'
        : detail.state === 'resolved'
          ? detail.kind === 'stalled'
            ? 'Investigation cleared.'
            : detail.kind === 'budget'
              ? 'Budget block cleared.'
              : 'Recovery resolved.'
          : undefined;
  const held =
    detail.kind === 'human' &&
    Boolean(detail.status.heldByRunId || detail.status.pauseCount);
  const holding = detail.kind === 'human' ? detail.holding : undefined;
  const unsent = draft.comment || draft.text;
  return (
    <>
      {receipt && !('fetchRecovery' in detail) && (
        <Text role="status" className={classes.receipt}>
          {receipt}
        </Text>
      )}
      {(receipt || reviewed) && unsent && (
        <Stack gap={4}>
          <Group justify="space-between">
            <Text size="sm" fw={600}>
              Your unsent {draft.comment ? 'comment' : 'answer'}
            </Text>
            <CopyButton value={unsent}>
              {({ copied, copy }) => (
                <Button variant="ghost" onClick={copy}>
                  <Copy size={14} />
                  {copied ? 'Copied' : 'Copy'}
                </Button>
              )}
            </CopyButton>
          </Group>
          <Textarea
            aria-label="Unsent draft"
            value={unsent}
            readOnly
            autosize
            maxRows={8}
          />
        </Stack>
      )}
      {(receipt || reviewed) && (detail.replacement || next) && (
        <Stack gap="xs" mt="lg">
          <h3 className={classes.decisionHeading}>
            {detail.replacement ? 'Replacement request' : 'Next request'}
          </h3>
          <Group justify="space-between" className={classes.evidence}>
            {!detail.replacement && next && <strong>{next.label}</strong>}
            <Button
              component={Link}
              to={requestHref(detail.replacement ?? next!.target)}
              variant="primary"
              replace
              preventScrollReset
            >
              <ArrowRight size={16} />
              {detail.replacement
                ? 'Open current request'
                : requestActionLabel(
                    next!.target.kind,
                    next!.reason,
                    next!.label,
                  )}
            </Button>
          </Group>
        </Stack>
      )}
      {detail.kind === 'human' && detail.state === 'saved' && (
        <>
          <Text role="status" className={classes.receipt}>
            {held
              ? 'Answer saved; waiting for hold release.'
              : 'Answer saved. Accept it to continue.'}
          </Text>
          <Group justify="flex-end">
            {holding && (
              <Button
                disabled={disabled}
                onClick={() =>
                  void perform(() =>
                    api.runs.externalInput.mutate({
                      action: 'release',
                      runId: holding.runId,
                      expectedRevision: holding.revision,
                    }),
                  )
                }
              >
                Release acceptance hold
              </Button>
            )}
            <Button
              variant="primary"
              disabled={disabled || held}
              onClick={() =>
                void perform(async () => {
                  const receipt = await api.requests.answer.mutate({
                    request: {
                      action: 'accept',
                      target: detail.target,
                      expectedRevision: detail.status.revision,
                    },
                  });
                  if (
                    'acceptedAt' in receipt &&
                    typeof receipt.acceptedAt === 'string'
                  )
                    acknowledge({
                      ...detail,
                      state: 'accepted',
                      status: {
                        ...detail.status,
                        acceptedAt: receipt.acceptedAt,
                      },
                      actions: [],
                    });
                })
              }
            >
              Accept saved answer
            </Button>
          </Group>
        </>
      )}
      {detail.kind === 'human' && detail.state === 'open' && (
        <HumanForm
          detail={detail}
          draft={draft}
          change={changeDraft}
          disabled={disabled}
          respond={(value) => respond(detail, value)}
        />
      )}
      {detail.state === 'open' &&
        (detail.kind === 'permission' || detail.kind === 'question') &&
        'managedExecutionId' in detail.target && (
          <div className={classes.permissionDecision}>
            {detail.kind === 'permission' && (
              <p>
                Allow once applies only to this request. Workflow permissions
                stay the same.
              </p>
            )}
            <ManagedRequestControls
              request={detail.request}
              focused
              busy={disabled}
              sending={busy}
              onAnswer={(answer) =>
                perform(async () => {
                  await api.executors.manage.mutate({
                    action: 'respond',
                    executionId:
                      'managedExecutionId' in detail.target
                        ? detail.target.managedExecutionId
                        : '',
                    requestId: detail.request.id,
                    answer,
                  });
                  acknowledge({
                    ...detail,
                    state: 'accepted',
                    actions: [],
                    request: { ...detail.request, state: 'answered', answer },
                  });
                })
              }
            />
          </div>
        )}
      {detail.state === 'open' &&
        detail.kind === 'model' &&
        'managedExecutionId' in detail.target && (
          <>
            <ModelPicker
              label="Replacement model"
              defaultLabel="Choose a model"
              value={model}
              onChange={setModel}
              profileId={detail.profileId}
              disabled={disabled}
            />
            <Group justify="flex-end">
              <Button
                variant="primary"
                disabled={disabled || !model}
                onClick={() => {
                  const target = detail.target;
                  if (model && 'managedExecutionId' in target)
                    void perform(() =>
                      api.executors.manage.mutate({
                        action: 'retry_model',
                        executionId: target.managedExecutionId,
                        model,
                      }),
                    );
                }}
              >
                Retry with selected model
              </Button>
            </Group>
          </>
        )}
      {detail.state === 'open' &&
        detail.kind === 'recovery' &&
        'managedExecutionId' in detail.target && (
          <>
            <Checkbox
              checked={confirmed}
              onChange={(event) => setConfirmed(event.currentTarget.checked)}
              label={
                detail.recoveryKind === 'auth'
                  ? `I signed in to ${detail.harnessName ?? 'the harness'} and am ready to continue`
                  : 'I verified that the harness and its commands have stopped'
              }
              disabled={disabled}
            />
            <Group justify="flex-end">
              <Button
                variant="primary"
                disabled={disabled || !confirmed}
                onClick={() => {
                  const target = detail.target;
                  if ('managedExecutionId' in target)
                    void perform(() =>
                      api.executors.manage.mutate({
                        action: 'reconcile',
                        executionId: target.managedExecutionId,
                        confirmStopped: true,
                      }),
                    );
                }}
              >
                {detail.recoveryKind === 'auth'
                  ? 'Continue step'
                  : 'Confirm stopped'}
              </Button>
            </Group>
          </>
        )}
      {detail.state === 'open' && 'fetchRecovery' in detail && (
        <FetchConfirmation
          recovery={detail.fetchRecovery}
          disabled={disabled}
          busy={busy}
          onConfirm={() => release(detail.target)}
        />
      )}
      {detail.state === 'open' &&
        !('fetchRecovery' in detail) &&
        (detail.kind === 'resource' || detail.kind === 'script') && (
          <>
            <Checkbox
              checked={confirmed}
              onChange={(event) => setConfirmed(event.currentTarget.checked)}
              label={
                detail.kind === 'script'
                  ? 'I verified that the supervisor and Script stopped and inspected their effects'
                  : 'I verified that this attempt and its subprocesses have stopped'
              }
              disabled={disabled}
            />
            {detail.kind === 'script' && (
              <Textarea
                label="Reconciliation reason"
                required
                maxLength={1000}
                value={recoveryReason}
                disabled={disabled}
                onChange={(event) =>
                  setRecoveryReason(event.currentTarget.value)
                }
              />
            )}
            <Group justify="flex-end">
              <Button
                variant="primary"
                disabled={
                  disabled ||
                  !confirmed ||
                  (detail.kind === 'script' && !recoveryReason.trim())
                }
                onClick={() => {
                  const target = detail.target;
                  if (target.kind === 'script')
                    void perform(() =>
                      api.runs.script.mutate({
                        action: 'reconcile',
                        runId: target.runId,
                        executionId: target.executionId,
                        stopped: true,
                        reason: recoveryReason,
                      }),
                    );
                  else release(target);
                }}
              >
                Confirm stopped
              </Button>
            </Group>
          </>
        )}
      {detail.kind === 'scriptApproval' && detail.state === 'open' && (
        <Group justify="flex-end">
          <Button
            variant="primary"
            disabled={disabled}
            onClick={() => {
              const { runId, executionId } = detail.target;
              void perform(async () => {
                await api.scripts.approve.mutate({
                  runId,
                  executionId,
                  expectedHash: detail.script.hash,
                });
                acknowledge({ ...detail, state: 'accepted', actions: [] });
              });
            }}
          >
            Approve and run
          </Button>
        </Group>
      )}
      {detail.kind === 'stalled' && detail.state === 'open' && (
        <Text size="sm">
          This step crossed its configured stall threshold. Open the run to
          inspect the current blocker.
        </Text>
      )}
      {error?.state === detail.state && actionable && (
        <ActionError message={error.message} />
      )}
      {uncertain && actionable && (
        <Group>
          <Text size="sm">Check the request state before trying again.</Text>
          <Button onClick={() => void verify()}>Check request</Button>
        </Group>
      )}
    </>
  );
}
