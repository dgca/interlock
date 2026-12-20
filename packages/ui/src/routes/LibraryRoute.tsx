import { lazy, Suspense } from 'react';
import { useNavigate, useOutletContext } from 'react-router';
import type { AppContext } from '../App';
import { WorkspaceReads, workspaceRead } from '../components/WorkspaceReads';
import { workflowCardQuery } from '../features/workflows/workflowListConfig';
import { useWorkflowOrigin } from '../features/workflows/workflowLibraryNavigation';
import { trpc, useQuery } from '../lib/query';
import { RouteSkeleton } from './RouteSkeleton';
import { paths } from './paths';

const WorkflowLibrary = lazy(() =>
  import('../features/workflows/WorkflowLibrary').then((m) => ({
    default: m.WorkflowLibrary,
  })),
);

export function LibraryRoute() {
  const { act, onSaved } = useOutletContext<AppContext>();
  const catalog = useQuery(
    trpc.workflows.catalog.queryOptions(workflowCardQuery()),
  );
  const folders = useQuery(trpc.workflows.folders.queryOptions());
  const origin = useWorkflowOrigin(folders.data);
  const workflowsRead = workspaceRead('workflows', catalog);
  const navigate = useNavigate();
  return (
    <WorkspaceReads
      reads={[workflowsRead, workspaceRead('folders', folders)]}
      subject="workflows"
      title="Workflows"
      loading={<RouteSkeleton subject="workflows" />}
    >
      <Suspense fallback={<RouteSkeleton subject="workflows" />}>
        <WorkflowLibrary
          folders={folders.data ?? []}
          workflows={catalog.data ?? []}
          onSaved={onSaved}
          act={act}
          onOpen={(id) =>
            void navigate(paths.workflow(id), {
              state: origin,
            })
          }
        />
      </Suspense>
    </WorkspaceReads>
  );
}
