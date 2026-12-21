import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import type { ExecutorModels, ExecutorProfile } from '@interlock/core';
import { Button, NumberInput, TextInput } from '../../design-system';
import { paths } from '../../routes/paths';
import {
  harnessLabel,
  isRunnerProfile,
  runnerClientInfo,
  type HarnessProfile,
} from './harnessProfiles';
import { modelChange } from './HarnessChoices';
import { RunnerProfileDetails } from './RunnerProfileDetails';
import styles from './Harnesses.module.css';

export function HarnessAdvanced({
  profile,
  catalog,
  busy,
  manual,
  showTokensLink,
  close,
  save,
  error,
}: {
  profile: HarnessProfile;
  catalog?: ExecutorModels;
  busy: boolean;
  manual: boolean;
  showTokensLink: boolean;
  close: () => void;
  save: (draft: ExecutorProfile) => void;
  error: ReactNode;
}) {
  const [draft, setDraft] = useState<ExecutorProfile>(profile);
  const native = profile.harness !== 'custom';
  const model = draft.model?.trim() || undefined;
  const selection = modelChange(
    profile,
    model,
    draft.command === profile.command && draft.cwd === profile.cwd
      ? catalog
      : undefined,
  );
  const changed =
    model !== profile.model ||
    draft.command !== profile.command ||
    draft.cwd !== profile.cwd ||
    draft.concurrency !== profile.concurrency ||
    draft.runnerHarness !== profile.runnerHarness;
  const errorRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [error]);
  return (
    <form
      aria-label={`Advanced settings for ${harnessLabel(profile)}`}
      className={styles.configuration}
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy && changed) save({ ...draft, ...selection, model });
      }}
    >
      <strong>Advanced settings</strong>
      {native && (
        <>
          <TextInput
            label="Executable path"
            maxLength={4096}
            disabled={busy}
            description={
              profile.detection.version
                ? `Detected version: ${profile.detection.version}`
                : undefined
            }
            placeholder={profile.detection.command ?? 'Auto-detect from PATH'}
            value={draft.command ?? ''}
            onChange={(e) =>
              setDraft({
                ...draft,
                command: e.currentTarget.value || undefined,
              })
            }
          />
          <TextInput
            label="Working directory"
            maxLength={4096}
            disabled={busy}
            placeholder="Use Interlock’s working directory"
            value={draft.cwd ?? ''}
            onChange={(e) =>
              setDraft({ ...draft, cwd: e.currentTarget.value || undefined })
            }
          />
          <NumberInput
            label="Concurrent assignments"
            description="The shared limit still applies."
            placeholder="No profile limit"
            inputWrapperOrder={['label', 'input', 'description', 'error']}
            disabled={busy}
            min={1}
            max={Number.MAX_SAFE_INTEGER}
            allowDecimal={false}
            value={draft.concurrency ?? ''}
            onChange={(value) =>
              setDraft({
                ...draft,
                concurrency: value === '' ? undefined : Number(value),
              })
            }
          />
        </>
      )}
      <TextInput
        label="Custom model ID"
        data-autofocus={manual || undefined}
        maxLength={200}
        inputWrapperOrder={['label', 'input', 'description', 'error']}
        description={
          model !== profile.model && profile.effort && !selection.effort
            ? 'Changing the model resets effort to Default.'
            : 'Use a model missing from the list.'
        }
        disabled={busy}
        placeholder="Optional"
        value={draft.model ?? ''}
        onChange={(e) =>
          setDraft({ ...draft, model: e.currentTarget.value || undefined })
        }
      />
      {isRunnerProfile(profile) ? (
        <RunnerProfileDetails
          runnerHarness={draft.runnerHarness}
          client={runnerClientInfo(profile)}
          busy={busy}
          showTokensLink={showTokensLink}
          onRunnerHarnessChange={(runnerHarness) =>
            setDraft({ ...draft, runnerHarness })
          }
        />
      ) : (
        !native &&
        (busy || changed ? (
          <Button disabled>Edit integration</Button>
        ) : (
          <Button component={Link} to={paths.integration(profile.id)}>
            Edit integration
          </Button>
        ))
      )}
      <div className={styles.configId}>
        Configuration ID <code>{profile.id}</code>
      </div>
      {error && <div ref={errorRef}>{error}</div>}
      <div className={styles.formActions}>
        <Button variant="ghost" disabled={busy} onClick={close}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={busy || !changed}>
          Save
        </Button>
      </div>
    </form>
  );
}
