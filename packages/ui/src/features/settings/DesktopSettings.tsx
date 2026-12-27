import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Navigate, useNavigate } from 'react-router';
import { VERSION } from '@interlock/core/version';
import type {
  DesktopStatus,
  CliStatus,
  FolderChoice,
  LibraryMode,
  DesktopSettingsBridge,
} from '@interlock/core/desktop';
import {
  Alert,
  Badge,
  Button,
  Group,
  Modal,
  ModalBody,
  ModalFooter,
  PageHeader,
  Placeholder,
  Radio,
  Stack,
  Text,
  workspacePage,
} from '../../design-system';
import { beginLocationReview } from '../../components/Sidebar/DesktopUpdate';
import { paths } from '../../routes/paths';
import { desktopBridge, SettingsTabs } from './SettingsTabs';
import styles from './DesktopSettings.module.css';

const options = [
  [
    'copy',
    'Copy my library',
    'Copy workflows, run history, settings and credentials. Keep the original library.',
  ],
  [
    'move',
    'Move my library',
    'Transfer the same data and remove verified library files from the current folder.',
  ],
  [
    'empty',
    'Start empty',
    'Open a new library without copying workflows or history.',
  ],
] as const;

function Row({
  label,
  description,
  children,
  action,
}: {
  label: string;
  description: string;
  children?: ReactNode;
  action: ReactNode;
}) {
  return (
    <div className={styles.row}>
      <div>
        <Text fw={600}>{label}</Text>
        <Text c="dimmed" size="sm">
          {description}
        </Text>
        {children}
      </div>
      {action}
    </div>
  );
}
function FolderPair({
  first,
  second,
  from,
  to,
  change,
}: {
  first: string;
  second: string;
  from: string;
  to: string;
  change?: ReactNode;
}) {
  return (
    <div className={styles.paths}>
      <div>
        <Text size="sm" c="dimmed">
          {first}
        </Text>
        <code>{from}</code>
      </div>
      <div>
        <Text size="sm" c="dimmed">
          {second}
        </Text>
        <code>{to}</code>
        {change}
      </div>
    </div>
  );
}
function CommandRow({
  bridge,
  busy,
  open,
}: {
  bridge: DesktopSettingsBridge;
  busy: boolean;
  open: () => void;
}) {
  const [cli, setCli] = useState<CliStatus>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let latest = 0;
    function update() {
      const id = ++latest;
      if (!bridge.cliStatus) {
        setFailed(true);
        return;
      }
      void bridge
        .cliStatus()
        .then((value) => {
          if (id === latest) {
            setCli(value);
            setFailed(false);
          }
        })
        .catch(() => {
          if (id === latest) setFailed(true);
        });
    }
    update();
    window.addEventListener('focus', update);
    window.addEventListener('interlock-cli-changed', update);
    return () => {
      latest++;
      window.removeEventListener('focus', update);
      window.removeEventListener('interlock-cli-changed', update);
    };
  }, [bridge]);
  const labels = {
    absent: ['No app link', 'Install CLI…'],
    installed: ['App link installed', 'Manage…'],
    broken: ['Broken app link', 'Repair…'],
    conflict: ['Path already in use', 'Review…'],
  };
  const [description, label] = failed
    ? ['Could not check the link.', 'Review…']
    : cli
      ? labels[cli.state]
      : ['Checking the link…', 'Checking…'];
  return (
    <Row
      label="Command line"
      description={description}
      action={
        <Button
          variant="secondary"
          disabled={busy || (!cli && !failed)}
          onClick={open}
        >
          {label}
        </Button>
      }
    >
      <code>{cli?.target ?? '/usr/local/bin/interlock'}</code>
    </Row>
  );
}
export default function DesktopSettings({
  success,
}: {
  success: (text: string) => void;
}) {
  const bridge = desktopBridge();
  const [status, setStatus] = useState<DesktopStatus | null>();
  const [choice, setChoice] = useState<FolderChoice>();
  const [mode, setMode] = useState<LibraryMode>('copy');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const trigger = useRef<HTMLButtonElement>(null);
  const navigate = useNavigate();
  const showSuccess = useRef(success);
  showSuccess.current = success;
  useEffect(() => {
    if (!bridge) return;
    let live = true;
    const load = () => {
      void bridge
        .status()
        .then((next) => {
          if (live) {
            setStatus(next);
            setError('');
          }
        })
        .catch((e) => {
          if (live) {
            setStatus(undefined);
            const reason = e instanceof Error ? e.message : String(e);
            setError(
              `Couldn’t load the data location and default working directory. ${reason}`,
            );
          }
        });
    };
    load();
    window.addEventListener('focus', load);
    return () => {
      live = false;
      window.removeEventListener('focus', load);
    };
  }, [bridge, retry]);
  useEffect(() => {
    if (!bridge || !status?.pending) return;
    const timer = setInterval(() => setRetry((n) => n + 1), 1500);
    return () => clearInterval(timer);
  }, [bridge, status?.pending]);
  const outcome = status?.outcome;
  useEffect(() => {
    if (outcome?.kind !== 'success' || !bridge) return;
    showSuccess.current(outcome.message);
    trigger.current?.focus();
    void bridge
      .action('dismiss')
      .then(setStatus)
      .catch((e) => setError(String(e)));
  }, [outcome, bridge]);
  if (!bridge || status === null)
    return <Navigate replace to={paths.harnesses} />;
  async function run(action: () => Promise<void>) {
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  function act(name: Parameters<DesktopSettingsBridge['action']>[0]) {
    void run(async () => setStatus(await bridge!.action(name)));
  }
  function choose() {
    void run(async () => {
      const next = await bridge!.choose();
      if (!next) return;
      setChoice(next);
      setMode(next.existing ? 'open' : 'copy');
      setStatus(await bridge!.status());
    });
  }
  function dismiss() {
    if (busy) return;
    setError('');
    setChoice(undefined);
    act('dismiss');
  }
  function apply(control: HTMLElement) {
    const id = crypto.randomUUID();
    const clear = beginLocationReview(id, control);
    void run(async () => {
      try {
        const result = await bridge!.apply(outcome?.mode ?? mode, id);
        setChoice(undefined);
        setStatus(result);
      } finally {
        clear();
      }
    });
  }
  const failed = outcome?.kind === 'failure';
  const cleanup = outcome?.kind === 'cleanup';
  const blocked = outcome?.kind === 'blocked';
  const modal = Boolean(choice || failed || cleanup || blocked);
  const title = blocked
    ? outcome.runs
      ? outcome.runs +
        ' ' +
        (outcome.runs === 1 ? 'run is' : 'runs are') +
        ' still active'
      : 'Restart unavailable'
    : cleanup
      ? 'Library moved, cleanup incomplete'
      : failed
        ? 'Couldn’t change data location'
        : 'Change data location';
  const warning =
    mode === 'empty'
      ? 'Your existing workflows and history won’t appear after restart.'
      : mode === 'move'
        ? 'Interlock will verify and open the new library before removing originals.'
        : mode === 'copy'
          ? 'The two libraries won’t sync.'
          : 'Open the existing library in this folder?';
  const detail =
    mode === 'empty'
      ? 'The original stays in place. Switch back to use it again. Operator protections stay in effect. A new API token replaces the old connection. Reconnect CLI and MCP clients.'
      : mode === 'move'
        ? 'Worktrees, trials, backups and unrelated files stay behind. Keys, token and config remain at their original paths, including Mac Application Support.'
        : mode === 'copy'
          ? 'Existing Git worktrees stay in their current folders.'
          : 'This uses the selected library’s settings, keys and API token. You may need to reconnect CLI and MCP clients. Neither library will be merged or replaced.';
  const issue = error && (
    <Alert color="red" role="alert">
      {error}
    </Alert>
  );
  return (
    <section className={workspacePage.page}>
      <PageHeader title="Settings" />
      <SettingsTabs value="desktop" />
      <div className={workspacePage.content}>
        <div className={styles.content}>
          {!modal && issue}
          {!status ? (
            error ? (
              <Button
                mt="sm"
                onClick={() => {
                  setError('');
                  setRetry((n) => n + 1);
                }}
              >
                Retry
              </Button>
            ) : (
              <Stack role="status" aria-label="Loading desktop settings">
                <Placeholder h={190} />
                <Placeholder h={160} />
              </Stack>
            )
          ) : (
            <>
              <h2>Folders</h2>
              <section className={workspacePage.card}>
                <Row
                  label="Data location"
                  description="Where Interlock stores workflows, run history and settings."
                  action={
                    <Button
                      variant="secondary"
                      ref={trigger}
                      disabled={
                        busy ||
                        Boolean(status.override) ||
                        Boolean(status.pending)
                      }
                      aria-label="Change data location"
                      onClick={choose}
                    >
                      Change…
                    </Button>
                  }
                >
                  <Group gap="xs" mt={8}>
                    <code>{status.path}</code>
                    {status.defaultLocation && (
                      <Badge color="gray" size="sm">
                        Default
                      </Badge>
                    )}
                  </Group>
                  {status.override && (
                    <Text size="sm">
                      Unset {status.override} to change this folder.
                    </Text>
                  )}
                </Row>
                <Row
                  label="Default working directory"
                  description="Where steps run when a workflow has no directory or worktree."
                  action={
                    <Button
                      variant="secondary"
                      disabled={busy || Boolean(status.pending)}
                      aria-label="Change default working directory"
                      onClick={() => act('workdir')}
                    >
                      Change…
                    </Button>
                  }
                >
                  <Text mt={8} component="div">
                    <code>{status.workdir}</code>
                  </Text>
                  {status.pending && (
                    <Text size="sm" role="status">
                      Waiting for work to finish and edits to be saved before
                      switching to {status.pending}.
                    </Text>
                  )}
                </Row>
              </section>
              <h2>Mac app</h2>
              <section className={workspacePage.card}>
                <Row
                  label="App updates"
                  description={'Interlock ' + VERSION}
                  action={
                    <Button
                      variant="secondary"
                      disabled={busy}
                      onClick={() => act('updates')}
                    >
                      Check for updates
                    </Button>
                  }
                />
                <CommandRow
                  bridge={bridge}
                  busy={busy}
                  open={() => act('cli')}
                />
              </section>
            </>
          )}
        </div>
      </div>
      {modal && status && (
        <Modal
          title={title}
          onClose={dismiss}
          busy={busy}
          size={670}
          returnFocusTo={() => trigger.current}
        >
          <ModalBody>
            <Stack gap="lg" className={styles.body}>
              {choice && !outcome && (
                <>
                  <FolderPair
                    first="Current folder"
                    second="New folder"
                    from={status.path}
                    to={choice.path}
                    change={
                      <Button disabled={busy} variant="ghost" onClick={choose}>
                        Change…
                      </Button>
                    }
                  />
                  {!choice.existing && (
                    <Radio.Group
                      name="library"
                      aria-label="Library contents"
                      value={mode}
                      onChange={(value) => setMode(value)}
                    >
                      <Stack gap="lg">
                        {options.map(([value, label, description]) => (
                          <Radio
                            disabled={busy}
                            key={value}
                            label={label}
                            description={description}
                            value={value}
                          />
                        ))}
                      </Stack>
                    </Radio.Group>
                  )}
                  <Alert
                    color={mode === 'copy' ? 'gray' : 'yellow'}
                    role="status"
                    title={warning}
                  >
                    {detail} {choice.notice}{' '}
                    {mode === 'empty' && choice.emptyBlocked}
                  </Alert>
                </>
              )}
              {outcome && (
                <>
                  <Text role="status">{outcome.message}</Text>
                  {blocked ? (
                    <Text c="dimmed">
                      Your current folder is still in use. No change is
                      scheduled.
                    </Text>
                  ) : (
                    <>
                      <FolderPair
                        first={cleanup ? 'Now using' : 'Still using'}
                        second={cleanup ? 'Old folder' : 'Failed folder'}
                        from={status.path}
                        to={outcome.path}
                      />
                      <Text size="sm">
                        {cleanup
                          ? 'Retry removes only verified originals. Dismiss leaves the remaining files in place.'
                          : 'Check the folder and retry, or choose another folder. Dismiss keeps your original library. No restart is scheduled.'}
                      </Text>
                    </>
                  )}
                </>
              )}
              {busy && <Text role="status">Working…</Text>}
              {issue}
            </Stack>
          </ModalBody>
          <ModalFooter
            aside={
              (failed || cleanup) && (
                <Button variant="secondary" disabled={busy} onClick={dismiss}>
                  Dismiss
                </Button>
              )
            }
          >
            {blocked ? (
              <>
                <Button variant="secondary" disabled={busy} onClick={dismiss}>
                  Cancel
                </Button>
                {Boolean(outcome.runs) && (
                  <Button
                    variant="primary"
                    disabled={busy}
                    onClick={() => {
                      dismiss();
                      void navigate(paths.runs());
                    }}
                  >
                    View active runs
                  </Button>
                )}
              </>
            ) : cleanup ? (
              <>
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => act('reveal')}
                >
                  Open old folder
                </Button>
                <Button
                  variant="primary"
                  disabled={busy}
                  onClick={() => act('cleanup')}
                >
                  Retry cleanup
                </Button>
              </>
            ) : (
              <>
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={failed ? choose : dismiss}
                >
                  {failed ? 'Choose another folder…' : 'Cancel'}
                </Button>
                <Button
                  variant="primary"
                  disabled={
                    busy || Boolean(mode === 'empty' && choice?.emptyBlocked)
                  }
                  onClick={(e) => apply(e.currentTarget)}
                >
                  {failed ? 'Retry and restart' : 'Apply and restart'}
                </Button>
              </>
            )}
          </ModalFooter>
        </Modal>
      )}
    </section>
  );
}
