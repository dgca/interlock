import { Link } from 'react-router';
import type { RunnerHarness } from '@interlock/core';
import { Badge, NativeSelect } from '../../design-system';
import { paths } from '../../routes/paths';
import {
  runnerHarnessIds,
  runnerHarnessLabel,
  type RunnerClientInfo,
} from './harnessProfiles';
import styles from './Harnesses.module.css';

export function RunnerIdentityDetails({
  client,
}: {
  client: RunnerClientInfo | undefined;
}) {
  const harnesses = client?.harnesses;
  return (
    <>
      <p>Remote runner</p>
      {Boolean(harnesses?.length) && (
        <div className={styles.runnerHarnesses}>
          {harnesses!.map((harness) => (
            <Badge
              key={harness}
              variant="light"
              color="gray"
              size="xs"
              tt="none"
            >
              {runnerHarnessLabel(harness)}
            </Badge>
          ))}
        </div>
      )}
      {client?.root && (
        <p className={styles.runnerRoot}>
          Root: <code>{client.root}</code>
        </p>
      )}
    </>
  );
}

export function RunnerProfileDetails({
  runnerHarness,
  client,
  busy,
  showTokensLink,
  onRunnerHarnessChange,
}: {
  runnerHarness: RunnerHarness | undefined;
  client: RunnerClientInfo | undefined;
  busy: boolean;
  showTokensLink: boolean;
  onRunnerHarnessChange: (value: RunnerHarness | undefined) => void;
}) {
  const reportedHarnesses = client?.harnesses ?? [];
  const baseChoices =
    reportedHarnesses.length > 0 ? reportedHarnesses : runnerHarnessIds;
  const harnessChoices =
    runnerHarness && !baseChoices.includes(runnerHarness)
      ? [...baseChoices, runnerHarness]
      : baseChoices;

  return (
    <div className={styles.runnerDetails}>
      <div className={styles.runnerHarnessField}>
        <NativeSelect
          label="Default harness"
          disabled={busy}
          inputWrapperOrder={['label', 'input', 'description', 'error']}
          description="Local CLI used when this runner executes an Agent step."
          value={runnerHarness ?? '__auto'}
          onChange={(event) =>
            onRunnerHarnessChange(
              event.currentTarget.value === '__auto'
                ? undefined
                : (event.currentTarget.value as RunnerHarness),
            )
          }
          data={[
            { value: '__auto', label: 'Auto (first detected)' },
            ...harnessChoices.map((harness) => ({
              value: harness,
              label: runnerHarnessLabel(harness),
            })),
          ]}
        />
      </div>
      <dl className={styles.runnerMeta}>
        <div className={styles.runnerMetaItem}>
          <dt>Working-directory root</dt>
          <dd>
            {client?.root ? (
              <code>{client.root}</code>
            ) : (
              <span className={styles.runnerMuted}>Not reported yet</span>
            )}
          </dd>
        </div>
        <div className={styles.runnerMetaItem}>
          <dt>Reported harnesses</dt>
          <dd>
            {reportedHarnesses.length > 0 ? (
              <span className={styles.runnerHarnesses}>
                {reportedHarnesses.map((harness) => (
                  <Badge
                    key={harness}
                    variant="light"
                    color="gray"
                    size="sm"
                    tt="none"
                  >
                    {runnerHarnessLabel(harness)}
                  </Badge>
                ))}
              </span>
            ) : (
              <span className={styles.runnerMuted}>None reported yet</span>
            )}
          </dd>
        </div>
        <div className={styles.runnerMetaItem}>
          <dt>Paired token</dt>
          <dd>
            <span>
              Authenticated with a dedicated execute-scoped access token.
            </span>
            {showTokensLink && (
              <>
                {' '}
                <Link className={styles.runnerTokenLink} to={paths.tokens}>
                  Manage access tokens
                </Link>
              </>
            )}
          </dd>
        </div>
      </dl>
    </div>
  );
}
