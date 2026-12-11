// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccessTokenSummary } from '@interlock/core';
import { DesignSystemProvider } from '../packages/ui/src/design-system';
import {
  HostedAuthContext,
  useHostedPrincipal,
  type SessionPrincipal,
} from '../packages/ui/src/lib/auth';
import { AuthGate } from '../packages/ui/src/features/auth/AuthGate';
import { Tokens } from '../packages/ui/src/features/tokens/Tokens';
import { Sidebar } from '../packages/ui/src/components/Sidebar/Sidebar';
import { UiTestProvider } from './uiTestProvider';

const listTokens = vi.hoisted(() => vi.fn());
const createToken = vi.hoisted(() => vi.fn());
const revokeToken = vi.hoisted(() => vi.fn());

vi.mock('../packages/ui/src/lib/api', async () => {
  const { mockRpcClient } = await import('./mockRpcClient');
  return {
    api: mockRpcClient({
      tokens: {
        list: { query: listTokens },
        create: { mutate: createToken },
        revoke: { mutate: revokeToken },
      },
    }),
    errorMessage: (error: unknown) =>
      error instanceof Error ? error.message : String(error),
  };
});

vi.mock('../packages/ui/src/design-system/Modal/Modal', () => ({
  Modal: ({
    title,
    onClose,
    children,
  }: {
    title: ReactNode;
    onClose: () => void;
    children?: ReactNode;
  }) =>
    h(
      'div',
      {
        role: 'dialog',
        'aria-label': typeof title === 'string' ? title : undefined,
      },
      h('h2', {}, title),
      h('button', { type: 'button', onClick: onClose }, 'Close dialog'),
      children,
    ),
}));

let root: Root;
let container: HTMLDivElement;

function setInputValue(input: HTMLInputElement, value: string) {
  const descriptor = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value',
  );
  descriptor?.set?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

async function flush(fn: () => void) {
  await act(async () => {
    fn();
    await Promise.resolve();
    await Promise.resolve();
  });
}

function findButton(label: string): HTMLButtonElement | undefined {
  return [...container.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent?.trim() === label,
  );
}

function renderTokens(principal?: SessionPrincipal) {
  const content = principal
    ? h(
        HostedAuthContext.Provider,
        { value: { signOut: async () => {}, principal } },
        h(Tokens),
      )
    : h(Tokens);
  return flush(() => {
    root.render(h(UiTestProvider, { env: 'test' }, content));
  });
}

const activeToken: AccessTokenSummary = {
  id: 'tok-1',
  name: 'laptop-codex',
  scope: 'execute',
  createdAt: '2026-12-01T10:00:00.000Z',
  lastUsedAt: null,
  revokedAt: null,
};

const revokedToken: AccessTokenSummary = {
  id: 'tok-2',
  name: 'old-runner',
  scope: 'operate',
  createdAt: '2026-11-20T09:00:00.000Z',
  lastUsedAt: '2026-11-25T15:00:00.000Z',
  revokedAt: '2026-12-02T12:00:00.000Z',
};

