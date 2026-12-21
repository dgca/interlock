// @vitest-environment jsdom
import { createHash } from 'node:crypto';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  blankDefinition,
  definitionSchema,
  describePolicyContent,
  nodeSchema,
  parsePolicyApproval,
  policyApprovalContent,
} from '@interlock/core';
import { Engine } from '@interlock/runtime';
import { Store } from '@interlock/storage';
import { UiTestProvider } from './uiTestProvider';
import {
  requestActionLabel,
  runReviewLink,
} from '../packages/ui/src/features/runs/runAttention';
import { RequestEvidence } from '../packages/ui/src/features/boards/RequestEvidence';
import { MarkdownContent } from '../packages/ui/src/features/boards/MarkdownContent';
import { ManagedRecoverySection } from '../packages/ui/src/features/executors/ManagedRecoverySection';
import { RequestView } from '../packages/ui/src/features/boards/RequestView';

const mockQueries = vi.hoisted(() => ({
  get: vi.fn(),
  list: vi.fn(),
  manage: vi.fn(),
  answer: vi.fn(),
  approve: vi.fn(),
}));

vi.mock('../packages/ui/src/lib/api', async () => {
  const { mockRpcClient } = await import('./mockRpcClient');
  return {
    errorMessage: (error: Error) => error.message,
    api: mockRpcClient({
      scripts: { approve: { mutate: mockQueries.approve } },
      executors: { manage: { mutate: mockQueries.manage } },
      requests: {
        answer: { mutate: mockQueries.answer },
        get: { query: mockQueries.get },
        list: { query: mockQueries.list },
      },
    }),
  };
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
const engines: Engine[] = [];

beforeEach(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: new EventTarget(),
  });
  mockQueries.get.mockReset();
  mockQueries.manage.mockReset();
  mockQueries.answer.mockReset();
  mockQueries.approve.mockReset();
  mockQueries.list.mockReset();
  mockQueries.list.mockResolvedValue({ items: [], total: 0, nextOffset: null });
});

afterEach(() => {
  if (root) {
    act(() => root!.unmount());
    root = null;
  }
  container?.remove();
  container = null;
  for (const engine of engines.splice(0)) {
    engine.stop();
    engine.store.close();
  }
});

function mount(node: React.ReactElement) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(h(UiTestProvider, null, h(MemoryRouter, null, node)));
  });
  return container;
}

function button(el: HTMLElement, text: string) {
  const match = [...el.querySelectorAll('button')].find(
    (node) => node.textContent?.trim() === text,
  );
  if (!match) throw new Error(`Missing button: ${text}`);
  return match;
}

