const storageKey = 'interlock-api-token';

export function detectHostedMode(): boolean {
  if (typeof document === 'undefined') return false;
  return (
    document
      .querySelector<HTMLMetaElement>('meta[name="interlock-hosted"]')
      ?.getAttribute('content') === '1'
  );
}

/**
 * The engine adds its API token to the page it serves: always while the token
 * is optional, and for the startup link once it is required. Keep it for later
 * page loads at this origin, and drop the link's token from the address bar.
 * In hosted mode, sessions use an HttpOnly cookie instead of localStorage.
 */
export function pageApiToken(hosted = detectHostedMode()): string | undefined {
  if (typeof document === 'undefined') return undefined;
  const url = new URL(window.location.href);
  if (url.searchParams.has('token')) {
    url.searchParams.delete('token');
    window.history.replaceState(window.history.state, '', url);
  }
  if (hosted) {
    try {
      localStorage.removeItem(storageKey);
    } catch {
      // Storage restrictions leave no persisted token to clear.
    }
    return undefined;
  }
  const fromPage = document
    .querySelector<HTMLMetaElement>('meta[name="interlock-api-token"]')
    ?.getAttribute('content');
  try {
    if (fromPage) localStorage.setItem(storageKey, fromPage);
    return fromPage || localStorage.getItem(storageKey) || undefined;
  } catch {
    // Storage restrictions leave the token for this page load only.
    return fromPage || undefined;
  }
}

export const isHostedMode = detectHostedMode();
export const apiToken = pageApiToken(isHostedMode);
