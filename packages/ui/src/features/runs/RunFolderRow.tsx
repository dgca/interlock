import { useEffect, useState } from 'react';
import type { RunFolder } from '@interlock/core';
import { Group, Button, ActionError } from '../../design-system';
import styles from './RunInspector.module.css';

export function RunFolderRow({
  id,
  folder,
}: {
  id: string;
  folder: RunFolder;
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const bridge = window.interlockSettings;
  useEffect(() => {
    void bridge?.canOpenRunFolder?.().then(setOpen, () => setOpen(false));
  }, [bridge, id]);
  return (
    <section className={styles.tags}>
      <h3>Run folder</h3>
      {folder.state === 'available' ? (
        <>
          <p>
            Engine host · <code>{folder.path}</code>
          </p>
          <Group>
            <Button
              onClick={() =>
                void (async () => {
                  setError('');
                  try {
                    await navigator.clipboard.writeText(folder.path);
                    setCopied(true);
                  } catch {
                    setError(
                      'Could not copy the path. Select the path to copy it manually.',
                    );
                  }
                })()
              }
            >
              {copied ? 'Copied' : 'Copy path'}
            </Button>
            {open && bridge?.openRunFolder && (
              <Button
                onClick={() =>
                  void (async () => {
                    setError('');
                    try {
                      await bridge.openRunFolder!(id);
                    } catch {
                      setError(
                        'Could not open the registered folder. Refresh and try again.',
                      );
                    }
                  })()
                }
              >
                Open folder
              </Button>
            )}
          </Group>
          <span role="status">{copied ? 'Path copied.' : ''}</span>
          <ActionError message={error} />
        </>
      ) : (
        <p>
          {folder.state === 'removed'
            ? 'Cleaned up by run folder retention.'
            : 'Run folder unavailable. Check the library location and permissions.'}
        </p>
      )}
    </section>
  );
}
