import { useLayoutEffect, useEffect, useRef, useState } from 'react';
import type { CliAction, CliBridge, CliReview } from '@interlock/core/desktop';
import { VERSION } from '@interlock/core/version';
import {
  Modal,
  ModalBody,
  ModalFooter,
  Button,
  Alert,
  Text,
  Stack,
  Placeholder,
} from '../../design-system';
import styles from './DesktopSettings.module.css';

function Terminal({ review: r }: { review: CliReview }) {
  const dir = r.target.slice(0, r.target.lastIndexOf('/'));
  const first = r.path?.first;
  const alternative = first && first !== r.target ? first : undefined;
  const warning = !r.path || r.path.missing || alternative;
  return (
    <>
      {warning && (
        <Alert color="yellow" role="status">
          {!r.path ? (
            'Could not check your login shell’s PATH. Check in Terminal.'
          ) : (
            <>
              {r.path.missing && (
                <>
                  Your login PATH is missing <code>{dir}</code>. Add it to use
                  the app command.{' '}
                </>
              )}
              {alternative && (
                <>
                  Your login shell finds <code>{alternative}</code> first.{' '}
                  {r.state === 'absent' &&
                    r.path.predicted !== r.target &&
                    'It will still run first after installation. '}
                  {r.state === 'absent' && r.path.predicted === r.target ? (
                    'After installation, the app command will run first.'
                  ) : (
                    <>
                      To run the app command first, put <code>{dir}</code> ahead
                      of that folder.
                    </>
                  )}
                </>
              )}
            </>
          )}
        </Alert>
      )}
      <Stack gap={4}>
        <Text fw={600}>Check in Terminal</Text>
        <Text size="sm">
          Your shell or Node version manager may change PATH. In a fresh
          Terminal, check the first match and compare its version with Interlock{' '}
          {VERSION}.
        </Text>
        <code>type -a interlock{'\n'}interlock --version</code>
      </Stack>
    </>
  );
}
function Details({
  review: r,
  confirm,
}: {
  review: CliReview;
  confirm: boolean;
}) {
  const message = {
    absent:
      'Create a link to the bundled launcher. It follows app updates at this location.',
    installed: 'The link points to this app’s launcher.',
    broken:
      'The previous launcher is missing. Repair the link to use this app.',
    conflict:
      'A ' +
      r.entry +
      ' already occupies this path. Interlock will leave it in place. Review it with its owner, then check again after resolving the conflict.',
  }[r.state];
  return (
    <>
      <Text>
        {confirm
          ? 'Only the link will be removed. The Mac app, your library and other CLI installations will stay in place.'
          : message}
      </Text>
      <div className={styles.paths}>
        <div>
          <Text size="sm" c="dimmed">
            Link location
          </Text>
          <code>{r.target}</code>
        </div>
        {r.destination && r.state !== 'installed' && (
          <div>
            <Text c="dimmed" size="sm">
              {r.state === 'broken' ? 'Previous launcher' : 'Points to'}
            </Text>
            <code>{r.destination}</code>
          </div>
        )}
        {!confirm && r.state !== 'conflict' && (
          <div>
            <Text size="sm" c="dimmed">
              {r.state === 'broken' ? 'New launcher' : 'App launcher'}
            </Text>
            <code>{r.launcher}</code>
          </div>
        )}
      </div>
      {r.recovery && (
        <Alert color="red" role="alert">
          A previous change left files in <code>{r.recovery}</code>. Review them
          before continuing.
        </Alert>
      )}
      {!confirm && r.unavailable && (
        <Alert role="alert" color="red">
          {r.unavailable}
        </Alert>
      )}
      {!confirm && (r.state === 'installed' || r.state === 'absent') && (
        <Terminal review={r} />
      )}
    </>
  );
}

