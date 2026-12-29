import { useSettingsQuitSave } from '../../lib/settingsQuit';
import { useEffect, useState } from 'react';
import { SettingsSaveRow } from '../../components/SettingsSaveRow';
import {
  Button,
  NativeSelect,
  NumberInput,
  Alert,
  Group,
  Text,
  ActionError,
} from '../../design-system';
import { api, errorMessage } from '../../lib/api';
import { useQuery, trpc, useQueryClient } from '../../lib/query';
import styles from './RetentionSettings.module.css';

export function FolderRetention({
  onDirty,
}: {
  onDirty: (dirty: boolean) => void;
}) {
  const client = useQueryClient();
  const options = trpc.runs.folderSettings.queryOptions();
  const query = useQuery(options);
  const [draft, setDraft] = useState<{
    revision: number;
    timed: boolean;
    days: string | number;
  }>();
  const [busy, setBusy] = useState(false);
  useSettingsQuitSave(busy);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const current = query.data;
  const value = draft ?? {
    revision: current?.revision ?? 0,
    timed: current?.days != null,
    days: current?.days ?? 30,
  };
  const days = value.timed ? Number(value.days) : null;
  const dirty = !!current && days !== current.days;
  useEffect(() => onDirty(dirty), [onDirty, dirty]);
  const valid =
    days === null ||
    (!!current?.available &&
      Number.isInteger(days) &&
      days >= 1 &&
      days <= 36500);
  function edit(changes: Partial<typeof value>) {
    setDraft({ ...value, ...changes });
    setSaved(false);
  }
  async function save(preserve?: NonNullable<typeof current>['pending']) {
    if ((!dirty && !preserve) || !valid || busy) return;
    setBusy(true);
    setError('');
    try {
      const next = await api.runs.configureFolders.mutate({
        expectedRevision: value.revision,
        preserve: preserve ?? undefined,
        days,
        ...(days !== null ? { acknowledgeDeletion: true as const } : {}),
      });
      await client.cancelQueries({ queryKey: options.queryKey });
      client.setQueryData(options.queryKey, next);
      setSaved(true);
      setDraft(undefined);
    } catch (e) {
      setError(errorMessage(e));
      await query.refetch();
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <p className={styles.intro}>
        Applies to all workflows. Deleting history or removing a Git worktree
        keeps the run folder.
      </p>
      {current && (
        <fieldset disabled={busy} className={styles.fields}>
          <NativeSelect
            label="Run folders"
            value={value.timed ? 'timed' : 'keep'}
            onChange={(e) => edit({ timed: e.currentTarget.value === 'timed' })}
            data={[
              { value: 'keep', label: 'Keep folders' },
              {
                value: 'timed',
                label: 'Delete after a set time',
                disabled: !current.available,
              },
            ]}
          />
          {value.timed && (
            <>
              <NumberInput
                label="Days after a run finishes"
                disabled={!current.available}
                min={1}
                max={36500}
                clampBehavior="none"
                allowDecimal={false}
                value={value.days}
                onChange={(days) => edit({ days })}
              />
              <Alert color="orange">
                Saving can permanently delete older eligible folders and their
                contents. Interlock protects folders still in use.
              </Alert>
            </>
          )}
          {current.reason && (
            <Alert color="orange">
              {current.reason}{' '}
              {current.suspended ? 'Scheduled cleanup is suspended.' : ''}
            </Alert>
          )}
          {current.pending && (
            <Alert color="orange" title="Run folder cleanup incomplete">
              <Text style={{ overflowWrap: 'anywhere' }}>
                Run {current.pending.runId}
              </Text>
              {current.days !== null ? (
                <>
                  Cleanup will retry when possible. Save Keep folders to pause
                  cleanup and see recovery options.
                </>
              ) : (
                <>
                  <Text>
                    Leave any remaining files in place and stop tracking this
                    cleanup. Retrying the run requires a new empty folder.
                  </Text>
                  <Group mt="xs" p={4}>
                    <Button
                      disabled={dirty || busy}
                      onClick={() => void save(current.pending)}
                    >
                      Keep remaining files
                    </Button>
                  </Group>
                </>
              )}
            </Alert>
          )}
          <ActionError message={current.lastError ?? ''} />
          <SettingsSaveRow>
            {saved && <Text role="status">Saved</Text>}
            <Button
              variant="primary"
              disabled={!valid || !dirty || busy}
              onClick={() => void save()}
            >
              Save
            </Button>
          </SettingsSaveRow>
        </fieldset>
      )}
      <ActionError
        message={error || (query.error ? errorMessage(query.error) : '')}
      />
      {(error || query.error) && (
        <Button
          onClick={() =>
            void query.refetch().then((result) => {
              if (!result.error) {
                setDraft(undefined);
                setError('');
              }
            })
          }
        >
          Reload
        </Button>
      )}
    </>
  );
}
