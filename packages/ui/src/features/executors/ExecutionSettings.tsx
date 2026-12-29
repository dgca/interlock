import { useSettingsQuitSave } from '../../lib/settingsQuit';
import { FolderRetention } from '../runs/FolderRetention';
import {
  NativeSelect,
  NumberInput,
  Skeleton,
  VisuallyHidden,
  Button,
  workspacePage,
} from '../../design-system';

import { StallSettings } from './StallSettings';
import { RetentionSettings } from '../runs/RetentionSettings';
import { ScriptApprovalSettings } from './ScriptApprovalSettings';
import { DefaultPermissionsSettings } from './DefaultPermissions';
import { useEffect, useId, useLayoutEffect, useState } from 'react';

import { executorSettingsSchema } from '@interlock/core';

import { api, errorMessage } from '../../lib/api';
import { trpc, useQuery, useQueryClient } from '../../lib/query';
import { SettingsSaveRow } from '../../components/SettingsSaveRow';
import styles from './Harnesses.module.css';

export function ExecutionSettings({
  onDirty,
}: {
  onDirty?: (dirty: boolean) => void;
}) {
  const inputId = useId();
  const [stallDirty, setStallDirty] = useState(false);
  const [folderDirty, setFolderDirty] = useState(false);
  const [retentionDirty, setRetentionDirty] = useState(false);
  const [approvalDirty, setApprovalDirty] = useState(false);
  const [permissionsDirty, setPermissionsDirty] = useState(false);
  const queryClient = useQueryClient();
  const settingsQuery = useQuery(trpc.executors.settings.queryOptions());
  const [settings, setSettings] = useState(settingsQuery.data);
  const [value, setValue] = useState<string | number>(
    settingsQuery.data?.concurrency ?? 3,
  );
  const [mode, setMode] = useState(
    settingsQuery.data?.concurrency === null ? 'unlimited' : 'limited',
  );
  const [busy, setBusy] = useState(false);
  useSettingsQuitSave(busy);
  const [loading, setLoading] = useState(false);
  const [actionError, setError] = useState('');
  const error =
    actionError ||
    (settingsQuery.error ? errorMessage(settingsQuery.error) : '');
  const [saved, setSaved] = useState(false);
  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const { data: next } = await settingsQuery.refetch({
        throwOnError: true,
      });
      if (!next) return;
      setSettings(next);
      setMode(next.concurrency === null ? 'unlimited' : 'limited');
      setValue(next.concurrency ?? 3);
      setSaved(false);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  };
  const valid =
    mode === 'unlimited' ||
    (typeof value === 'number' && Number.isSafeInteger(value) && value >= 1);
  const concurrency = mode === 'unlimited' ? null : value;
  const dirty = !!settings && concurrency !== settings.concurrency;
  useEffect(() => {
    const next = settingsQuery.data;
    if (!next || dirty || busy) return;
    setSettings(next);
    setMode(next.concurrency === null ? 'unlimited' : 'limited');
    setValue(next.concurrency ?? 3);
  }, [settingsQuery.data, dirty, busy]);
  useLayoutEffect(
    () =>
      onDirty?.(
        dirty ||
          stallDirty ||
          retentionDirty ||
          folderDirty ||
          approvalDirty ||
          permissionsDirty,
      ),
    [
      dirty,
      stallDirty,
      retentionDirty,
      folderDirty,
      approvalDirty,
      permissionsDirty,
      onDirty,
    ],
  );
  useLayoutEffect(() => () => onDirty?.(false), [onDirty]);
  return (
    <>
      <section
        id="default-permissions"
        className={`${workspacePage.card} ${styles.sharedSettings}`}
      >
        <DefaultPermissionsSettings onDirty={setPermissionsDirty} />
      </section>
      <section
        id="concurrency"
        className={`${workspacePage.card} ${styles.sharedSettings}`}
        aria-label="Shared execution settings"
      >
        {settings ? (
          <form
            className={styles.sharedForm}
            onSubmit={async (e) => {
              e.preventDefault();
              if (
                !valid ||
                busy ||
                loading ||
                concurrency === settings.concurrency
              )
                return;
              setBusy(true);
              setError('');
              try {
                const next = executorSettingsSchema.parse(
                  await api.executors.manage.mutate({
                    action: 'save_settings',
                    concurrency: concurrency === null ? null : Number(value),
                    expectedRevision: settings.revision,
                  }),
                );
                await queryClient.cancelQueries(
                  trpc.executors.settings.queryFilter(),
                );
                queryClient.setQueryData(
                  trpc.executors.settings.queryKey(),
                  next,
                );
                setSettings(next);
                setMode(next.concurrency === null ? 'unlimited' : 'limited');
                setValue(next.concurrency ?? 3);
                setSaved(true);
              } catch (e) {
                setError(errorMessage(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            <div className={styles.sharedCopy}>
              <h3 id={`${inputId}-label`} className={styles.sharedLabel}>
                Concurrent assignments
              </h3>
              <p>
                {mode === 'unlimited'
                  ? 'Start every ready assignment. Workflow requirements and resource coordination still apply.'
                  : 'Maximum Agent assignments Interlock runs at once across all harnesses and workflows. Additional assignments wait.'}
              </p>
              <p className={styles.sharedNote}>
                Changing the limit does not stop running assignments.
              </p>
            </div>
            <div className={styles.sharedControls}>
              <NativeSelect
                aria-label="Assignment limit mode"
                className={styles.limitMode}
                value={mode}
                disabled={busy || loading}
                onChange={(event) => {
                  setMode(event.currentTarget.value);
                  setSaved(false);
                }}
                data={[
                  { value: 'limited', label: 'Limit to' },
                  { value: 'unlimited', label: 'Unlimited' },
                ]}
              />
              {mode === 'limited' && (
                <NumberInput
                  id={inputId}
                  aria-labelledby={`${inputId}-label`}
                  min={1}
                  allowDecimal={false}
                  allowNegative={false}
                  value={value}
                  onChange={(value) => {
                    setValue(value);
                    setSaved(false);
                  }}
                  disabled={busy || loading}
                  className={styles.limitInput}
                />
              )}
            </div>
            <SettingsSaveRow>
              <Button
                type="submit"
                variant="primary"
                disabled={
                  !valid ||
                  busy ||
                  loading ||
                  concurrency === settings.concurrency
                }
              >
                {busy
                  ? 'Saving…'
                  : loading
                    ? 'Loading…'
                    : saved
                      ? 'Saved'
                      : 'Save'}
              </Button>
              <VisuallyHidden role="status">
                {saved ? 'Concurrent assignment limit saved.' : ''}
              </VisuallyHidden>
            </SettingsSaveRow>
          </form>
        ) : !error ? (
          <Skeleton
            height={80}
            aria-label="Loading shared execution settings"
          />
        ) : null}
        {error && (
          <div className={styles.sharedError}>
            <p role="alert" className={styles.error}>
              {error}
            </p>
            <Button variant="ghost" onClick={() => void load()}>
              Reload settings
            </Button>
          </div>
        )}
      </section>
      <div id="stall-settings" className={workspacePage.card}>
        <h3 className={styles.settingsHeading}>Stall detection</h3>
        <StallSettings showHeading={false} onDirty={setStallDirty} />
      </div>
      <section id="history-retention" className={workspacePage.card}>
        <h3 className={styles.settingsHeading}>History retention</h3>
        <RetentionSettings
          showHeading={false}
          executionCard
          onDirty={setRetentionDirty}
        />
      </section>
      <section id="folder-retention" className={workspacePage.card}>
        <h3 className={styles.settingsHeading}>Run folder retention</h3>
        <FolderRetention onDirty={setFolderDirty} />
      </section>
      <section
        id="script-approval"
        className={`${workspacePage.card} ${styles.sharedSettings}`}
      >
        <ScriptApprovalSettings onDirty={setApprovalDirty} />
      </section>
    </>
  );
}
