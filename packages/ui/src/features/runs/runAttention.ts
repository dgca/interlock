import type {
  RequestTarget,
  RunAttention,
  RunAttentionReason,
  RunWaiting,
  RunSummary,
} from '@interlock/core';
import { paths } from '../../routes/paths';
export type RunTab = 'active' | 'attention' | 'history';
export const runTab = (value: string | null): RunTab =>
  value === 'history' || value === 'attention' ? value : 'active';
export function attentionText(entry: RunAttention) {
  const labels = {
    approval: 'Approval requested',
    question: 'Answer needed',
    model: 'Choose a model',
    recovery: 'Recovery needed',
    stalled: 'Stalled',
    human: 'Human input needed',
    budget: 'Budget blocked',
  };
  return entry.reasons.map((reason) => labels[reason]).join(' · ');
}

/** Waits whose projected label already names the attention reason. */
export const attentionWait = (run: { waiting?: RunWaiting | null }) =>
  run.waiting?.kind === 'human_request' || run.waiting?.kind === 'budget';

export const waitReasonText: Record<
  NonNullable<RunSummary['waitReason']>,
  string
> = {
  held: 'Assignment on hold',
  agent: 'Waiting for an agent',
  managed: 'Waiting for a harness',
  claimed: 'Agent working',
  external_input: 'External input needed',
  external_review: 'Review external input',
  timer: 'Waiting for a timer',
  child: 'Waiting for a child run',
};

export function requestActionLabel(
  kind: RequestTarget['kind'] | RunAttentionReason | undefined,
  reason?: RunAttentionReason,
  label?: string,
) {
  if (kind === 'script' && reason === 'approval') {
    if (label?.startsWith('Approve permission policy'))
      return 'Review permissions';
    if (label === 'Approve workspace hook') return 'Review hook';
    return label ? 'Review script' : 'Review request';
  }
  if (kind === 'human' && label === 'Approve the plan') return 'Review plan';
  if (kind === 'permission' && label?.endsWith('requests a command'))
    return 'Review command';
  switch (kind) {
    case 'question':
      return label ? 'Answer question' : 'Review request';
    case 'budget':
      return 'Review budget';
    case 'launcher':
      return 'Review launcher';
    case 'model':
      return 'Choose a model';
    case 'recovery':
    case 'resource':
    case 'script':
      return 'Review recovery';
    case 'stalled':
      return 'Resolve stall';
    default:
      return 'Review request';
  }
}

export function runReviewLink(
  run: {
    request?: RequestTarget;
    openRequests?: { label: string }[];
    requestReason?: RunAttentionReason;
    attention?: RunAttention;
  },
  runHref: (id: string, executionId?: string) => string,
  returnTo: string,
) {
  if (run.request)
    return {
      href: paths.request(run.request, returnTo),
      label: requestActionLabel(
        run.request.kind,
        run.requestReason ?? run.attention?.reasons[0],
        run.openRequests?.[0]?.label,
      ),
    };
  if (run.attention)
    return {
      href: runHref(
        run.attention.target.runId,
        run.attention.target.executionId,
      ),
      label: requestActionLabel(run.attention.reasons[0]),
    };
}
