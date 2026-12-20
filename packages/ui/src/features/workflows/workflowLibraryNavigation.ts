import type { Viewport } from '@xyflow/react';
import { useLayoutEffect, useRef, type MouseEvent } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router';
import type { ChildFilters } from './WorkflowChildren';
import type { LibraryFolder } from './WorkflowFolderSelect';
import { paths } from '../../routes/paths';

export function workflowLibraryFilters(search: URLSearchParams) {
  return {
    query: search.get('q') ?? '',
    archived: search.get('tab') === 'archived',
    all: search.get('view') === 'all',
    folderId: search.get('folder') || undefined,
  };
}

type Filters = ReturnType<typeof workflowLibraryFilters>;
function librarySearch(filters: Filters) {
  const params = new URLSearchParams();
  if (filters.query) params.set('q', filters.query);
  if (filters.all) params.set('view', 'all');
  if (filters.archived) params.set('tab', 'archived');
  if (filters.folderId) params.set('folder', filters.folderId);
  return params;
}

export function workflowFolderPath(folderId?: string | null, archived = false) {
  const search = librarySearch({
    query: '',
    all: false,
    archived,
    folderId: folderId ?? undefined,
  });
  return paths.workflows + (search.size ? '?' + search.toString() : '');
}

type Origin = { key: string; search: string; folderName?: string };
type LibraryState = { restoreLibraryKey?: string; folderOrigin?: Origin };

// Preserve one return point per level, including Browser Back. The sidebar link
// has no origin and gets a fresh key, so it always resets the library.
type Position = { key: string; target: string; top: number };
let lastFolder: Position | undefined;
let lastWorkflow: Position | undefined;

function backLabel(origin: Origin) {
  const filters = workflowLibraryFilters(new URLSearchParams(origin.search));
  if (filters.query.trim()) return 'Back to search results';
  if (filters.all) return 'Back to all workflows';
  if (origin.folderName) return 'Back to ' + origin.folderName;
  return filters.archived ? 'Back to archived workflows' : 'Back to workflows';
}

export function useWorkflowOrigin(folders: readonly LibraryFolder[] = []) {
  const location = useLocation();
  const state = location.state as LibraryState | null;
  const key = state?.restoreLibraryKey ?? location.key;
  const filters = workflowLibraryFilters(new URLSearchParams(location.search));
  const folder = folders.find((entry) => entry.id === filters.folderId);
  const origin = { key, search: location.search, folderName: folder?.name };
  return { workflowLibrary: origin, folderOrigin: state?.folderOrigin };
}

export function useWorkflowLibraryNavigation(
  folders: readonly LibraryFolder[] = [],
) {
  const [search, setSearch] = useSearchParams();
  const navigate = useNavigate();
  const { workflowLibrary: origin, folderOrigin } = useWorkflowOrigin(folders);
  const filters = workflowLibraryFilters(search);
  const folder = folders.find((entry) => entry.id === filters.folderId);
  const { key } = origin;
  const panelRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const restore = [lastWorkflow, lastFolder].find(
      (entry) => entry?.key === key,
    );
    panel.scrollTop = restore?.top ?? 0;
    if (!restore) return;
    const link = Array.from(
      panel.querySelectorAll<HTMLAnchorElement>('a[data-library-link]'),
    ).find((el) => el.dataset.libraryLink === restore.target);
    link?.focus({ preventScroll: true });
  }, [key]);

  function remember(target: string, kind: 'workflow' | 'folder') {
    return {
      'data-library-link': target,
      onClick: (event: MouseEvent<HTMLAnchorElement>) => {
        if (
          event.button ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        )
          return;
        const position = { key, target, top: panelRef.current?.scrollTop ?? 0 };
        if (kind === 'workflow') lastWorkflow = position;
        else lastFolder = position;
      },
    };
  }

  function linkProps(id: string, row?: string) {
    return {
      to: paths.workflow(id),
      state: { workflowLibrary: origin, folderOrigin },
      ...remember(JSON.stringify([id, row]), 'workflow'),
    };
  }

  function folderProps(id?: string, row?: string) {
    return {
      to: workflowFolderPath(id, filters.archived),
      state: id ? { folderOrigin: origin } : null,
      ...remember(JSON.stringify(['folder', id, row]), 'folder'),
    };
  }

  return {
    ...filters,
    folder,
    folderProps,
    linkProps,
    panelRef,
    folderBackLabel: folderOrigin
      ? backLabel(folderOrigin)
      : 'Back to workflows',
    exitFolder: () =>
      void navigate(
        { pathname: paths.workflows, search: folderOrigin?.search ?? '' },
        { state: { restoreLibraryKey: folderOrigin?.key } },
      ),
    setFilters: (next: Partial<Filters>) =>
      setSearch(librarySearch({ ...filters, ...next }), {
        state: 'folderId' in next ? null : { folderOrigin },
        replace: next.query !== undefined,
        // The URL controls the input. Don't defer its value or reset the caret.
        flushSync: next.query !== undefined,
      }),
  };
}

