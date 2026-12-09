// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DesignSystemProvider } from '../packages/ui/src/design-system';
import {
  detectHostedMode,
  pageApiToken,
} from '../packages/ui/src/lib/apiToken';
import {
  notifyUnauthorized,
  useHostedSignOut,
} from '../packages/ui/src/lib/auth';
import { SignInScreen } from '../packages/ui/src/features/auth/SignInScreen';
import { AuthGate } from '../packages/ui/src/features/auth/AuthGate';
import { Sidebar } from '../packages/ui/src/components/Sidebar/Sidebar';
import { ConnectDialog } from '../packages/ui/src/components/ConnectDialog/ConnectDialog';
import { createQueryClient } from '../packages/ui/src/lib/query';
import { UiTestProvider } from './uiTestProvider';

const connectionQuery = vi.hoisted(() => vi.fn());
vi.mock('../packages/ui/src/lib/api', () => ({
  api: { connection: { query: connectionQuery } },
  errorMessage: (error: unknown) =>
    error instanceof Error ? error.message : String(error),
}));
vi.mock('../packages/ui/src/design-system/Modal/Modal', () => ({
  Modal: ({ children }: { children?: ReactNode }) => h('div', {}, children),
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

function jsonResponse(
  body: unknown,
  init: { status?: number; headers?: Record<string, string> } = {},
) {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: {
      'Content-Type': 'application/json',
      ...init.headers,
    },
  });
}

async function flush(fn: () => void) {
  await act(async () => {
    fn();
    await Promise.resolve();
  });
}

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
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await flush(() => root.unmount());
  container.remove();
  document
    .querySelectorAll(
      'meta[name="interlock-hosted"], meta[name="interlock-api-token"]',
    )
    .forEach((node) => node.remove());
  localStorage.clear();
  window.history.replaceState(null, '', '/');
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('apiToken hosted hygiene', () => {
  it('detects hosted mode from meta tag and strips tokens without using localStorage', () => {
    expect(detectHostedMode()).toBe(false);

    const hostedMeta = document.createElement('meta');
    hostedMeta.name = 'interlock-hosted';
    hostedMeta.content = '1';
    document.head.append(hostedMeta);
    expect(detectHostedMode()).toBe(true);

    const tokenMeta = document.createElement('meta');
    tokenMeta.name = 'interlock-api-token';
    tokenMeta.content = 'leaked-token';
    document.head.append(tokenMeta);

    localStorage.setItem('interlock-api-token', 'stale-local-token');
    window.history.replaceState(null, '', '/runs?token=stray-token&view=list');

    expect(pageApiToken(true)).toBeUndefined();
    expect(localStorage.getItem('interlock-api-token')).toBeNull();
    expect(window.location.search).toBe('?view=list');
  });

  it('retains local-mode meta and localStorage token behavior', () => {
    const tokenMeta = document.createElement('meta');
    tokenMeta.name = 'interlock-api-token';
    tokenMeta.content = 'local-meta-token';
    document.head.append(tokenMeta);
    window.history.replaceState(null, '', '/?token=startup-token');

    expect(pageApiToken(false)).toBe('local-meta-token');
    expect(localStorage.getItem('interlock-api-token')).toBe(
      'local-meta-token',
    );
    expect(window.location.search).toBe('');
  });
});

describe('SignInScreen', () => {
  it('renders the sign-in form, surfaces 401 and 429 errors, and calls onSignedIn on 200', async () => {
    const onSignedIn = vi.fn();
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({ error: 'Invalid API token.' }, { status: 401 }),
      )
      .mockResolvedValueOnce(
        jsonResponse(
          { error: 'Too many requests.' },
          { status: 429, headers: { 'Retry-After': '45' } },
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse(
          { error: 'Too many requests.' },
          { status: 429, headers: { 'Retry-After': '1' } },
        ),
      )
      .mockResolvedValueOnce(jsonResponse({ signedIn: true }, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    await flush(() => {
      root.render(h(DesignSystemProvider, {}, h(SignInScreen, { onSignedIn })));
    });

    expect(container.querySelector('h1')?.textContent).toBe('Interlock');
    expect(container.textContent).toContain(
      "Find the API token in the server's api-token file (under INTERLOCK_DATA_DIR/keys/api-token or the engine config directory).",
    );

    const input = container.querySelector<HTMLInputElement>(
      'input[type="password"]',
    )!;
    expect(input).not.toBeNull();
    const label = container.querySelector(`label[for="${input.id}"]`);
    expect(label?.textContent).toBe('API token');

    const submit = container.querySelector<HTMLButtonElement>(
      'button[type="submit"]',
    )!;
    expect(submit.textContent).toBe('Sign in');
    expect(submit.disabled).toBe(true);

    // 401 invalid token
    await flush(() => setInputValue(input, '  wrong-token  '));
    expect(submit.disabled).toBe(false);
    await flush(() => submit.click());

    expect(fetchMock).toHaveBeenNthCalledWith(1, '/auth/sign-in', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'wrong-token' }),
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      'Invalid API token.',
    );
    expect(onSignedIn).not.toHaveBeenCalled();

    // 429 rate limited with plural Retry-After
    await flush(() => submit.click());
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      'Too many failed attempts. Try again in 45 seconds.',
    );
    expect(onSignedIn).not.toHaveBeenCalled();

    // 429 rate limited with singular Retry-After
    await flush(() => submit.click());
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      'Too many failed attempts. Try again in 1 second.',
    );

    // 200 success
    await flush(() => setInputValue(input, 'valid-token'));
    await flush(() => submit.click());
    expect(fetchMock).toHaveBeenNthCalledWith(4, '/auth/sign-in', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'valid-token' }),
    });
    expect(onSignedIn).toHaveBeenCalledTimes(1);
    expect(input.value).toBe('');
  });
});

