import {
  Badge,
  NativeSelect,
  NumberInput,
  Switch,
  TextInput,
  Button,
  EmptyState,
  ActionError,
  PageHeader,
  workspacePage,
} from '../../design-system';

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { Link, useLocation } from 'react-router';

import {
  ChevronDown,
  ChevronUp,
  RefreshCw,
  Terminal,
  Cpu,
  Laptop,
  Plus,
} from 'lucide-react';
import { executorProfileSchema, type ExecutorProfile } from '@interlock/core';

import { useDraftDismissal } from '../../lib/useDraftDismissal';
import { useEditorDraft } from '../../lib/useEditorDraft';
import { api, errorMessage } from '../../lib/api';
import { isHostedMode } from '../../lib/apiToken';
import { useHostedPrincipal } from '../../lib/auth';
import { trpc, useQuery, useQueryClient } from '../../lib/query';

import { ListTable, ListTableRow } from '../../components/ListTable/ListTable';
import {
  WorkspaceReadWarning,
  workspaceRead,
} from '../../components/WorkspaceReads';
import { HarnessRowsSkeleton, harnessTable } from './HarnessListSkeleton';
import styles from './Harnesses.module.css';
import {
  permissionDescriptions,
  defaultOptionLabel,
  knownPermissions,
  permissionOptions,
} from './permissions';
import { FirstEnableDialog } from './DefaultPermissions';
import { ModelSettings } from './ModelSettings';
import { ExecutionSettings } from './ExecutionSettings';
import { paths } from '../../routes/paths';
import { AgentPresets } from './AgentPresets';
import {
  harnessLabel,
  integrationReturnFocusId,
  isPrimaryHarness,
  isRunnerProfile,
  runnerClientInfo,
  runnerHarnessLabel,
} from './harnessProfiles';
import { PendingRunnerPairings } from './PendingRunnerPairings';
import {
  RunnerIdentityDetails,
  RunnerProfileDetails,
} from './RunnerProfileDetails';
import { PageTabs } from '../../components/PageLayout/PageLayout';
import { aiSettingsTab, aiSettingsTabs } from './aiSettingsNavigation';

const harnessSetup: Record<string, string> = {
  'claude-code': 'https://code.claude.com/docs/en/setup',
  codex: 'https://developers.openai.com/codex/cli/',
  pi: 'https://pi.dev/',
  custom: 'https://docs.interlock.dev/managed-executors',
};
type Profile = Awaited<ReturnType<typeof api.executors.profiles.query>>[number];
type Settings = Awaited<ReturnType<typeof api.executors.settings.query>>;

type DirtySetting = (id: string, dirty: boolean) => void;