beforeEach(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  window.matchMedia = vi.fn().mockImplementation(() => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  listTokens.mockReset();
  createToken.mockReset();
  revokeToken.mockReset();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await flush(() => root.unmount());
  container.remove();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('Tokens management UI', () => {
  it('renders loading skeleton and empty state with bootstrap guidance', async () => {
    let resolveList!: (tokens: AccessTokenSummary[]) => void;
    listTokens.mockImplementationOnce(
      () =>
        new Promise<AccessTokenSummary[]>((resolve) => {
          resolveList = resolve;
        }),
    );

    await renderTokens({ name: 'bootstrap', scope: 'admin' });
    expect(container.textContent).toContain('Loading access tokens…');

    await flush(() => resolveList([]));
    expect(container.textContent).toContain('No active access tokens');
    expect(container.textContent).toContain('bootstrap api-token');
  });

  it('creates a scoped token, shows the secret once with copy, clears it on close, and refreshes the table', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    const createdSummary: AccessTokenSummary = {
      id: 'tok-new',
      name: 'ci-runner',
      scope: 'operate',
      createdAt: '2026-12-09T12:00:00.000Z',
      lastUsedAt: null,
      revokedAt: null,
    };

    listTokens
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([createdSummary]);
    createToken.mockResolvedValueOnce({
      token: createdSummary,
      secret: 'ilk_one_time_secret_abc123',
    });

    await renderTokens({ name: 'bootstrap', scope: 'admin' });

    await flush(() => findButton('Create token')!.click());
    const dialog = container.querySelector('[role="dialog"]')!;
    expect(dialog).not.toBeNull();

    const nameInput = dialog.querySelector<HTMLInputElement>(
      'input:not([type="radio"])',
    )!;
    await flush(() => setInputValue(nameInput, 'ci-runner'));

    const operateRadio = dialog.querySelector<HTMLInputElement>(
      'input[type="radio"][value="operate"]',
    )!;
    await flush(() => operateRadio.click());

    const submit = dialog.querySelector<HTMLButtonElement>(
      'button[type="submit"]',
    )!;
    await flush(() => submit.click());

    expect(createToken).toHaveBeenCalledWith({
      name: 'ci-runner',
      scope: 'operate',
    });

    const secretInput = container.querySelector<HTMLInputElement>(
      'input[aria-label="Generated token secret"]',
    )!;
    expect(secretInput).not.toBeNull();
    expect(secretInput.value).toBe('ilk_one_time_secret_abc123');
    expect(container.textContent).toContain(
      "Copy this token now — it won't be shown again.",
    );

    await flush(() => findButton('Copy')!.click());
    expect(writeText).toHaveBeenCalledWith('ilk_one_time_secret_abc123');
    expect(findButton('Copied')).toBeDefined();

    await flush(() => findButton('Done')!.click());
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(container.textContent).not.toContain('ilk_one_time_secret_abc123');
    expect(container.textContent).toContain('ci-runner');
    expect(container.textContent).toContain('operate');

    // Reopening the modal starts fresh without retaining the previous secret.
    await flush(() => findButton('Create token')!.click());
    expect(
      container.querySelector('input[aria-label="Generated token secret"]'),
    ).toBeNull();
    expect(container.textContent).not.toContain('ilk_one_time_secret_abc123');
  });

  it('requires inline confirmation before revoking and supports Show revoked toggle', async () => {
    listTokens.mockImplementation((input?: { includeRevoked?: boolean }) =>
      Promise.resolve(
        input?.includeRevoked ? [activeToken, revokedToken] : [activeToken],
      ),
    );
    revokeToken.mockResolvedValueOnce({
      ...activeToken,
      revokedAt: '2026-12-09T13:00:00.000Z',
    });

    await renderTokens({ name: 'bootstrap', scope: 'admin' });
    expect(container.textContent).toContain('laptop-codex');
    expect(container.textContent).toContain('Never');
    expect(container.textContent).not.toContain('old-runner');

    // First click reveals inline confirmation without mutating.
    const revokeTrigger = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Revoke laptop-codex"]',
    )!;
    await flush(() => revokeTrigger.click());
    expect(revokeToken).not.toHaveBeenCalled();
    expect(findButton('Cancel')).toBeDefined();

    // Cancel dismisses inline confirm.
    await flush(() => findButton('Cancel')!.click());
    expect(findButton('Cancel')).toBeUndefined();

    // Re-open confirm and confirm revoke.
    await flush(() =>
      container
        .querySelector<HTMLButtonElement>(
          'button[aria-label="Revoke laptop-codex"]',
        )!
        .click(),
    );
    listTokens.mockImplementationOnce(() => Promise.resolve([]));
    await flush(() => findButton('Revoke')!.click());
    expect(revokeToken).toHaveBeenCalledWith({ id: 'tok-1' });

    // Toggle Show revoked to include revoked tokens.
    const toggle =
      container.querySelector<HTMLInputElement>('[role="switch"]')!;
    await flush(() => toggle.click());
    expect(listTokens).toHaveBeenLastCalledWith({ includeRevoked: true });
    expect(container.textContent).toContain('old-runner');
    expect(container.textContent).toContain('Revoked');
  });

  it('guards non-admin principals without calling tokens.list', async () => {
    await renderTokens({ name: 'alice', scope: 'operate' });
    expect(listTokens).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Admin access required');
    expect(container.textContent).toContain('alice');
    expect(container.textContent).toContain('operate');
    expect(findButton('Create token')).toBeUndefined();
  });

  it('renders error alert with retry when loading fails', async () => {
    listTokens
      .mockRejectedValueOnce(new Error('Token store unavailable'))
      .mockResolvedValueOnce([activeToken]);

    await renderTokens({ name: 'bootstrap', scope: 'admin' });
    expect(container.textContent).toContain('Could not load access tokens');
    expect(container.textContent).toContain('Token store unavailable');

    await flush(() => findButton('Retry')!.click());
    expect(container.textContent).toContain('laptop-codex');
  });
});

