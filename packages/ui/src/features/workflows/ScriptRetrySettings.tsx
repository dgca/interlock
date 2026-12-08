import { NativeSelect, NumberInput, Switch } from '../../design-system';

import type { WorkflowNode } from '@interlock/core';

import { DurationInput } from './DurationInput';

const defaults = {
  maxRetries: 1,
  initialBackoffMs: 1000,
  retryOn: 'recognized' as const,
};

const retryOn = [
  {
    value: 'signal',
    label: 'Only when the Script asks',
    hint: 'Retries exit code 75, or a JSON object with retryable or transient set to true as the whole output or the last error line.',
  },
  {
    value: 'recognized',
    label: 'Recognized transient errors',
    hint: 'Also retries when the last error lines report a network failure, timeout, HTTP 429 or 5xx, or a busy database lock.',
  },
  {
    value: 'any',
    label: 'Any failure',
    hint: 'Also retries an unrecognized failure, and stops when the same exit code and error output repeat.',
  },
];

/**
 * Opt-in automatic retry for a foreground Script. Omitted and maxRetries 0
 * both keep the previous single-attempt behavior.
 */
export function ScriptRetrySettings({
  node,
  onChange,
}: {
  node: Extract<WorkflowNode, { kind: 'script' }>;
  onChange: (patch: Record<string, unknown>) => void;
}) {
  const value = node.transientRetry;
  const enabled = (value?.maxRetries ?? 0) > 0;
  const background = node.executionMode === 'background';
  // A background Script cannot publish with retry on. Keep the switch visible
  // while a raw edit has left both set, so it can be turned off here.
  if (background && !enabled)
    return (
      <p className="hint">
        Automatic retry is available for foreground Scripts only. A background
        Script reconciles an uncertain outcome before it can run again.
      </p>
    );
  const current = {
    ...defaults,
    ...value,
    maxRetries: Math.max(1, value?.maxRetries ?? defaults.maxRetries),
  };
  return (
    <>
      <Switch
        mt="md"
        label="Automatic retry"
        description={
          background
            ? 'Not available with background execution. Turn this off, or turn off Background execution, before publishing.'
            : 'Runs the Script again after a non-zero exit. Engine timeouts, signals, cancellation and invalid results are never retried.'
        }
        checked={enabled}
        onChange={(event) =>
          onChange({
            transientRetry: event.currentTarget.checked
              ? { ...current }
              : undefined,
          })
        }
      />
      {enabled && !background && (
        <>
          <NativeSelect
            mt="md"
            label="Retry when"
            description={
              retryOn.find((option) => option.value === current.retryOn)?.hint
            }
            data={retryOn.map(({ value, label }) => ({ value, label }))}
            value={current.retryOn}
            onChange={(event) =>
              onChange({
                transientRetry: {
                  ...current,
                  retryOn: event.currentTarget.value,
                },
              })
            }
          />
          <NumberInput
            mt="md"
            mb="md"
            label="Maximum retries"
            min={1}
            max={10}
            allowDecimal={false}
            clampBehavior="strict"
            value={current.maxRetries}
            onChange={(maxRetries) => {
              // An empty field while typing keeps the saved value.
              if (typeof maxRetries === 'number' && maxRetries >= 1)
                onChange({ transientRetry: { ...current, maxRetries } });
            }}
          />
          <DurationInput
            label="Initial backoff"
            min={0}
            max={60_000}
            value={current.initialBackoffMs}
            onChange={(initialBackoffMs) =>
              onChange({ transientRetry: { ...current, initialBackoffMs } })
            }
          />
          <p className="hint">
            The delay doubles after each retry, up to 5 minutes. Retries stay in
            one execution and keep its execution ID. INTERLOCK_ATTEMPT increases
            with each launch. Enable this only when repeating the Script is
            safe.
          </p>
        </>
      )}
    </>
  );
}