type View = { viewport?: Viewport; childFilters?: ChildFilters };
type Visit = {
  id: string;
  name: string;
  search: string;
  view?: View;
  pinForNode?: string;
};

type EditorState = {
  workflowLibrary?: Origin;
  folderOrigin?: Origin;
  trail?: Visit[];
  view?: View;
  pinForNode?: string;
};

export function useWorkflowEditorNavigation(
  workflowId: string,
  name: string,
  ownerWorkflowId?: string | null,
) {
  const navigate = useNavigate();
  const location = useLocation();
  const state = (location.state as EditorState | null) ?? {};
  const { workflowLibrary, folderOrigin, trail = [] } = state;
  const previous = trail.at(-1);
  // Only creating a workflow from a step can offer a return-and-pin action.
  // A regular visit, including one from the owner, carries no step ID.
  const pinForNode =
    previous && (!ownerWorkflowId || previous.id === ownerWorkflowId)
      ? state.pinForNode
      : undefined;
  const ownerId = ownerWorkflowId ?? (pinForNode ? previous?.id : undefined);
  // Keep live pan and search changes local to the visit. A navigation
  // snapshots them without writing to history on every move or keystroke.
  const live = useRef<{ id: string; view: View } | null>(null);
  function currentView() {
    return live.current?.id === workflowId ? live.current.view : state.view;
  }
  function remember(change: View) {
    live.current = { id: workflowId, view: { ...currentView(), ...change } };
  }

  function returnTo(index: number) {
    const visit = trail[index];
    return {
      to: paths.workflow(visit.id) + visit.search,
      state: {
        workflowLibrary,
        folderOrigin,
        trail: trail.slice(0, index),
        view: visit.view,
        pinForNode: visit.pinForNode,
      },
    };
  }

  function destination(id: string, reference?: string) {
    // Following a reference back to an earlier workflow unwinds the path.
    // In particular, Uses → Used by must not create a loop.
    const index = trail.findIndex((visit) => visit.id === id);
    if (index !== -1) return returnTo(index);
    if (id === workflowId) return { to: paths.workflow(id), state };
    const visit: Visit = {
      id: workflowId,
      name,
      search: location.search,
      view: currentView(),
      pinForNode,
    };
    return {
      to: paths.workflow(id),
      state: {
        workflowLibrary,
        folderOrigin,
        trail: [...trail, visit],
        pinForNode: reference,
      },
    };
  }

  function openWorkflow(id: string, reference?: string) {
    const { to, state } = destination(id, reference);
    void navigate(to, { state });
  }

  function goBack() {
    if (previous) return openWorkflow(previous.id);
    if (workflowLibrary) {
      void navigate(
        { pathname: paths.workflows, search: workflowLibrary.search },
        { state: { restoreLibraryKey: workflowLibrary.key, folderOrigin } },
      );
    } else void navigate(paths.workflows);
  }

  return {
    ownerId,
    pinForNode,
    openWorkflow,
    goBack,
    label: previous
      ? 'Back to ' + previous.name
      : workflowLibrary
        ? backLabel(workflowLibrary)
        : 'Back to workflows',
    linkProps: (id: string) => destination(id),
    childProps: {
      initialFilters: state.view?.childFilters,
      onFiltersChange: (childFilters: ChildFilters) =>
        remember({ childFilters }),
    },
    canvasProps: {
      fitView: !state.view?.viewport,
      defaultViewport: state.view?.viewport,
      onViewportChange: (viewport: Viewport) => remember({ viewport }),
    },
  };
}