describe('Sidebar tokens link and principal display', () => {
  const baseProps = {
    page: 'workflows' as const,
    attentionFailures: [],
    connected: true,
    connectionError: false,
    engineHost: 'interlock.example.test',
  };

  it('shows Tokens link and principal identity for hosted admin sessions', async () => {
    await flush(() => {
      root.render(
        h(
          DesignSystemProvider,
          {},
          h(
            MemoryRouter,
            {},
            h(Sidebar, {
              ...baseProps,
              hosted: true,
              showTokens: true,
              principal: { name: 'bootstrap', scope: 'admin' },
              onSignOut: vi.fn(),
            }),
          ),
        ),
      );
    });

    const tokensLink = container.querySelector<HTMLAnchorElement>(
      'a[aria-label="Tokens"]',
    );
    expect(tokensLink).not.toBeNull();
    expect(tokensLink?.getAttribute('href')).toBe('/settings/tokens');
    expect(
      container.querySelector('[aria-label="Signed in as bootstrap (admin)"]'),
    ).not.toBeNull();
    expect(container.textContent).toContain('bootstrap');
    expect(container.textContent).toContain('admin');
  });

  it('hides Tokens link but displays principal identity for hosted non-admin sessions', async () => {
    await flush(() => {
      root.render(
        h(
          DesignSystemProvider,
          {},
          h(
            MemoryRouter,
            {},
            h(Sidebar, {
              ...baseProps,
              hosted: true,
              showTokens: false,
              principal: { name: 'alice', scope: 'operate' },
              onSignOut: vi.fn(),
            }),
          ),
        ),
      );
    });

    expect(container.querySelector('a[aria-label="Tokens"]')).toBeNull();
    expect(
      container.querySelector('[aria-label="Signed in as alice (operate)"]'),
    ).not.toBeNull();
    expect(container.textContent).toContain('alice');
    expect(container.textContent).toContain('operate');
  });

  it('hides both Tokens link and principal identity in local mode', async () => {
    await flush(() => {
      root.render(
        h(
          DesignSystemProvider,
          {},
          h(MemoryRouter, {}, h(Sidebar, { ...baseProps, hosted: false })),
        ),
      );
    });

    expect(container.querySelector('a[aria-label="Tokens"]')).toBeNull();
    expect(container.querySelector('[aria-label^="Signed in as"]')).toBeNull();
    expect(container.querySelector('button[aria-label="Sign out"]')).toBeNull();
  });
});

describe('AuthGate principal context', () => {
  it('propagates principal from /auth/session into useHostedPrincipal', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          signedIn: true,
          principal: { name: 'ops-user', scope: 'operate' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    function PrincipalProbe() {
      const principal = useHostedPrincipal();
      return h(
        'span',
        { 'data-testid': 'principal' },
        principal ? `${principal.name}:${principal.scope}` : 'none',
      );
    }

    await flush(() => {
      root.render(
        h(
          UiTestProvider,
          { env: 'test' },
          h(AuthGate, { hosted: true, children: h(PrincipalProbe) }),
        ),
      );
    });

    expect(
      container.querySelector('[data-testid="principal"]')?.textContent,
    ).toBe('ops-user:operate');
  });
});
