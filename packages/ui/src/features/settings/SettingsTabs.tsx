import { useEffect, useState } from 'react';
import { useInRouterContext } from 'react-router';
import type { DesktopSettingsBridge } from '@interlock/core/desktop';
import { PageTabs } from '../../components/PageLayout/PageLayout';
import { paths } from '../../routes/paths';
import { aiSettingsTabs } from '../executors/aiSettingsNavigation';
import { isHostedMode } from '../../lib/apiToken';

declare global {
  interface Window {
    interlockSettings?: DesktopSettingsBridge;
  }
}
export const desktopBridge = () =>
  typeof window === 'undefined' || isHostedMode
    ? undefined
    : window.interlockSettings;

export function SettingsTabs({
  value,
  search = '',
}: {
  value: string;
  search?: string;
}) {
  const desktop = value === 'desktop';
  const [owned, setOwned] = useState(false);
  const routed = useInRouterContext();
  useEffect(() => {
    // DesktopSettings handles its own capability check, including retry and redirect.
    if (desktop) return;
    let live = true;
    void desktopBridge()
      ?.status()
      .then((result) => {
        if (live) setOwned(Boolean(result));
      })
      .catch(() => {
        if (live) setOwned(false);
      });
    return () => {
      live = false;
    };
  }, [desktop]);
  if (!routed) return null;
  return (
    <PageTabs
      label="Settings sections"
      value={value}
      items={[
        ...(desktop || owned
          ? [{ value: 'desktop', label: 'Desktop', to: paths.settings }]
          : []),
        ...aiSettingsTabs.map((tab) => {
          const params = new URLSearchParams(search);
          params.set('tab', tab.value);
          return { ...tab, to: paths.harnesses + '?' + params.toString() };
        }),
        { value: 'diagnostics', label: 'Diagnostics', to: paths.diagnostics },
      ]}
    />
  );
}
