import { useLayoutEffect } from 'react';

const saves = new Set<symbol>();
let approval: string | undefined;
let cleanInspection: string | undefined;

export const replaceDiscardConfirmation =
  'interlock:replace-discard-confirmation';

export function useSettingsQuitSave(busy: boolean) {
  useLayoutEffect(() => {
    if (!busy) return;
    const save = Symbol();
    saves.add(save);
    return () => {
      saves.delete(save);
    };
  }, [busy]);
}

export function hasPendingSettingsSave() {
  return saves.size > 0;
}

export function setSettingsQuitApproval(id?: string) {
  approval = id;
}

export function setSettingsQuitInspection(id?: string) {
  cleanInspection = id;
}

export function isKnownSettingsQuitProbe(event: Event) {
  return (
    isSettingsQuitProbe(event, cleanInspection) ||
    isApprovedSettingsQuitProbe(event)
  );
}

function isApprovedSettingsQuitProbe(event: Event) {
  return isSettingsQuitProbe(event, approval);
}

function isSettingsQuitProbe(event: Event, id?: string) {
  return (
    id !== undefined &&
    !hasPendingSettingsSave() &&
    event instanceof CustomEvent &&
    event.detail === 'quit:' + id
  );
}

export function allowsSettingsUnload(event: Event) {
  if (approval === undefined || hasPendingSettingsSave()) return false;
  if (event.isTrusted)
    return window.interlockQuit?.closePermitted(approval) === true;
  return isApprovedSettingsQuitProbe(event);
}
