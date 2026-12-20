// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Link,
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useParams,
} from 'react-router';
import { expect, it, vi } from 'vitest';
import {
  useWorkflowLibraryNavigation,
  useWorkflowEditorNavigation,
} from '../packages/ui/src/features/workflows/workflowLibraryNavigation';

it('returns to the exact owner link among siblings in a filtered archived list', () => {
  function Library() {
    const { linkProps, panelRef } = useWorkflowLibraryNavigation();
    return h(
      'section',
      { ref: panelRef, 'data-search': useLocation().search },
      ...['first', 'second'].map((row) =>
        h(Link, { key: row, ...linkProps('owner', row) }, 'Child of Release'),
      ),
    );
  }
  function Editor() {
    const { goBack, label } = useWorkflowEditorNavigation(
      useParams().id!,
      'Workflow',
    );
    return h('button', { onClick: goBack }, label);
  }
  const entry = '/workflows?q=release&view=all&tab=archived';
  const tree = h(
    MemoryRouter,
    { initialEntries: [entry] },
    h(
      Routes,
      {},
      h(Route, { path: '/workflows', element: h(Library) }),
      h(Route, { path: '/workflows/:id', element: h(Editor) }),
    ),
  );
  const el = document.body.appendChild(document.createElement('div'));
  const root = createRoot(el);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  try {
    act(() => root.render(tree));
    const second = () => el.querySelectorAll('a')[1];
    el.querySelector('section')!.scrollTop = 174;
    act(() => second().click());
    expect(el.textContent).toBe('Back to search results');
    act(() => el.querySelector('button')!.click());
    expect(el.querySelector('section')!.dataset.search).toBe(
      '?q=release&view=all&tab=archived',
    );
    expect(document.activeElement).toBe(second());
    expect(el.querySelector('section')!.scrollTop).toBe(174);
  } finally {
    act(() => root.unmount());
    el.remove();
    vi.unstubAllGlobals();
  }
});

it('restores both levels of a folder roundtrip and resets on a sidebar link', () => {
  function Library() {
    const {
      folder,
      folderProps,
      linkProps,
      panelRef,
      exitFolder,
      folderBackLabel,
    } = useWorkflowLibraryNavigation([{ id: 'a/b', name: 'Shared steps' }]);
    return h(
      'section',
      { ref: panelRef },
      folder ? h('button', { onClick: exitFolder }, folderBackLabel) : null,
      folder
        ? h(Link, linkProps('w1'), 'Child-free helper')
        : h(Link, folderProps('a/b'), 'Shared steps'),
    );
  }
  function Editor() {
    const { goBack, label } = useWorkflowEditorNavigation(
      useParams().id!,
      'Workflow',
    );
    return h('button', { onClick: goBack }, label);
  }
  const el = document.body.appendChild(document.createElement('div'));
  const root = createRoot(el);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  try {
    act(() =>
      root.render(
        h(
          MemoryRouter,
          { initialEntries: ['/workflows'] },
          h(Link, { to: '/workflows', id: 'sidebar' }, 'Workflows'),
          h(
            Routes,
            {},
            h(Route, { path: '/workflows', element: h(Library) }),
            h(Route, { path: '/workflows/:id', element: h(Editor) }),
          ),
        ),
      ),
    );
    const panel = () => el.querySelector('section')!;
    const click = (target: string) =>
      act(() => el.querySelector<HTMLElement>(target)!.click());
    panel().scrollTop = 77;
    click('section a');
    expect(el.textContent).toContain('Back to workflows');
    panel().scrollTop = 144;
    click('section a');
    expect(el.textContent).toContain('Back to Shared steps');
    click('button');
    expect(panel().scrollTop).toBe(144);
    expect(document.activeElement).toBe(panel().querySelector('a'));
    click('button');
    expect(panel().scrollTop).toBe(77);
    expect(document.activeElement).toBe(panel().querySelector('a'));
    click('section a');
    click('#sidebar');
    expect(panel().scrollTop).toBe(0);
    expect(panel().textContent).toBe('Shared steps');
  } finally {
    act(() => root.unmount());
    el.remove();
    vi.unstubAllGlobals();
  }
});