export function CommandLine({ bridge }: { bridge: CliBridge }) {
  const [review, setReview] = useState<CliReview>();
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const remove = useRef<HTMLButtonElement>(null);
  const checkingId = useRef(0);
  const restore = useRef(false);
  useLayoutEffect(() => {
    if (busy) return;
    if (restore.current) {
      remove.current?.focus();
      restore.current = false;
    } else cancel.current?.focus();
  }, [confirm, busy]);
  async function load(refresh: boolean) {
    const id = ++checkingId.current;
    setError('');
    setChecking(true);
    try {
      const result = await bridge.inspect(refresh);
      if (checkingId.current === id) setReview(result);
    } catch (e) {
      if (checkingId.current === id) {
        setReview(undefined);
        setError('Could not check the link. ' + message(e));
      }
    } finally {
      if (checkingId.current === id) setChecking(false);
    }
  }
  useEffect(() => {
    void load(false);
  }, []);
  function message(e: unknown) {
    return (e instanceof Error ? e.message : String(e)).replace(
      /^Error invoking remote method .*?: Error: /,
      '',
    );
  }
  async function apply(action: CliAction) {
    if (!review || busy || checking || error) return;
    setBusy(true);
    setSuccess('');
    try {
      setSuccess(await bridge.apply(review.id, action));
      await load(false);
    } catch (e) {
      setError(message(e));
    } finally {
      setConfirm(false);
      setBusy(false);
    }
  }
  function dismiss() {
    if (busy) return;
    if (!confirm) {
      bridge.close();
      return;
    }
    setConfirm(false);
    restore.current = true;
  }
  const state = review?.state;
  const canRemove = state === 'installed' || state === 'broken';
  const write = state === 'absent' || state === 'broken';
  const alongside = review?.path?.first && review.path.first !== review.target;
  const retry = !!error || !!review?.recovery || !!review?.unavailable;
  const inactive = busy || checking;
  return (
    <Modal
      title={confirm ? 'Remove link?' : 'Command Line'}
      fullScreen
      onClose={dismiss}
      busy={busy}
    >
      <ModalBody>
        <Stack gap="md" className={styles.body}>
          {checking && (
            <Stack role="status" aria-label="Checking command line">
              <Placeholder h={24} />
              <Placeholder h={90} />
            </Stack>
          )}
          {success && (
            <Text role="status" c="green">
              {success}
            </Text>
          )}
          {error && (
            <Alert color="red" role="alert">
              {error}
            </Alert>
          )}
          {review && !checking && <Details review={review} confirm={confirm} />}
          {busy && <Text role="status">Updating the link…</Text>}
        </Stack>
      </ModalBody>
      <ModalFooter
        aside={
          canRemove &&
          !confirm &&
          !error &&
          !review?.recovery && (
            <Button
              ref={remove}
              color="red"
              variant="ghost"
              disabled={inactive}
              onClick={() => {
                setConfirm(true);
                setSuccess('');
              }}
            >
              Remove link…
            </Button>
          )
        }
      >
        <Button
          ref={cancel}
          data-autofocus
          variant="secondary"
          disabled={busy}
          onClick={dismiss}
        >
          {confirm || write ? 'Cancel' : 'Close'}
        </Button>
        {confirm ? (
          <Button
            variant="danger"
            disabled={inactive}
            onClick={() => void apply('remove')}
          >
            Remove link
          </Button>
        ) : retry || !write ? (
          <Button
            disabled={inactive}
            variant="primary"
            onClick={() => {
              setSuccess('');
              void load(true);
            }}
          >
            {retry ? 'Retry' : 'Check again'}
          </Button>
        ) : (
          <Button
            variant="primary"
            disabled={inactive}
            onClick={() =>
              void apply(state === 'broken' ? 'repair' : 'install')
            }
          >
            {state === 'broken'
              ? 'Repair'
              : alongside
                ? 'Install alongside'
                : 'Install'}
          </Button>
        )}
      </ModalFooter>
    </Modal>
  );
}
