import { useEffect, useId, useLayoutEffect, useState } from 'react';
import { ChevronRight, CircleArrowUp, Clock } from 'lucide-react';
import { ActionError, Button, Group, Popover, Text } from '../../design-system';
import { usePendingWorkflowLayouts } from '../../features/workflows/useWorkflowLayout';
import { isKnownSettingsQuitProbe } from '../../lib/settingsQuit';
import styles from './Sidebar.module.css';

type Bridge = NonNullable<Window['interlockUpdates']>;

// The desktop process probes beforeunload before applying an update. A dialog
// can still own edits that haven't reached the parent draft (e.g. node settings).
let pending: { id: string; modal: Element } | undefined;
export function beginLocationReview(id: string, control: HTMLElement) {
  const modal = control.closest('[aria-modal="true"]');
  if (modal) pending = { id, modal };
  return () => {
    if (pending?.id === id) pending = undefined;
  };
}
function protectDialog(event: BeforeUnloadEvent) {
  if (event.isTrusted) return;
  const exempt =
    event instanceof CustomEvent && pending && event.detail === pending.id
      ? pending.modal
      : undefined;
  const quitProbe = isKnownSettingsQuitProbe(event);
  for (const input of document.querySelectorAll(
    '[aria-modal="true"] :is(input, textarea, [contenteditable="true"])',
  )) {
    const modal = input.closest('[aria-modal="true"]');
    if (
      modal === exempt ||
      (quitProbe &&
        modal?.querySelector('[data-settings-quit-draft]')?.contains(input))
    )
      continue;
    event.preventDefault();
    return;
  }
}

// Keep restart protection active when the navigation dialog is closed.
export function DesktopUpdateGuard({
  bridge,
  guard,
}: {
  bridge: Bridge;
  guard?: 'dirty' | 'saving';
}) {
  const layouts = usePendingWorkflowLayouts();
  const blocked = guard !== undefined || layouts.length > 0;
  useLayoutEffect(() => bridge.setUnsaved(blocked), [bridge, blocked]);
  useEffect(() => {
    window.addEventListener('beforeunload', protectDialog);
    return () => window.removeEventListener('beforeunload', protectDialog);
  }, []);
  return null;
}

export function DesktopUpdate({
  bridge,
  guard,
  onOpenChange,
}: {
  onOpenChange?: (open: boolean) => void;
  bridge: Bridge;
  guard?: 'dirty' | 'saving';
}) {
  const layouts = usePendingWorkflowLayouts();
  const [status, setStatus] = useState<DesktopUpdateStatus>();
  useEffect(() => {
    // A push can arrive before the initial snapshot resolves, including on reload.
    let acceptSnapshot = true;
    const unsubscribe = bridge.subscribe((next) => {
      acceptSnapshot = false;
      setStatus(next);
    });
    void bridge.getStatus().then(
      (next) => {
        if (acceptSnapshot) setStatus(next);
      },
      () => {}, // Keep listening if the desktop process isn't ready yet.
    );
    return () => {
      acceptSnapshot = false;
      unsubscribe();
    };
  }, [bridge]);

  if (status?.state !== 'downloaded') return null;
  const warning = layouts.some((layout) => layout.error)
    ? 'Retry the failed workflow layout save before restarting.'
    : guard === 'saving' || layouts.length
      ? 'Wait for changes to finish saving before restarting.'
      : guard === 'dirty'
        ? 'Save or discard your edits before restarting.'
        : undefined;
  return (
    <UpdatePopover
      status={status}
      bridge={bridge}
      warning={warning}
      onOpenChange={onOpenChange}
    />
  );
}

function UpdatePopover({
  bridge,
  status,
  warning,
  onOpenChange,
}: {
  onOpenChange?: (open: boolean) => void;
  bridge: Bridge;
  status: DesktopUpdateStatus;
  warning?: string;
}) {
  const [opened, setOpened] = useState(false);
  useLayoutEffect(() => {
    if (!opened || !onOpenChange) return;
    onOpenChange(true);
    return () => onOpenChange(false);
  }, [opened, onOpenChange]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const title = useId();
  const { activeRuns, restartDeferred: queued, releaseNotes, version } = status;
  const label = queued ? 'Restart queued' : 'Update ready';
  const Icon = queued ? Clock : CircleArrowUp;
  const update = version ? `Interlock ${version}` : 'The update';
  const message = queued
    ? `Interlock will restart and install ${version ?? 'the update'} when all runs finish.`
    : activeRuns === 1
      ? '1 run is in progress. You can schedule a restart for when it finishes.'
      : activeRuns > 1
        ? `${activeRuns} runs are in progress. You can schedule a restart for when they finish.`
        : 'Restart Interlock to install the update.';

  async function apply() {
    setBusy(true);
    setError('');
    try {
      if (queued) await bridge.cancelRestart();
      else await bridge.restart();
      setOpened(false);
    } catch {
      setError(
        queued
          ? 'Could not cancel the restart. Try again.'
          : 'Could not restart Interlock. Try again.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Popover
      opened={opened}
      onChange={setOpened}
      position="right-end"
      offset={12}
      width="min(332px, calc(100vw - 24px))"
      withinPortal
      trapFocus
      returnFocus
      preventPositionChangeWhenVisible={false}
      middlewares={{
        flip: { fallbackPlacements: ['bottom', 'top'] },
        shift: { padding: 12 },
      }}
    >
      <Popover.Target>
        <button
          type="button"
          className={styles.update}
          aria-label={label}
          title={label}
          onClick={() => {
            setError('');
            setOpened(!opened);
          }}
        >
          <Icon size={18} />
          <span className={styles.navLabel}>{label}</span>
          <ChevronRight size={16} />
        </button>
      </Popover.Target>
      <Popover.Dropdown className={styles.updatePanel} aria-labelledby={title}>
        <Text id={title} fw={600} size="lg" lh="24px">
          {queued ? label : `${update} is ready`}
        </Text>
        <Text size="sm" mt={6} c="var(--text-secondary)" aria-live="polite">
          {warning ?? message}
        </Text>
        {!queued && releaseNotes && (
          <details className={styles.notes}>
            <summary>
              <ChevronRight size={16} /> What’s new
            </summary>
            <Text size="sm" mt="xs" c="var(--text-secondary)">
              {releaseNotes}
            </Text>
          </details>
        )}
        <ActionError message={error} />
        <Group justify="flex-end" gap={8} mt={20}>
          {queued && (
            <Button loading={busy} onClick={() => void apply()}>
              Cancel restart
            </Button>
          )}
          <Button
            variant={queued || warning ? 'secondary' : 'ghost'}
            onClick={() => setOpened(false)}
          >
            {queued || warning ? 'Close' : 'Later'}
          </Button>
          {!queued && !warning && (
            <Button
              variant="primary"
              loading={busy}
              onClick={() => void apply()}
            >
              {activeRuns ? 'Restart after runs' : 'Restart now'}
            </Button>
          )}
        </Group>
      </Popover.Dropdown>
    </Popover>
  );
}
