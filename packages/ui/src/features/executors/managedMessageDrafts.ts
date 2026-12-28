import {
  createContext,
  useContext,
  useState,
  useSyncExternalStore,
} from 'react';
import type { MessageReceipt } from '@interlock/core';

type ComposerState = {
  text: string;
  busy: boolean;
  requestId?: string;
  receipt?: MessageReceipt;
  error?: string;
};

const empty: ComposerState = { text: '', busy: false };

export function createManagedMessageDrafts() {
  const drafts = new Map<string, ComposerState>();
  const listeners = new Set<() => void>();
  const read = (id: string) => drafts.get(id) ?? empty;
  return {
    read,
    update(id: string, change: Partial<ComposerState>) {
      drafts.set(id, { ...read(id), ...change });
      for (const listener of listeners) listener();
    },
    subscribe(this: void, listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export const ManagedMessageDrafts = createContext<ReturnType<
  typeof createManagedMessageDrafts
> | null>(null);

export function useManagedMessageDraft(executionId: string) {
  const shared = useContext(ManagedMessageDrafts);
  const [fallback] = useState(createManagedMessageDrafts);
  const drafts = shared ?? fallback;
  const state = useSyncExternalStore(drafts.subscribe, () =>
    drafts.read(executionId),
  );
  return {
    state,
    read: () => drafts.read(executionId),
    update: (change: Partial<ComposerState>) =>
      drafts.update(executionId, change),
  };
}
