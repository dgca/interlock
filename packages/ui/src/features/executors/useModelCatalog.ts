import { useEffect, useRef, useState } from 'react';
import type { ExecutorModels } from '@interlock/core';
import { api, errorMessage } from '../../lib/api';

// Discard stale responses when a different harness or executable is selected.
export function useModelCatalog(
  profileId?: string,
  paths?: { command?: string; cwd?: string },
  onCatalog?: (catalog: ExecutorModels | undefined) => void,
) {
  const [catalog, setCatalog] = useState<ExecutorModels>();
  const [loading, setLoading] = useState(false);
  const sequence = useRef(0);
  const key = JSON.stringify([profileId, paths]);
  useEffect(() => {
    sequence.current++;
    setCatalog(undefined);
    onCatalog?.(undefined);
    setLoading(false);
    return () => {
      sequence.current++;
    };
  }, [key]);
  const load = async (refresh = false) => {
    if (!profileId) return;
    const request = ++sequence.current;
    setLoading(true);
    try {
      const result = await api.executors.models.query({
        profileId,
        paths,
        refresh,
      });
      if (sequence.current === request) {
        setCatalog(result);
        onCatalog?.(result);
      }
    } catch (error) {
      if (sequence.current === request) {
        const failed: ExecutorModels = {
          status: 'unavailable',
          models: [],
          truncated: false,
          message: errorMessage(error),
        };
        setCatalog(failed);
        onCatalog?.(failed);
      }
    } finally {
      if (sequence.current === request) setLoading(false);
    }
  };
  return { key, catalog, loading, load };
}
