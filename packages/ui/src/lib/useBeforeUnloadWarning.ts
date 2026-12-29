import { allowsSettingsUnload } from './settingsQuit';
import { useEffect } from 'react';

export function useBeforeUnloadWarning(dirty: boolean, settingsQuit = false) {
  useEffect(() => {
    if (!dirty) return;
    const handler = (event: BeforeUnloadEvent) => {
      if (settingsQuit && allowsSettingsUnload(event)) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty, settingsQuit]);
}