describe('Approval and plan gate screens (#582)', () => {
  it('labels script approval links as Review request and background script recovery as Review recovery', () => {
    expect(requestActionLabel('script', 'approval')).toBe('Review request');
    expect(requestActionLabel('script', 'recovery')).toBe('Review recovery');
    expect(requestActionLabel('script')).toBe('Review recovery');

    const approvalLink = runReviewLink(
      {
        request: { kind: 'script', runId: 'r1', executionId: 'e1' },
        attention: {
          runId: 'r1',
          reasons: ['approval'],
          target: { runId: 'r1', executionId: 'e1' },
        },
      },
      (id) => `/runs/${id}`,
      '/runs?tab=attention',
    );
    expect(approvalLink?.label).toBe('Review request');

    const recoveryLink = runReviewLink(
      {
        request: { kind: 'script', runId: 'r1', executionId: 'e1' },
        attention: {
          runId: 'r1',
          reasons: ['recovery'],
          target: { runId: 'r1', executionId: 'e1' },
        },
      },
      (id) => `/runs/${id}`,
      '/runs?tab=attention',
    );
    expect(recoveryLink?.label).toBe('Review recovery');
  });

  it('includes worktree and hook commands in permission policy approval details and names the child run', () => {
    const engine = new Engine(new Store(':memory:'), process.cwd());
    engines.push(engine);

    const childDef = definitionSchema.parse({
      ...blankDefinition(),
      workspace: {
        repository: '/tmp/demo-repo',
        baseRef: 'main',
        branch: 'interlock/{runId}',
        hooks: {
          afterCreate: {
            language: 'bash',
            command: 'pnpm install --frozen-lockfile',
          },
        },
      },
      permissionPolicy: {
        allow: [
          { kind: 'read' },
          { kind: 'command', pattern: 'pnpm test *' },
          { kind: 'command', pattern: 'git diff *' },
        ],
      },
    });
    const childWf = engine.create('Plan review', '', childDef);
    engine.publish(childWf.id);
    const parentDef = blankDefinition();
    parentDef.nodes[1] = nodeSchema.parse({
      id: 'agent',
      kind: 'workflow',
      label: 'Run plan review',
      workflowId: childWf.id,
      version: 1,
      mode: 'wait',
    });
    const parentWf = engine.create('SDLC workflow', '', parentDef);
    engine.publish(parentWf.id);

    const content = policyApprovalContent(childDef)!;
    expect(parsePolicyApproval(content.command)).toEqual({
      rules: [
        'Read files in the workspace',
        'Run: pnpm test *',
        'Run: git diff *',
      ],
      workspace: {
        repository: '/tmp/demo-repo',
        baseRef: 'main',
        branch: 'interlock/{runId}',
        hooks: [
          {
            name: 'afterCreate',
            label: 'After create hook',
            language: 'bash',
            command: 'pnpm install --frozen-lockfile',
          },
        ],
      },
    });
    expect(describePolicyContent(content.command)).toContain(
      'pnpm install --frozen-lockfile',
    );

    // Record BOTH policy and workspace hook pending via ScriptApprovals.record() (real import path).
    engine.scriptApprovals.record(childWf.id, [], [childDef], 'import');
    engine.start(parentWf.id, {});
    engine.pump();

    const [req] = engine.requests.current();
    expect(req.label).toBe('Approve permission policy, worktree, and hooks');
    expect(req.reason).toBe('approval');

    const detail = engine.requests.get(req.target);
    expect(detail.run.workflowName).toBe('Plan review');
    expect(detail.card.workflowName).toBe('SDLC workflow');
    expect(detail.question).toBe(
      'Approve permission policy, worktree, and hooks',
    );
    expect(detail.kind).toBe('scriptApproval');
    if (detail.kind === 'scriptApproval') {
      expect(detail.policyDetails?.workspace?.hooks[0].command).toBe(
        'pnpm install --frozen-lockfile',
      );
    }

    // Verify structured UI rendering of policy, worktree, and hook command.
    const el = mount(h(RequestEvidence, { detail }));
    expect(el.textContent).toContain('Allowed actions');
    expect(el.textContent).toContain('Managed worktree');
    expect(el.textContent).toContain('/tmp/demo-repo');
    expect(el.textContent).toContain('Workspace hooks');
    expect(el.textContent).toContain('After create hook');
    expect(el.textContent).toContain('pnpm install --frozen-lockfile');

    expect(el.querySelector('details[open] code')?.textContent).toBe(
      'pnpm test *',
    );
    expect(el.querySelector('details:not([open]) code')?.textContent).toBe(
      'git diff *',
    );
    act(() => button(el, 'Show all commands').click());
    expect(el.querySelectorAll('details[open]')).toHaveLength(2);
    act(() => button(el, 'Collapse commands').click());
    expect(el.querySelectorAll('details[open]')).toHaveLength(0);

    // Approving the policy screen co-approves the displayed workspace hook atomically
    // instead of leaving a second pending workspace hook approval on the same run.
    engine.scriptApprovals.approve({
      runId: req.target.runId,
      executionId: req.target.executionId!,
    });
    const pendingLeft = engine.store
      .list<{ workflowId: string; state: string }>('scriptApprovals')
      .filter((r) => r.workflowId === childWf.id && r.state === 'pending');
    expect(pendingLeft).toHaveLength(0);
  });

  it('handles Markdown fences with info strings/4 backticks, inline code inside bold, and verbatim permission commands', async () => {
    const trickyMd = [
      '### Section title',
      '',
      '1. **Allow `pnpm test *`?**',
      '   - **Why it matters:** 2 * 3 * 4 stays literal',
      '     wrapped continuation stays in sub-item',
      '',
      '```ts title="demo.ts"',
      'const x = 1;',
      '```',
      '',
      '````markdown',
      '```',
      'nested',
      '```',
      '````',
      '',
      'Trailing paragraph after fences.',
    ].join('\n');

    const mdEl = mount(h(MarkdownContent, { children: trickyMd }));
    // Normalized heading maps ### -> h3 (no heading level skip below h2).
    expect(mdEl.querySelector('h3')?.textContent).toBe('Section title');
    expect(mdEl.querySelector('strong code')?.textContent).toBe('pnpm test *');
    expect(mdEl.querySelector('em')).toBeNull();
    const nestedLi = mdEl.querySelector('ol li ul li');
    expect(nestedLi?.textContent).toContain(
      'wrapped continuation stays in sub-item',
    );
    const codeBlocks = [...mdEl.querySelectorAll('pre code')].map(
      (c) => c.textContent,
    );
    expect(codeBlocks).toEqual(['const x = 1;', '```\nnested\n```']);
    expect(mdEl.textContent).toContain('Trailing paragraph after fences.');

    // Permission request context must render verbatim in <pre>, never mangled by Markdown.
    const rawCommand = 'find . -name *.ts -o -name *.tsx\n> /etc/hosts\n# note';
    const permTarget = {
      kind: 'permission' as const,
      runId: 'run-perm-1',
      executionId: 'exec-perm-1',
      managedExecutionId: 'me-perm-1',
      requestId: 'req-perm-1',
    };
    mockQueries.get.mockResolvedValue({
      kind: 'permission',
      target: permTarget,
      card: { id: 'run-perm-1', title: 'Build', workflowName: 'Build' },
      run: { id: 'run-perm-1', title: 'Build', workflowName: 'Build' },
      executionLabel: 'Implement',
      question: 'Run shell command',
      context: rawCommand,
      state: 'open',
      request: {
        id: 'req-perm-1',
        kind: 'permission',
        title: 'Run shell command',
        detail: rawCommand,
        state: 'pending',
        createdAt: '2026-12-16T00:00:00Z',
      },
      actions: ['respond'],
    });
    const permEl = mount(
      h(RequestView, {
        target: permTarget,
        backLabel: 'Back to runs',
        onBack: vi.fn(),
        requestHref: () => '/runs/request',
      }),
    );
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(permEl.querySelector('pre')?.textContent).toBe(rawCommand);
    expect(permEl.querySelector('blockquote')).toBeNull();
    expect(permEl.querySelector('em')).toBeNull();
  });

  it('keeps a command receipt read-only across a failed refresh and offers the next sibling', async () => {
    const target = {
      kind: 'permission' as const,
      runId: 'child',
      executionId: 'exec',
      managedExecutionId: 'me',
      requestId: 'permission',
    };
    const command = 'echo "✅"\n\n# New paragraph\nls\n';
    const detail = {
      kind: 'permission',
      target,
      card: { id: 'root', title: 'Item', workflowName: 'Item' },
      run: { id: 'child', title: 'Build', workflowName: 'Build' },
      executionLabel: 'Implement',
      question: 'Run shell command',
      state: 'open',
      request: {
        id: 'permission',
        kind: 'permission',
        state: 'pending',
        detail: 'Working directory: /src\n\nReason\n\n' + command,
        commandLength: command.length,
      },
    };
    mockQueries.get
      .mockResolvedValueOnce(detail)
      .mockRejectedValue(new Error('offline'));
    mockQueries.manage.mockResolvedValue({ applied: true });
    mockQueries.list.mockResolvedValue({
      items: [
        {
          label: 'Approve the plan',
          target: { kind: 'human', runId: 'child', executionId: 'next' },
        },
      ],
    });
    const el = mount(
      h(RequestView, {
        target,
        backLabel: 'Back',
        onBack: vi.fn(),
        requestHref: (next) => '/request/' + next.executionId,
      }),
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(el.querySelector('pre')?.textContent).toBe(command);
    expect(el.textContent).toContain('Working directory: /src');
    expect(el.textContent).toContain('Reason');
    await act(async () => {
      button(el, 'Allow once').click();
      await Promise.resolve();
    });
    expect(mockQueries.manage).toHaveBeenCalledWith({
      action: 'respond',
      executionId: 'me',
      requestId: 'permission',
      answer: { allow: true },
    });
    expect(el.querySelector('h2')?.textContent).toBe('Command allowed once');
    expect(el.textContent).toContain('Decision saved');
    expect(el.querySelector('a[href="/request/next"]')).toBeTruthy();
    expect(el.textContent).not.toContain('Deny');
    mockQueries.get.mockResolvedValue({
      ...detail,
      state: 'accepted',
      request: {
        ...detail.request,
        state: 'answered',
        answer: { allow: true },
      },
    });
    await act(async () => {
      button(el, 'Reload execution').click();
      await Promise.resolve();
    });
    expect(mockQueries.manage).toHaveBeenCalledTimes(1);
    expect(el.querySelector('h2')?.textContent).toBe('Command allowed once');
    expect(el.textContent).not.toContain('offline');
  });

  it('validates feedback, confirms stop, and preserves the actual plan choices and draft on retry', async () => {
    const target = {
      kind: 'human' as const,
      runId: 'plan',
      executionId: 'review',
    };
    const choices = [
      { value: 'yes', label: 'Approve the plan' },
      {
        value: 'no',
        label: 'Answer questions or request changes',
        requireComment: true,
      },
      { value: 'end', label: 'Stop this change' },
    ];
    const detail = {
      kind: 'human',
      target,
      card: { id: 'plan', title: 'Plan', workflowName: 'Plan' },
      executionLabel: 'Plan',
      question: 'Review plan',
      state: 'open',
      answer: { kind: 'choice', choices },
      status: { revision: 7, pauseCount: 0 },
    };
    mockQueries.get.mockResolvedValue(detail);
    mockQueries.answer.mockRejectedValueOnce(new Error('Try again'));
    const el = mount(
      h(RequestView, {
        target,
        backLabel: 'Back',
        onBack: vi.fn(),
        requestHref: () => '/next',
      }),
    );
    await act(async () => {
      await Promise.resolve();
    });
    act(() => button(el, 'Request changes').click());
    const feedback = el.querySelector('textarea')!;
    expect(document.activeElement).toBe(feedback);
    expect(el.textContent).toContain('Describe what the agent should change');
    act(() => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        'value',
      )!.set!.call(feedback, 'Check the indexes');
      feedback.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => button(el, 'Stop this change…').click());
    expect(button(el, 'Stop this change')).toBeTruthy();
    act(() => button(el, 'Keep reviewing').click());
    expect(mockQueries.answer).not.toHaveBeenCalled();
    await act(async () => {
      button(el, 'Request changes').click();
      await Promise.resolve();
    });
    expect(el.textContent).toContain('Try again');
    expect(feedback.value).toBe('Check the indexes');
    const value = { choice: 'no', comment: 'Check the indexes' };
    expect(mockQueries.answer.mock.calls[0][0]).toMatchObject({
      request: { target, value, expectedRevision: 7 },
    });
    mockQueries.answer.mockResolvedValueOnce({
      acceptedAt: '2026-12-24T12:00:00Z',
    });
    mockQueries.get.mockResolvedValue({ ...detail, state: 'accepted', value });
    await act(async () => {
      button(el, 'Request changes').click();
      await Promise.resolve();
    });
    expect(mockQueries.answer.mock.calls[1]).toEqual(
      mockQueries.answer.mock.calls[0],
    );
    expect(el.querySelector('h2')?.textContent).toBe('Changes requested');
  });

  it('shows an answer and feedback saved through MCP before accepting it', async () => {
    const target = {
      kind: 'human' as const,
      runId: 'held',
      executionId: 'review',
    };
    const detail = {
      kind: 'human',
      target,
      card: { id: 'held', title: 'Plan', workflowName: 'Plan' },
      executionLabel: 'Plan',
      question: 'Review plan',
      state: 'saved',
      answer: {
        kind: 'choice',
        choices: [{ label: 'Request changes', value: 'revise' }],
      },
      status: { revision: 2, pauseCount: 0 },
      source: 'mcp',
      value: { choice: 'revise', comment: 'Please test offline.' },
    };
    mockQueries.get
      .mockResolvedValueOnce(detail)
      .mockRejectedValue(new Error('offline'));
    mockQueries.answer.mockResolvedValue({
      acceptedAt: '2026-12-21T12:00:00Z',
    });
    const el = mount(
      h(RequestView, {
        target,
        backLabel: 'Back',
        onBack: vi.fn(),
        requestHref: () => '/next',
      }),
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(el.textContent).toContain('Saved answer · MCP');
    expect(el.textContent).toContain('Request changes');
    expect(el.textContent).toContain('Please test offline.');
    await act(async () => {
      button(el, 'Accept saved answer').click();
      await Promise.resolve();
    });
    expect(mockQueries.answer).toHaveBeenCalledWith({
      request: { action: 'accept', target, expectedRevision: 2 },
    });
    expect(el.textContent).not.toContain('Accept saved answer');
    expect(el.querySelector('details')?.textContent).toContain(
      'Please test offline.',
    );
  });

  it('binds approval to the displayed hook when the next hook reuses the entry step', async () => {
    const target = {
      kind: 'script' as const,
      runId: 'hooks',
      executionId: 'entry',
    };
    const hook = (hash: string) => ({
      kind: 'scriptApproval',
      target,
      card: { id: 'hooks', title: 'Hooks', workflowName: 'Hooks' },
      executionLabel: 'Entry',
      question: 'Approve workspace hook',
      state: 'open',
      script: {
        hash,
        label: 'Hook',
        language: 'bash',
        command: 'echo ' + hash,
      },
    });
    mockQueries.get
      .mockResolvedValueOnce(hook('first'))
      .mockResolvedValue(hook('second'));
    mockQueries.approve.mockResolvedValue({ state: 'approved' });
    const el = mount(
      h(RequestView, {
        target,
        backLabel: 'Back',
        onBack: vi.fn(),
        requestHref: () => '/next',
      }),
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(el.querySelector('pre')?.textContent).toBe('echo first');
    await act(async () => {
      button(el, 'Approve and run').click();
      await Promise.resolve();
    });
    expect(mockQueries.approve).toHaveBeenCalledWith({
      runId: 'hooks',
      executionId: 'entry',
      expectedHash: 'first',
    });
    expect(mockQueries.approve).toHaveBeenCalledTimes(1);
    expect(el.querySelector('pre')?.textContent).toBe('echo second');
    expect(button(el, 'Approve and run').disabled).toBe(false);
    expect(document.activeElement).toBe(el.querySelector('h2'));
  });

  it('renders Markdown evidence safely, shortens 64-char SHA-256 revision hashes, and splits multi-line questions', async () => {
    const md = [
      '# Plan heading',
      '',
      'Use **Markdown** and `inline` with [docs](https://example.com/docs).',
      '',
      '1. First step',
      '   - Nested detail',
      '',
      '```bash',
      'pnpm test',
      '```',
    ].join('\n');
    const fullHash = createHash('sha256').update(md).digest('hex');

    const mdEl = mount(h(MarkdownContent, { children: md }));
    expect(mdEl.querySelector('h3')?.textContent).toBe('Plan heading');
    expect(mdEl.querySelector('strong')?.textContent).toBe('Markdown');
    expect(mdEl.querySelector('code')?.textContent).toBe('inline');
    expect(mdEl.querySelector('a')?.getAttribute('href')).toBe(
      'https://example.com/docs',
    );
    expect(mdEl.querySelector('pre code')?.textContent).toBe('pnpm test');

    const target = {
      kind: 'human' as const,
      runId: 'child-12345678',
      executionId: 'exec-1',
    };
    mockQueries.get.mockResolvedValue({
      kind: 'human',
      target,
      card: {
        id: 'parent-99999999',
        title: 'SDLC workflow',
        workflowName: 'SDLC workflow',
      },
      run: {
        id: 'child-12345678',
        title: 'Plan review',
        workflowName: 'Plan review',
      },
      executionLabel: 'Approve the plan',
      question: 'Short headline\nSecond line detail',
      context: '### Open decisions\n\n1. **Pick layout**',
      evidence: {
        title: 'Plan as captured for this decision',
        content: md,
        revision: fullHash,
      },
      answer: {
        kind: 'choice',
        choices: [{ label: 'Approve the plan', value: 'approved' }],
      },
      state: 'open',
      status: { revision: 0, pauseCount: 0 },
      actions: ['answer'],
    });

    const viewEl = mount(
      h(RequestView, {
        target,
        backLabel: 'Back to runs',
        onBack: vi.fn(),
        requestHref: () => '/runs/request',
      }),
    );
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(viewEl.querySelector('h1')?.textContent).toBe('Plan review');
    expect(viewEl.textContent).toContain(
      'Run child-12 · Part of SDLC workflow',
    );
    expect(viewEl.querySelector('h2')?.textContent).toBe('Short headline');
    expect(viewEl.textContent).toContain('Second line detail');
    expect(viewEl.textContent).toContain(`Rev ${fullHash.slice(0, 8)}`);
    expect(viewEl.textContent).not.toContain(fullHash);
    expect(viewEl.querySelector(`[title="${fullHash}"]`)).not.toBeNull();
    const headings = [...viewEl.querySelectorAll('h3, h4, h5, h6')].map(
      (el) => el.textContent,
    );
    expect(headings).toContain('Open decisions');
    expect(headings).toContain('Your answer');
  });

  it('shows sign-in recovery copy for auth holds in RequestView and ManagedRecoverySection', async () => {
    const target = {
      kind: 'recovery' as const,
      runId: 'run-auth-1',
      executionId: 'exec-auth-1',
      managedExecutionId: 'me-auth-1',
    };
    mockQueries.get.mockResolvedValue({
      kind: 'recovery',
      recoveryKind: 'auth',
      harnessName: 'Claude Code',
      target,
      card: { id: 'run-auth-1', title: 'Build', workflowName: 'Build' },
      run: { id: 'run-auth-1', title: 'Build', workflowName: 'Build' },
      executionLabel: 'Implement',
      question: 'Sign in to Claude Code',
      context: 'Sign in to Claude Code, then continue this step.',
      state: 'open',
      profileId: 'claude-code',
      actions: ['reconcile'],
    });

    const viewEl = mount(
      h(RequestView, {
        target,
        backLabel: 'Back to runs',
        onBack: vi.fn(),
        requestHref: () => '/runs/request',
      }),
    );
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(viewEl.textContent).toContain(
      'I signed in to Claude Code and am ready to continue',
    );
    expect(viewEl.textContent).toContain('Continue step');
    expect(viewEl.textContent).not.toContain('Confirm stopped');

    const panelEl = mount(
      h(ManagedRecoverySection, {
        record: {
          id: 'me-auth-1',
          cwd: '/tmp',
          error: 'Sign in to Claude Code, then continue this step.',
        },
        work: { status: 'held' },
        authHold: true,
        confirmed: false,
        onConfirmedChange: vi.fn(),
        onReconcile: vi.fn(),
      }),
    );
    expect(panelEl.textContent).toContain('Sign in to continue');
    expect(panelEl.textContent).toContain(
      'I signed in and am ready to continue',
    );
    expect(panelEl.textContent).toContain('Continue step');
  });
});
