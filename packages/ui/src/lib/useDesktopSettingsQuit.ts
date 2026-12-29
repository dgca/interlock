import { useLayoutEffect, useRef, useState } from 'react';
import {
  hasPendingSettingsSave,
  replaceDiscardConfirmation,
  setSettingsQuitApproval,
  setSettingsQuitInspection,
} from './settingsQuit';

type Options = {
  route: string;
  settings: boolean;
  dirty: boolean;
  saving: boolean;
  resetNavigation: () => void;
};

export function useDesktopSettingsQuit(options: Options) {
  const current = useRef(options);
  const inspected = useRef<string>(undefined);
  const active = useRef<string>(undefined);
  const lastFocus = useRef<HTMLElement>(undefined);
  const returnFocus = useRef<HTMLElement>(undefined);
  const [request, setRequest] = useState<{ id: string; approved: boolean }>();

  useLayoutEffect(() => {
    current.current = options;
  }, [options]);

  function reset() {
    const target = active.current ? returnFocus.current : undefined;
    active.current = undefined;
    if (target)
      requestAnimationFrame(() => {
        if (!active.current && target.isConnected)
          target.focus({ preventScroll: true });
      });
    setSettingsQuitApproval();
    setSettingsQuitInspection();
    inspected.current = undefined;
    setRequest(undefined);
  }

  useLayoutEffect(() => {
    const bridge = window.interlockQuit;
    if (!bridge) return;
    const focus = ({ target }: FocusEvent) => {
      if (
        target instanceof HTMLElement &&
        target.closest('main, [data-settings-quit-draft]') &&
        !target.closest('a[href]') &&
        !target
          .closest('[role="dialog"]')
          ?.querySelector('[data-settings-discard]')
      )
        lastFocus.current = target;
    };
    document.addEventListener('focusin', focus);
    const unsubscribe = bridge.subscribe(
      (id, phase) => {
        const state = current.current;
        const saving =
          state.saving || (state.settings && hasPendingSettingsSave());
        if (phase === 'inspect') {
          inspected.current = id;
          setSettingsQuitInspection(
            state.settings && !saving && !state.dirty ? id : undefined,
          );
          bridge.answer(
            id,
            phase,
            saving
              ? 'blocked'
              : state.settings && state.dirty
                ? 'dirty'
                : 'clean',
          );
          return;
        }
        if (saving || !state.settings || !state.dirty || active.current) {
          bridge.answer(id, phase, 'blocked');
          return;
        }
        returnFocus.current = lastFocus.current;
        state.resetNavigation();
        window.dispatchEvent(new Event(replaceDiscardConfirmation));
        active.current = id;
        setRequest({ id, approved: false });
      },
      (id) => {
        if (active.current === id || inspected.current === id) reset();
      },
    );
    return () => {
      unsubscribe();
      document.removeEventListener('focusin', focus);
      setSettingsQuitApproval();
      setSettingsQuitInspection();
    };
  }, []);

  useLayoutEffect(() => {
    const id = active.current;
    if (id !== undefined) window.interlockQuit?.answer(id, 'confirm', 'cancel');
    reset();
  }, [options.route]);

  function dismiss() {
    if (!request || request.approved) return;
    window.interlockQuit?.answer(request.id, 'confirm', 'cancel');
    reset();
  }

  function discard() {
    if (!request || request.approved) return;
    if (current.current.saving || hasPendingSettingsSave()) {
      window.interlockQuit?.answer(request.id, 'confirm', 'blocked');
      reset();
      return;
    }
    setSettingsQuitApproval(request.id);
    setRequest({ ...request, approved: true });
    window.interlockQuit?.answer(request.id, 'confirm', 'discard');
  }

  return {
    request,
    dismiss,
    discard,
    returnFocusTo: () =>
      returnFocus.current?.isConnected ? returnFocus.current : null,
  };
}
