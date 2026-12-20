import type { Run, WorkflowDefinition } from '@interlock/core';
import { CircleAlert, RotateCcw } from 'lucide-react';
import { useRef, useState } from 'react';
import {
  ActionError,
  Alert,
  Button,
  Modal,
  ModalBody,
  ModalFooter,
  Stack,
  Text,
} from '../../design-system';

// Retry resumes the cursor, independently of the inspector's selected visit.
// Attached children resume their own failed/cancelled steps, retaining successes.
function retryWarning(
  run: Run,
  runIndex: ReadonlyMap<string, Run>,
  definition?: WorkflowDefinition,
): { label: string; risk: string; check: string } | undefined {
  const last = run.executions.at(-1);
  const nodeId = run.cursor ?? last?.nodeId;
  const step =
    last?.nodeId === nodeId && last?.status !== 'completed' ? last : undefined;
  const node = definition?.nodes.find((candidate) => candidate.id === nodeId);
  const label = node?.label || step?.label || nodeId;
  // A compatible version can change even a read into a write. The inspector
  // only has the parent's definition after an explicit child version move.
  const mayAdvance =
    run.versionPolicy === 'latest-compatible' &&
    !run.parallelBranch &&
    !run.comparison &&
    !run.toolCall &&
    !step?.childRunIds.length;
  const movedChild =
    !definition && step?.version !== undefined && step.version !== run.version;
  if (mayAdvance || movedChild)
    return {
      label,
      risk: 'A newer workflow version may run a different operation, including a script or a request that changes data.',
      check:
        'Review the published step and check for changes from the previous attempt.',
    };
  switch (node?.kind ?? step?.kind) {
    case 'script':
      return {
        label,
        risk: 'Running the script again could repeat file changes or service calls.',
        check:
          'Check that the previous process stopped and inspect its changes first.',
      };
    case 'fetch': {
      const method =
        node?.kind === 'fetch' ? node.method : step?.request?.method;
      if (method && ['GET', 'HEAD', 'OPTIONS'].includes(method)) return;
      return {
        label,
        risk: `Interlock will send the ${method ?? 'HTTP'} request again. The service may already have made the change.`,
        check: 'Check the destination first to avoid making the change twice.',
      };
    }
    case 'workflow':
    case 'parallel':
    case 'batch':
      for (const id of step?.childRunIds ?? []) {
        const child = runIndex.get(id);
        if (
          child &&
          child.parentMode !== 'detached' &&
          (child.status === 'failed' || child.status === 'cancelled') &&
          retryWarning(child, runIndex)
        )
          return {
            label,
            risk: 'A child run could repeat a script or service request, or perform a different operation on a newer version.',
            check:
              'Check the child runs and their previous changes before retrying.',
          };
      }
  }
}

export function RetryFailedStep({
  run,
  runIndex,
  definition,
  busy,
  retry,
}: {
  run: Run;
  runIndex: ReadonlyMap<string, Run>;
  definition: WorkflowDefinition;
  busy: boolean;
  retry: (
    closeDialog?: () => void,
    onError?: (message: string) => void,
  ) => Promise<void>;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  const warning = retryWarning(run, runIndex, definition);
  const close = () => {
    setConfirming(false);
    setError('');
  };
  return (
    <>
      <Button
        ref={trigger}
        disabled={busy}
        onClick={() => (warning ? setConfirming(true) : void retry())}
      >
        <RotateCcw />
        {busy
          ? 'Requesting retry…'
          : warning
            ? 'Retry failed step…'
            : 'Retry failed step'}
      </Button>
      {confirming && warning && (
        <Modal
          title={`Retry “${warning.label}”?`}
          onClose={close}
          busy={busy}
          returnFocusTo={() => trigger.current}
        >
          <ModalBody>
            <Stack gap="lg">
              <Text>{warning.risk}</Text>
              <Alert color="yellow" icon={<CircleAlert size={18} />}>
                {warning.check}
              </Alert>
              <Text size="sm" c="dimmed">
                {run.workflowName} · v{run.version} ·{' '}
                <code title={run.id}>{run.id.slice(0, 8)}</code>
              </Text>
              <ActionError message={error} />
            </Stack>
          </ModalBody>
          <ModalFooter>
            <Button
              data-autofocus
              variant="ghost"
              disabled={busy}
              onClick={close}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={busy}
              onClick={() => {
                setError('');
                void retry(close, setError);
              }}
            >
              <RotateCcw />
              {busy ? 'Requesting retry…' : 'Retry step'}
            </Button>
          </ModalFooter>
        </Modal>
      )}
    </>
  );
}
