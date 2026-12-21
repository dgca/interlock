import { useMediaQuery } from '@mantine/hooks';
import { HarnessIdentity } from './HarnessIdentity';
import {
  ActionIcon,
  Popover,
  Switch,
  Button,
  EmptyState,
  ActionError,
  PageHeader,
  workspacePage,
} from '../../design-system';

import { useEffect, useId, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router';

import { Settings as Gear, Info, Plug, RefreshCw, Plus } from 'lucide-react';
import { executorProfileSchema, type ExecutorProfile } from '@interlock/core';

import { isConfirmedWriteRejection } from '../../lib/isConfirmedWriteRejection';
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
import { ModelChoices, PermissionChoice } from './HarnessChoices';
import { HarnessAdvanced } from './HarnessAdvanced';
import { useModelCatalog } from './useModelCatalog';
import { FirstEnableDialog } from './DefaultPermissions';

import { ExecutionSettings } from './ExecutionSettings';
import { paths } from '../../routes/paths';
import { AgentPresets } from './AgentPresets';
import {
  harnessLabel,
  sharedHarnessIssue,
  integrationReturnFocusId,
  isPrimaryHarness,
  isRunnerProfile,
} from './harnessProfiles';
import { PendingRunnerPairings } from './PendingRunnerPairings';

import { PageTabs } from '../../components/PageLayout/PageLayout';
import { aiSettingsTab, aiSettingsTabs } from './aiSettingsNavigation';

// Profile reads also carry installation diagnostics. Only write configuration fields.
const profileFields = executorProfileSchema.strip();

const harnessSetup: Record<string, string> = {
  'claude-code': 'https://code.claude.com/docs/en/setup',
  codex: 'https://developers.openai.com/codex/cli/',
  pi: 'https://pi.dev/',
  custom: 'https://docs.interlock.dev/managed-executors',
};
type Profile = Awaited<ReturnType<typeof api.executors.profiles.query>>[number];
type Settings = Awaited<ReturnType<typeof api.executors.settings.query>>;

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
  const [dirty, limitDirty] = useState(false);
  const { busy: saving, beginSave, finishSave } = useEditorDraft(dirty);
  useEffect(() => onDirty?.(dirty), [dirty, onDirty]);
  useEffect(() => () => onDirty?.(false), [onDirty]);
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
  const compact = useMediaQuery('(max-width: 600px)', undefined, {
    getInitialValueInEffect: false,
  });
  const issue =
    compact && harnesses ? sharedHarnessIssue(harnesses) : undefined;
  const enabled = harnesses?.filter((p) => p.enabled);
  const available = harnesses?.filter((p) => !p.enabled);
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
      const { revision, ...fields } = value;
      const saved = executorProfileSchema.parse(
        await api.executors.manage.mutate({
          action: 'save',
          profile: { ...fields, expectedRevision: revision },
        }),
      );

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
  const checkInstallations = !hosted && (
    <Button
      aria-label="Check installations"
      title="Check installations"
      disabled={checking || saving}
      onClick={() => void refresh(true)}
    >
      <RefreshCw size={14} />
      Check installations
    </Button>
  );
  const row = (profile: Profile) => (
    <ProfileRow
      key={profile.id}
      sharedIssue={
        !!issue &&
        profile.detection.status === 'unavailable' &&
        profile.detection.message === issue
      }
      profile={profile}
      settings={settings}
      refresh={refresh}
      saveProfile={saveProfile}
      saving={saving}
      showTokensLink={showTokensLink}
    />
  );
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
            aria-label="Harnesses"
          >
            {canManageRunners && <PendingRunnerPairings />}
            <div className={styles.sectionHeading}>
              <h2>
                Enabled{' '}
                {enabled && (
                  <span className={styles.count}>{enabled.length}</span>
                )}
              </h2>
              {checkInstallations}
            </div>
            {issue && <p className={styles.guidance}>{issue}</p>}
            {checkError && (
              <ActionError
                message={`Could not check installations. ${checkError}`}
              />
            )}
            {!enabled ? (
              !read.error && <HarnessRowsSkeleton />
            ) : enabled.length ? (
              <ListTable {...harnessTable} label="Harnesses">
                {enabled.map(row)}
              </ListTable>
            ) : (
              <EmptyState
                title={
                  hosted && !available?.length
                    ? 'No integrations configured'
                    : 'No harnesses enabled'
                }
                description={
                  hosted
                    ? 'Hosted instances run agents through MCP connections or custom pull and HTTP integrations. Pair a remote runner with interlock runner pair <url>.'
                    : undefined
                }
              />
            )}
            {available && (
              <>
                <h2 className={styles.availableTitle}>Available</h2>
                <ul
                  className={styles.available}
                  aria-label="Available harnesses"
                >
                  {available.map(row)}
                  <li>
                    <div className={styles.profileIdentity}>
                      <span className={styles.logo}>
                        <Plug size={21} />
                      </span>
                      <div className={styles.identity}>
                        <strong>Custom integration</strong>
                        <p>
                          {hosted
                            ? 'Connect an agent through HTTP or a runner.'
                            : 'Connect an agent through HTTP, a command or a runner.'}
                        </p>
                      </div>
                    </div>
                    <Button
                      id={integrationReturnFocusId()}
                      component={Link}
                      to={paths.integrationNew}
                      aria-label="Add integration"
                    >
                      <Plus size={14} /> Add
                    </Button>
                  </li>
                </ul>
              </>
            )}
            {!hosted && (
              <p className={styles.bottom}>
                <Info size={15} />
                Installation checks make no model calls. Authentication is
                checked when the harness runs.
              </p>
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
function ProfileRow({
  sharedIssue,
  profile,
  settings,
  refresh,
  saveProfile,
  saving,
  showTokensLink,
}: {
  profile: Profile;
  sharedIssue: boolean;
  settings: Settings | undefined;
  refresh: () => Promise<Profile[] | undefined>;
  saveProfile: (value: ExecutorProfile) => Promise<ExecutorProfile | undefined>;
  saving: boolean;
  showTokensLink: boolean;
}) {
  const label = harnessLabel(profile);
  const headerId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [editing, setEditing] = useState<{ base: Profile; manual: boolean }>();
  const [asking, setAsking] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [error, setError] = useState('');
  const [uncertain, setUncertain] = useState(false);
  const busy = saving || reloading;
  const detected = profile.detection.status === 'detected';
  const runner = isRunnerProfile(profile);
  const native = profile.harness !== 'custom';
  const { key, catalog, loading, load } = useModelCatalog(profile.id, {
    command: profile.command,
    cwd: profile.cwd,
  });
  useEffect(() => {
    if (native && profile.enabled && profile.model && !catalog && !loading)
      void load();
  }, [key, profile.enabled, profile.model, catalog, loading]);
  const close = () => {
    setEditing(undefined);
    if (!uncertain) setError('');
    trigger.current?.focus({ preventScroll: true });
  };
  const open = (manual = false) => {
    if (busy || uncertain) return;
    setError('');
    setEditing({ base: profile, manual });
  };
  const reload = async () => {
    setReloading(true);
    try {
      const current = (await refresh())?.find((p) => p.id === profile.id);
      if (current) {
        setUncertain(false);
        setError('');
        if (editing) setEditing({ base: current, manual: false });
      }
    } finally {
      setReloading(false);
    }
  };
  const save = async (value: ExecutorProfile) => {
    if (busy || uncertain) return;
    const parsed = profileFields.safeParse(value);
    if (!parsed.success) {
      setError(parsed.error.issues.map((issue) => issue.message).join(' '));
      return;
    }
    setError('');
    try {
      const saved = await saveProfile(parsed.data);
      if (!saved) return;
      if (editing) close();
      if (saved.enabled !== profile.enabled)
        requestAnimationFrame(() =>
          document.getElementById(integrationReturnFocusId(saved.id))?.focus(),
        );
    } catch (reason) {
      const message = errorMessage(reason);
      if (
        isConfirmedWriteRejection(reason) ||
        message === 'Harness configuration changed. Reload before saving.'
      ) {
        setError(message);
      } else {
        setUncertain(true);
        setError(
          'Could not confirm the save. Check the saved configuration before trying again.',
        );
      }
    }
  };
  const quick = {
    profile,
    busy: busy || uncertain,
    save: (patch: Partial<ExecutorProfile>) =>
      void save({ ...profile, ...patch }),
  };
  const failure = error && (
    <div className={styles.errorRow}>
      <p className={styles.error} role="alert">
        {error}
      </p>
      <Button disabled={busy} onClick={() => void reload()}>
        {uncertain ? 'Check saved configuration' : 'Load latest'}
      </Button>
    </div>
  );
  const gear = (
    <Popover
      opened={!!editing}
      onChange={(next) => {
        if (!next && !busy) close();
      }}
      position="bottom-end"
      trapFocus
      withinPortal
      width="min(382px, calc(100vw - 24px))"
      middlewares={{ flip: true, shift: { padding: 12, crossAxis: true } }}
    >
      <Popover.Target>
        <ActionIcon
          id={integrationReturnFocusId(profile.id)}
          aria-label={`Advanced settings for ${label}`}
          title="Advanced settings"
          variant="subtle"
          color="gray"
          ref={trigger}
          disabled={busy || uncertain}
          onClick={() => (editing ? close() : open())}
        >
          <Gear size={18} />
        </ActionIcon>
      </Popover.Target>
      <Popover.Dropdown className={styles.popover}>
        {editing && (
          <HarnessAdvanced
            key={editing.base.revision}
            profile={editing.base}
            manual={editing.manual}
            catalog={catalog}
            busy={busy || uncertain}
            showTokensLink={showTokensLink}
            close={close}
            error={failure}
            save={(draft) => void save(draft)}
          />
        )}
      </Popover.Dropdown>
    </Popover>
  );
  const identity = (
    <div>
      <HarnessIdentity profile={profile} />
      {runner && (
        <span className={styles.status}>{detected ? 'Online' : 'Offline'}</span>
      )}
      {!detected && (
        <p className={styles.guidance}>
          {runner ? (
            <>
              {profile.enabled
                ? 'Runner is offline. Start it with '
                : 'Runner is disabled. Enable it before starting '}
              <code>interlock runner start</code>
              {profile.enabled ? ' on the runner machine.' : '.'}
            </>
          ) : (
            <>
              {sharedIssue ? 'Unavailable.' : profile.detection.message}{' '}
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
    </div>
  );
  if (!profile.enabled)
    return (
      <li>
        {identity}
        <div className={styles.actions}>
          {(detected || runner) && (
            <Button
              aria-label={`Enable ${label}`}
              disabled={busy || uncertain || !settings}
              onClick={() => {
                if (!settings?.defaultPermissions) setAsking(true);
                else quick.save({ enabled: true });
              }}
            >
              Enable
            </Button>
          )}
          {gear}
        </div>
        {!editing && failure}
        {asking && settings && (
          <FirstEnableDialog
            harness={label}
            settings={settings}
            onCancel={() => setAsking(false)}
            onEnable={async () => {
              setAsking(false);
              await save({ ...profile, enabled: true });
            }}
          />
        )}
      </li>
    );
  return (
    <>
      <ListTableRow headerId={headerId} className={styles.profile}>
        {identity}
        <ModelChoices
          {...quick}
          catalog={catalog}
          loading={loading}
          load={(refresh) => void load(refresh)}
          manual={() => open(true)}
        />
        <PermissionChoice {...quick} settings={settings} />
        <div className={styles.actions}>
          <Switch
            checked={profile.enabled}
            disabled={busy || uncertain}
            aria-label={`Enable ${label}`}
            onChange={() => quick.save({ enabled: false })}
          />
          {gear}
        </div>
      </ListTableRow>
      {!editing && failure && (
        <ListTableRow headerId={headerId} colSpan={harnessTable.columns.length}>
          {failure}
        </ListTableRow>
      )}
    </>
  );
}