describe('AuthGate', () => {
  it('renders children immediately in local mode without fetching /auth/session', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);

    function LocalChild() {
      const signOut = useHostedSignOut();
      return h(
        'p',
        { 'data-testid': 'local-app' },
        `Local app (signOut=${signOut ? 'present' : 'absent'})`,
      );
    }

    await flush(() => {
      root.render(
        h(UiTestProvider, {
          children: h(AuthGate, { hosted: false, children: h(LocalChild) }),
        }),
      );
    });

    expect(
      container.querySelector('[data-testid="local-app"]')?.textContent,
    ).toBe('Local app (signOut=absent)');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('gates hosted sessions through sign-in, 401 unauthorized events, and sign-out', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ signedIn: false }))
      .mockResolvedValueOnce(jsonResponse({ signedIn: true }))
      .mockResolvedValueOnce(jsonResponse({ signedIn: true }))
      .mockResolvedValueOnce(jsonResponse({ signedIn: false }));
    vi.stubGlobal('fetch', fetchMock);

    const client = createQueryClient();
    client.setQueryData(['workflows'], ['cached']);

    function ProtectedApp() {
      const signOut = useHostedSignOut();
      return h(
        'div',
        {},
        h('span', {}, 'Protected workspace'),
        signOut
          ? h(
              'button',
              { type: 'button', onClick: () => void signOut() },
              'Trigger sign out',
            )
          : null,
      );
    }

    await flush(() => {
      root.render(
        h(UiTestProvider, {
          client,
          children: h(AuthGate, { hosted: true, children: h(ProtectedApp) }),
        }),
      );
    });

    expect(fetchMock).toHaveBeenNthCalledWith(1, '/auth/session', {
      credentials: 'same-origin',
    });
    expect(container.textContent).toContain('API token');
    expect(container.textContent).not.toContain('Protected workspace');

    // Sign in
    const input = container.querySelector<HTMLInputElement>(
      'input[type="password"]',
    )!;
    await flush(() => setInputValue(input, 'secret-token'));
    await flush(() =>
      container
        .querySelector<HTMLButtonElement>('button[type="submit"]')!
        .click(),
    );

    expect(container.textContent).toContain('Protected workspace');
    expect(client.getQueryData(['workflows'])).toBeUndefined();

    // Seed cache and trigger 401 unauthorized listener
    client.setQueryData(['workflows'], ['fresh']);
    await flush(() => notifyUnauthorized());

    expect(container.textContent).toContain('API token');
    expect(container.textContent).not.toContain('Protected workspace');
    expect(client.getQueryData(['workflows'])).toBeUndefined();

    // Sign back in and trigger explicit sign out via context
    const secondInput = container.querySelector<HTMLInputElement>(
      'input[type="password"]',
    )!;
    await flush(() => setInputValue(secondInput, 'secret-token'));
    await flush(() =>
      container
        .querySelector<HTMLButtonElement>('button[type="submit"]')!
        .click(),
    );
    expect(container.textContent).toContain('Protected workspace');

    client.setQueryData(['workflows'], ['active']);
    await flush(() =>
      [...container.querySelectorAll('button')]
        .find((button) => button.textContent === 'Trigger sign out')!
        .click(),
    );

    expect(fetchMock).toHaveBeenNthCalledWith(4, '/auth/sign-out', {
      method: 'POST',
      credentials: 'same-origin',
    });
    expect(container.textContent).toContain('API token');
    expect(container.textContent).not.toContain('Protected workspace');
    expect(client.getQueryData(['workflows'])).toBeUndefined();
  });
});

