import { Folder, House } from 'lucide-react';
import { Select } from '../../design-system';
import { trpc, useQuery } from '../../lib/query';
import {
  WorkspaceReadWarning,
  workspaceRead,
} from '../../components/WorkspaceReads';

export type LibraryFolder = { id: string; name: string };

export function WorkflowFolderSelect({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (id: string | null) => void;
}) {
  const folders = useQuery(trpc.workflows.folders.queryOptions());
  return (
    <>
      <Select
        label="Location"
        leftSection={value ? <Folder size={16} /> : <House size={16} />}
        value={value ?? ''}
        allowDeselect={false}
        data={[
          { value: '', label: 'Workflows' },
          ...(folders.data ?? []).map((f) => ({ value: f.id, label: f.name })),
        ]}
        disabled={!folders.data}
        onChange={(id) => onChange(id || null)}
      />
      <WorkspaceReadWarning
        inline
        reads={[workspaceRead('folders', folders)]}
      />
    </>
  );
}