export function Harnesses({
  onDirty,
  hosted = isHostedMode,
}: {
  onDirty?: (dirty: boolean) => void;
  hosted?: boolean;
}) {
  const location = useLocation();
  const restoredFocus = useRef<string>(undefined);
  const activeTab = aiSettingsTab(location);
  const tabItems = aiSettingsTabs.map((tab) => {
    const search = new URLSearchParams(location.search);
    search.set('tab', tab.value);
    return { ...tab, to: `${location.pathname}?${search}` };
  });
  const [dirtySettings, setDirtySettings] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const trackDirty = useCallback<DirtySetting>((id, dirty) => {
    setDirtySettings((current) => {
      if (current.has(id) === dirty) return current;
      const next = new Set(current);
      if (dirty) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);
  const dirty = dirtySettings.size > 0;
  const { busy: saving, beginSave, finishSave } = useEditorDraft(dirty);
  useEffect(() => onDirty?.(dirty), [dirty, onDirty]);
  useEffect(() => () => onDirty?.(false), [onDirty]);
  const limitDirty = useCallback(
    (dirty: boolean) => trackDirty('limit', dirty),
    [trackDirty],
  );
  const principal = useHostedPrincipal();
  const canManageRunners = !principal || principal.scope === 'admin';
  const request = useRef(0);
  const queryClient = useQueryClient();
  const profilesQuery = useQuery(trpc.executors.profiles.queryOptions());
  const profiles = profilesQuery.data;
  const settingsQuery = useQuery(trpc.executors.settings.queryOptions());
  const settings = settingsQuery.data;
  const connectionQuery = useQuery({
    ...trpc.connection.queryOptions(),
    enabled: false,
  });
  const showTokensLink =
    canManageRunners && (hosted || Boolean(connectionQuery.data?.requireToken));
  const harnesses = profiles
    ?.filter(
      (profile) => !hosted || profile.harness === 'custom' || profile.enabled,
    )
    .sort(
      (a, b) =>
        Number(b.detection.status === 'detected') -
          Number(a.detection.status === 'detected') ||
        Number(isPrimaryHarness(b)) - Number(isPrimaryHarness(a)) ||
        harnessLabel(a).localeCompare(harnessLabel(b), undefined, {
          sensitivity: 'base',
        }) ||
        a.id.localeCompare(b.id),
    );
  const [checkError, setCheckError] = useState('');
  const read = workspaceRead('harnesses', profilesQuery);
  // Enabling needs the shared default to know whether to ask first.
  const settingsRead = workspaceRead('execution settings', settingsQuery);
  const [checking, setChecking] = useState(false);

  const refresh = async (check = false) => {
    const current = ++request.current;
    setCheckError('');
    setChecking(true);
    try {
      if (check)
        await api.executors.manage.mutate({ action: 'list', refresh: true });
      const result = await profilesQuery.refetch({ cancelRefetch: false });
      return result.isSuccess ? result.data : undefined;
    } catch (e) {
      if (request.current === current) setCheckError(errorMessage(e));
    } finally {
      if (request.current === current) setChecking(false);
    }
  };
  const saveProfile = async (value: ExecutorProfile) => {
    if (!beginSave()) return;
    try {
      const { revision, ...fields } = executorProfileSchema.parse(value);
      const saved = executorProfileSchema.parse(
        await api.executors.manage.mutate({
          action: 'save',
          profile: { ...fields, expectedRevision: revision },
        }),
      );
      // The row still owns its draft. Other rows can also have unsaved edits.
      if (!finishSave(false)) return;
      const filter = trpc.executors.profiles.queryFilter();
      void queryClient.cancelQueries(filter);
      queryClient.setQueryData(trpc.executors.profiles.queryKey(), (profiles) =>
        profiles?.map((profile) =>
          profile.id === saved.id && profile.revision < saved.revision
            ? { ...saved, detection: profile.detection }
            : profile,
        ),
      );
      void profilesQuery.refetch({ cancelRefetch: false });
      return saved;
    } catch (reason) {
      if (finishSave(false)) throw reason;
    }
  };
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const target = document.getElementById(location.hash.slice(1));
      target?.scrollIntoView({ block: 'start' });
    });
    return () => cancelAnimationFrame(frame);
  }, [location]);
  useEffect(() => {
    const target = location.state?.focusHarnessControl;
    if (typeof target !== 'string' || restoredFocus.current === location.key)
      return;
    const frame = requestAnimationFrame(() => {
      const control = document.getElementById(target);
      if (control) {
        control.focus();
        restoredFocus.current = location.key;
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [location, profiles]);
  return (
    <section className={`${workspacePage.page} ${styles.aiPage}`}>
      <PageHeader title="AI Settings" />
      <PageTabs
        label="AI settings sections"
        items={tabItems}
        value={activeTab}
      />
      <div className={`${workspacePage.content} ${styles.aiContent}`}>
        <WorkspaceReadWarning
          reads={activeTab === 'harnesses' ? [read, settingsRead] : [read]}
          inline
          showDetails
        />
        {activeTab === 'harnesses' && (
          <section
            id="harnesses"
            className={styles.aiSection}
            aria-labelledby="harnesses-title"
          >
            <div className={styles.sectionHeading}>
              <h2 id="harnesses-title">Harnesses</h2>
              <div className={styles.sectionActions}>
                <>
                  {!hosted && (
                    <Button
                      aria-label="Check installations"
                      title="Check installations"
                      disabled={checking}
                      onClick={() => void refresh(true)}
                    >
                      <RefreshCw size={14} />
                      Check installations
                    </Button>
                  )}
                  <Button
                    id={integrationReturnFocusId()}
                    component={Link}
                    to={paths.integrationNew}
                    variant="primary"
                  >
                    <Plus size={14} />
                    Add integration
                  </Button>
                </>
              </div>
            </div>
            {checkError && (
              <ActionError
                message={`Could not check installations. ${checkError}`}
              />
            )}
            {canManageRunners && <PendingRunnerPairings />}
            {!profiles ? (
              !read.error && <HarnessRowsSkeleton />
            ) : harnesses?.length ? (
              <ListTable {...harnessTable} label="Harnesses">
                {harnesses.map((p) => (
                  <ProfileRow
                    key={p.id}
                    profile={p}
                    settings={settings}
                    refresh={refresh}
                    saveProfile={saveProfile}
                    saving={saving}
                    onDirty={trackDirty}
                    showTokensLink={showTokensLink}
                  />
                ))}
              </ListTable>
            ) : (
              <EmptyState
                title={
                  hosted ? 'No integrations configured' : 'No harnesses yet'
                }
                description={
                  hosted
                    ? 'Hosted instances run agents through MCP connections or custom pull and HTTP integrations. Pair a remote runner with interlock runner pair <url>.'
                    : undefined
                }
              >
                <Button
                  component={Link}
                  to={paths.integrationNew}
                  variant="secondary"
                >
                  Add integration
                </Button>
              </EmptyState>
            )}
            {!hosted && (
              <div className={styles.bottom}>
                <p>
                  Installation checks make no model calls. Authentication is
                  checked when the harness runs.
                </p>
              </div>
            )}
          </section>
        )}
        {activeTab === 'model-aliases' && <AgentPresets profiles={profiles} />}
        {activeTab === 'execution' && (
          <section
            id="execution-settings"
            className={styles.aiSection}
            aria-labelledby="execution-settings-title"
          >
            <div className={styles.sectionHeading}>
              <h2 id="execution-settings-title">Execution settings</h2>
            </div>
            <div className={styles.settings}>
              <ExecutionSettings onDirty={limitDirty} />
            </div>
          </section>
        )}
      </div>
    </section>
  );
}
function configuration(profile: Profile): ExecutorProfile {
  const { detection: _detection, ...fields } = profile;
  return fields;
}
function ProfileRow({
  profile,
  settings,
  refresh,
  saveProfile,
  saving,
  onDirty,
  showTokensLink,
}: {
  profile: Profile;
  settings: Settings | undefined;
  onDirty: DirtySetting;
  refresh: () => Promise<Profile[] | undefined>;
  saveProfile: (value: ExecutorProfile) => Promise<ExecutorProfile | undefined>;
  saving: boolean;
  showTokensLink: boolean;
}) {
  const editorId = useId();
  const headerId = `${editorId}-harness`;
  const defaultsTrigger = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const [open, setOpen] = useState(false),
    [draft, setDraft] = useState<ExecutorProfile>(() => configuration(profile)),
    [baseline, setBaseline] = useState<ExecutorProfile>(() =>
      configuration(profile),
    ),
    [writing, setWriting] = useState(false),
    [reloading, setReloading] = useState(false),
    [error, setError] = useState(''),
    [asking, setAsking] = useState(false);
  const busy = writing || reloading || saving;
  const effective =
    draft.permissions ?? knownPermissions(undefined, settings)?.permissions;
  useEffect(() => {
    if (wasOpen.current && !open) defaultsTrigger.current?.focus();
    wasOpen.current = open;
  }, [open]);
  const changed =
    JSON.stringify({ ...draft, revision: 0 }) !==
    JSON.stringify({ ...baseline, revision: 0 });
  useEffect(() => {
    if (open && changed) return;
    const next = configuration(profile);
    setDraft(next);
    setBaseline(next);
  }, [profile, open, changed]);
  const dirty = open && changed;
  const dirtyId = 'profile:' + profile.id;
  useEffect(() => onDirty(dirtyId, dirty), [onDirty, dirtyId, dirty]);
  useEffect(() => () => onDirty(dirtyId, false), [onDirty, dirtyId]);
  const dismissal = useDraftDismissal(dirty, busy, () => {
    setDraft(configuration(profile));
    setBaseline(configuration(profile));
    setOpen(false);
    setError('');
  });
  const reload = async () => {
    setReloading(true);
    try {
      const latest = await refresh();
      const current = latest?.find((p) => p.id === profile.id);
      if (current) {
        setDraft(configuration(current));
        setBaseline(configuration(current));
        setError('');
      }
    } finally {
      setReloading(false);
    }
  };
  const reloadDismissal = useDraftDismissal(dirty, busy, () => void reload());
  const onEditorKeyDown = (event: KeyboardEvent) => {
    const target = event.target;
    if (
      event.key !== 'Escape' ||
      event.defaultPrevented ||
      !(target instanceof HTMLElement) ||
      !event.currentTarget.contains(target) ||
      target.closest('[aria-haspopup][aria-expanded="true"]')
    )
      return;
    event.preventDefault();
    dismissal.dismiss();
  };
  const save = async (value: ExecutorProfile) => {
    if (busy) return;
    setWriting(true);
    setError('');
    try {
      const saved = await saveProfile(value);
      if (saved) {
        setDraft(saved);
        setBaseline(saved);
        setOpen(false);
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setWriting(false);
    }
  };
  const label = harnessLabel(profile);
  const detected = profile.detection.status === 'detected';
  const isRunner = isRunnerProfile(profile);
  const client = isRunner ? runnerClientInfo(profile) : undefined;
  return (
    <>
      <ListTableRow headerId={headerId}>
        <div className={styles.profileIdentity}>
          {isRunner ? (
            <Laptop size={21} className={styles.runnerIcon} />
          ) : profile.harness === 'custom' ? (
            <Cpu size={21} className={styles.customIcon} />
          ) : (
            <Terminal size={21} className={styles.icon} />
          )}
          <div className={styles.identity}>
            <strong>{label}</strong>
            {isRunner ? (
              <RunnerIdentityDetails client={client} />
            ) : (
              <p>
                {profile.harness === 'custom'
                  ? `Custom integration · ${profile.mode === 'launcher' ? 'Delegated launcher' : 'Direct turn'}${profile.transport === 'http' ? ' over HTTP' : profile.transport === 'pull' ? ' polled by a client' : ' over subprocess'}`
                  : isPrimaryHarness(profile)
                    ? 'Local executable'
                    : [
                        `${runnerHarnessLabel(profile.harness)} profile`,
                        profile.id,
                        profile.model,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
              </p>
            )}
          </div>
        </div>
        <span className={styles.installation}>
          {isRunner ? (
            <Badge
              variant="light"
              color={detected ? 'green' : 'gray'}
              tt="none"
            >
              {detected ? 'Online' : 'Offline'}
            </Badge>
          ) : (
            <Badge variant="light" color={detected ? 'blue' : 'gray'} tt="none">
              {detected
                ? profile.harness === 'custom'
                  ? 'Configured'
                  : 'Detected'
                : profile.detection.status === 'missing'
                  ? 'Not installed'
                  : 'Unavailable'}
            </Badge>
          )}
        </span>
        <span>
          {detected || isRunner || profile.enabled ? (
            <Switch
              checked={profile.enabled}
              disabled={busy || open || (!profile.enabled && !settings)}
              aria-label={`Enable ${label}`}
              label={profile.enabled ? 'Enabled' : 'Disabled'}
              onChange={(e) => {
                const enabled = e.currentTarget.checked;
                if (enabled && settings && !settings.defaultPermissions)
                  setAsking(true);
                else void save({ ...configuration(profile), enabled });
              }}
            />
          ) : (
            <span className="hint">
              {profile.enabled ? 'Unavailable' : 'Disabled'}
            </span>
          )}
        </span>
        <span>
          <Button
            variant="ghost"
            id={integrationReturnFocusId(profile.id)}
            ref={defaultsTrigger}
            aria-expanded={open}
            aria-controls={open ? editorId : undefined}
            aria-label={`${open ? 'Close defaults for' : 'Edit defaults for'} ${label}`}
            disabled={busy}
            onKeyDown={open ? onEditorKeyDown : undefined}
            onClick={() => {
              if (open) dismissal.dismiss();
              else {
                setDraft(configuration(profile));
                setError('');
                setOpen(true);
              }
            }}
          >
            {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            {open ? 'Close defaults' : 'Edit defaults'}
          </Button>
        </span>
      </ListTableRow>
      {(!detected || error || open) && (
        <ListTableRow colSpan={harnessTable.columns.length} headerId={headerId}>
          <div className={styles.detailContent}>
            {!detected && (
              <p className={styles.guidance}>
                {isRunner ? (
                  profile.enabled ? (
                    <>
                      Runner is offline. Start it with{' '}
                      <code>interlock runner start</code> on the runner machine.
                    </>
                  ) : (
                    <>
                      Runner is disabled. Enable it before starting{' '}
                      <code>interlock runner start</code>.
                    </>
                  )
                ) : (
                  <>
                    {profile.detection.message}{' '}
                    <a
                      href={harnessSetup[profile.harness]}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Setup instructions
                    </a>
                  </>
                )}
              </p>
            )}
            {error && !open && (
              <ActionError message={error} className={styles.error} />
            )}
            {open && (
              <form
                id={editorId}
                aria-label={`${label} defaults`}
                className={styles.configuration}
                onKeyDown={onEditorKeyDown}
                onSubmit={(e) => {
                  e.preventDefault();
                  if (changed) void save(draft);
                }}
              >
                <div className={styles.defaultsFields}>
                  <ModelSettings
                    compact
                    disabled={busy}
                    label="Default model"
                    defaultLabel="Use CLI default"
                    profileId={profile.id}
                    paths={{ command: draft.command, cwd: draft.cwd }}
                    model={draft.model}
                    effort={draft.effort}
                    effortDefaultLabel="Use native default"
                    canResetEffort={false}
                    alwaysShowEffort
                    onModelChange={(model) => setDraft({ ...draft, model })}
                    onEffortChange={(effort) => setDraft({ ...draft, effort })}
                  />
                  <NativeSelect
                    label="Default permissions"
                    disabled={busy}
                    inputWrapperOrder={[
                      'label',
                      'input',
                      'description',
                      'error',
                    ]}
                    description={
                      draft.harness === 'custom'
                        ? 'Interlock sends this mode to the integration. The integration is responsible for enforcing it.'
                        : draft.harness === 'pi' && effective === 'standard'
                          ? 'Allow read tools; ask before commands, file changes, and other tools.'
                          : effective
                            ? permissionDescriptions[effective]
                            : 'Uses the default from AI Settings.'
                    }
                    value={draft.permissions ?? '__default'}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        permissions:
                          e.currentTarget.value === '__default'
                            ? undefined
                            : (e.currentTarget
                                .value as ExecutorProfile['permissions']),
                      })
                    }
                    data={[
                      {
                        value: '__default',
                        label: defaultOptionLabel(settings),
                      },
                      ...permissionOptions,
                    ]}
                  />
                </div>
                {draft.harness !== 'custom' && effective === 'read-only' && (
                  <p className={styles.note}>
                    Read-only restrictions do not sandbox project startup hooks.
                  </p>
                )}
                {isRunner ? (
                  <RunnerProfileDetails
                    runnerHarness={draft.runnerHarness}
                    client={client}
                    busy={busy}
                    showTokensLink={showTokensLink}
                    onRunnerHarnessChange={(runnerHarness) =>
                      setDraft({ ...draft, runnerHarness })
                    }
                  />
                ) : draft.harness === 'custom' ? (
                  busy || changed ? (
                    <Button mt="md" disabled>
                      Edit integration
                    </Button>
                  ) : (
                    <Button
                      mt="md"
                      component={Link}
                      to={paths.integration(profile.id)}
                    >
                      Edit integration
                    </Button>
                  )
                ) : (
                  <details className={styles.advanced}>
                    <summary>Advanced settings</summary>
                    <div className={styles.fields}>
                      <TextInput
                        label="Working directory"
                        description="The folder this agent starts in. Leave blank to use Interlock’s working directory."
                        inputWrapperOrder={[
                          'label',
                          'input',
                          'description',
                          'error',
                        ]}
                        placeholder="Use Interlock’s working directory"
                        disabled={busy}
                        maxLength={4096}
                        value={draft.cwd ?? ''}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            cwd: e.currentTarget.value || undefined,
                          })
                        }
                      />

                      <NumberInput
                        label="Concurrent assignments"
                        description="Leave blank for no profile limit. The shared limit still applies."
                        inputWrapperOrder={[
                          'label',
                          'input',
                          'description',
                          'error',
                        ]}
                        min={1}
                        max={Number.MAX_SAFE_INTEGER}
                        allowDecimal={false}
                        value={draft.concurrency ?? ''}
                        onChange={(value) =>
                          setDraft({
                            ...draft,
                            concurrency:
                              value === '' ? undefined : Number(value),
                          })
                        }
                      />

                      <TextInput
                        label="Executable path"
                        disabled={busy}
                        maxLength={4096}
                        description={
                          profile.detection.version
                            ? `Detected version: ${profile.detection.version}`
                            : 'Leave blank to find the harness on PATH.'
                        }
                        inputWrapperOrder={[
                          'label',
                          'input',
                          'description',
                          'error',
                        ]}
                        placeholder={
                          profile.detection.command ?? 'Auto-detect from PATH'
                        }
                        value={draft.command ?? ''}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            command: e.currentTarget.value || undefined,
                          })
                        }
                      />
                      <TextInput
                        label="Configuration ID"
                        description="Stable reference used by workflows and MCP."
                        inputWrapperOrder={[
                          'label',
                          'input',
                          'description',
                          'error',
                        ]}
                        value={profile.id}
                        readOnly
                      />
                    </div>
                  </details>
                )}
                {error && (
                  <div className={styles.errorRow}>
                    <p role="alert" className={styles.error}>
                      {error}
                    </p>
                    <Button
                      variant="ghost"
                      disabled={busy}
                      onClick={reloadDismissal.dismiss}
                    >
                      {reloading ? 'Reloading…' : 'Reload defaults'}
                    </Button>
                  </div>
                )}
                <div className={styles.formActions}>
                  <Button disabled={busy} onClick={dismissal.dismiss}>
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    variant="primary"
                    disabled={busy || !changed}
                  >
                    {writing ? 'Saving…' : 'Save defaults'}
                  </Button>
                </div>
              </form>
            )}
          </div>
        </ListTableRow>
      )}
      {dismissal.confirmation}
      {reloadDismissal.confirmation}
      {asking && settings && (
        <FirstEnableDialog
          harness={label}
          settings={settings}
          onCancel={() => setAsking(false)}
          onEnable={async () => {
            setAsking(false);
            await save({ ...configuration(profile), enabled: true });
          }}
        />
      )}
    </>
  );
}