it.each([
  ['owned child', 'node'],
  ['existing child', undefined],
  ['reusable step', 'node'],
] as const)(
  'returns from a %s to the caller and then its folder',
  (kind, pin) => {
    function Library() {
      const { linkProps, folder } = useWorkflowLibraryNavigation([
        { id: 'foo', name: 'Foo' },
      ]);
      return h(Link, linkProps('bar'), folder?.name);
    }
    function Editor() {
      const id = useParams().id!;
      const { openWorkflow, goBack, label, ownerId, pinForNode } =
        useWorkflowEditorNavigation(
          id,
          id,
          id === 'helper' && kind !== 'reusable step' ? 'bar' : null,
        );
      return h(
        'section',
        {},
        h('button', { id: 'back', onClick: goBack }, label),
        ownerId
          ? h(
              'button',
              { id: 'use', onClick: () => openWorkflow(ownerId) },
              'Use version ' + (pinForNode ?? ''),
            )
          : h(
              'button',
              { id: 'create', onClick: () => openWorkflow('helper', pin) },
              'Create',
            ),
      );
    }
    const el = document.body.appendChild(document.createElement('div'));
    const root = createRoot(el);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    try {
      act(() =>
        root.render(
          h(
            MemoryRouter,
            { initialEntries: ['/workflows?folder=foo'] },
            h(
              Routes,
              {},
              h(Route, { path: '/workflows', element: h(Library) }),
              h(Route, { path: '/workflows/:id', element: h(Editor) }),
            ),
          ),
        ),
      );
      const click = (selector: string) =>
        act(() => el.querySelector<HTMLElement>(selector)!.click());
      for (const action of ['#back', '#use']) {
        click('a');
        click('#create');
        expect(el.querySelector('#back')?.textContent).toBe('Back to bar');
        expect(el.querySelector('#use')?.textContent).toBe(
          'Use version ' + (pin ?? ''),
        );
        click(action);
        expect(el.querySelector('#back')?.textContent).toBe('Back to Foo');
        click('#back');
        expect(el.textContent).toBe('Foo');
      }
    } finally {
      act(() => root.unmount());
      el.remove();
      vi.unstubAllGlobals();
    }
  },
);

it('retraces shared workflow links across tabs without creating a cycle or claiming ownership', () => {
  const viewport = { x: 57, y: -34, zoom: 1.25 };
  function Editor() {
    const id = useParams().id!;
    const { goBack, openWorkflow, linkProps, canvasProps, label, ownerId } =
      useWorkflowEditorNavigation(id, id + ' workflow');
    const { pathname, search } = useLocation();
    return h(
      'section',
      {
        'data-url': pathname + search,
        'data-owner': ownerId,
        'data-viewport': JSON.stringify(canvasProps.defaultViewport),
      },
      h('button', { id: 'back', onClick: goBack }, label),
      h(
        'button',
        {
          id: 'step',
          onClick: () => {
            canvasProps.onViewportChange(viewport);
            openWorkflow('report');
          },
        },
        'Open workflow',
      ),
      h(Link, { id: 'uses', ...linkProps('review') }, 'Review'),
      h(Link, { id: 'caller', ...linkProps('release') }, 'Release'),
    );
  }
  const entry = '/workflows/release?view=dependencies';
  const el = document.body.appendChild(document.createElement('div'));
  const root = createRoot(el);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  try {
    act(() =>
      root.render(
        h(
          MemoryRouter,
          { initialEntries: [entry] },
          h(
            Routes,
            {},
            h(Route, { path: '/workflows/:id', element: h(Editor) }),
            h(Route, { path: '/workflows', element: 'Library' }),
          ),
        ),
      ),
    );
    const click = (selector: string) =>
      act(() => el.querySelector<HTMLElement>(selector)!.click());
    const page = () => el.querySelector('section')!.dataset;
    click('#uses');
    expect(el.querySelector('#back')?.textContent).toBe(
      'Back to release workflow',
    );
    expect(page().owner).toBeUndefined();
    click('#step');
    expect(el.querySelector('#back')?.textContent).toBe(
      'Back to review workflow',
    );
    expect(page().viewport).toBeUndefined();
    click('#back');
    expect(page().url).toBe('/workflows/review');
    expect(page().viewport).toBe(JSON.stringify(viewport));
    click('#back');
    expect(page().url).toBe(entry);
    click('#uses');
    click('#caller');
    expect(page().url).toBe(entry);
    click('#back');
    expect(el.textContent).toBe('Library');
  } finally {
    act(() => root.unmount());
    el.remove();
    vi.unstubAllGlobals();
  }
});