describe('Sidebar sign-out control', () => {
  const baseProps = {
    page: 'workflows' as const,
    attentionFailures: [],
    connected: true,
    connectionError: false,
    engineHost: 'interlock.example.test',
  };

  it('hides Sign out when onSignOut is omitted in local mode', async () => {
    await flush(() => {
      root.render(
        h(DesignSystemProvider, {}, h(MemoryRouter, {}, h(Sidebar, baseProps))),
      );
    });

    expect(container.querySelector('button[aria-label="Sign out"]')).toBeNull();
  });

  it('renders and invokes Sign out when onSignOut is provided in hosted mode', async () => {
    const onSignOut = vi.fn();
    await flush(() => {
      root.render(
        h(
          DesignSystemProvider,
          {},
          h(MemoryRouter, {}, h(Sidebar, { ...baseProps, onSignOut })),
        ),
      );
    });

    const button = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Sign out"]',
    )!;
    expect(button).not.toBeNull();
    expect(button.textContent).toBe('Sign out');
    await flush(() => button.click());
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });
});

describe('ConnectDialog hosted vs local mode', () => {
  const clickButton = async (text: string) => {
    await flush(() => {
      [...container.querySelectorAll('button')]
        .find((button) => button.textContent === text)!
        .click();
    });
  };

  it('renders HTTP-only placeholder snippets and guidance in hosted mode', async () => {
    const mcpUrl = 'https://interlock.example.com/mcp';
    connectionQuery.mockResolvedValue({
      mcpUrl,
      engineUrl: 'https://interlock.example.com',
      command: 'interlock',
      args: ['mcp'],
      development: false,
      hosted: true,
      requireToken: true,
    });

    await flush(() => {
      root.render(
        h(DesignSystemProvider, {}, h(ConnectDialog, { onClose: vi.fn() })),
      );
    });

    expect(container.textContent).not.toContain('Legacy stdio');
    expect(container.textContent).toContain('INTERLOCK_URL');
    expect(container.textContent).toContain('INTERLOCK_API_TOKEN');
    expect(container.textContent).toContain('<YOUR_INTERLOCK_API_TOKEN>');

    expect(container.querySelector('pre')?.textContent).toBe(
      `[mcp_servers.interlock]\nurl = "${mcpUrl}"\nhttp_headers = { Authorization = "Bearer <YOUR_INTERLOCK_API_TOKEN>" }`,
    );

    await clickButton('Claude');
    expect(container.querySelector('pre')?.textContent).toBe(
      `claude mcp add --transport http --scope user interlock '${mcpUrl}' --header 'Authorization: Bearer <YOUR_INTERLOCK_API_TOKEN>'`,
    );
    expect(container.textContent).not.toContain('Claude Desktop configuration');

    await clickButton('OpenCode');
    const opencodeConfig = JSON.parse(
      container.querySelector('pre')?.textContent ?? '{}',
    ) as { mcp: { interlock: unknown } };
    expect(opencodeConfig.mcp.interlock).toEqual({
      type: 'remote',
      url: mcpUrl,
      enabled: true,
      oauth: false,
      headers: { Authorization: 'Bearer <YOUR_INTERLOCK_API_TOKEN>' },
    });

    await clickButton('Other');
    const pres = container.querySelectorAll('pre');
    expect(pres[0].textContent).toBe(mcpUrl);
    expect(pres[1].textContent).toBe(
      'Authorization: Bearer <YOUR_INTERLOCK_API_TOKEN>',
    );
  });

  it('keeps Legacy stdio, real token header, and Claude Desktop config in local mode', async () => {
    const mcpUrl = 'http://127.0.0.1:4400/mcp';
    const token = 'local-secret-token';
    connectionQuery.mockResolvedValue({
      mcpUrl,
      engineUrl: 'http://127.0.0.1:4400',
      command: 'interlock',
      args: ['mcp'],
      env: { INTERLOCK_URL: 'http://127.0.0.1:4400' },
      development: false,
      hosted: false,
      fallback: {
        command: '/node',
        args: ['/installed/interlock.js', 'mcp'],
      },
      token,
      requireToken: true,
    });

    await flush(() => {
      root.render(
        h(DesignSystemProvider, {}, h(ConnectDialog, { onClose: vi.fn() })),
      );
    });

    expect(container.textContent).toContain('Legacy stdio');
    expect(container.querySelector('pre')?.textContent).toBe(
      `[mcp_servers.interlock]\nurl = "${mcpUrl}"\nhttp_headers = { Authorization = "Bearer ${token}" }`,
    );

    await clickButton('Claude');
    expect(container.textContent).toContain('Claude Desktop configuration');
  });
});
