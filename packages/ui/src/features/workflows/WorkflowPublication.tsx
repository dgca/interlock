import { Link } from 'react-router';
import type { WorkflowCatalogEntry } from '@interlock/core';
import { Pencil } from 'lucide-react';
import { Anchor, Badge } from '../../design-system';
import classes from './WorkflowPublication.module.css';

type Publication = Pick<
  WorkflowCatalogEntry,
  'latestVersion' | 'draftMatchesLatest'
>;

export function WorkflowPublicationBadge({
  workflow,
}: {
  workflow: Publication;
}) {
  const { latestVersion, draftMatchesLatest } = workflow;
  if (!latestVersion)
    return (
      <Badge variant="light" color="gray">
        Draft
      </Badge>
    );
  if (draftMatchesLatest === false)
    return (
      <Badge variant="light" color="yellow">
        Unpublished changes
      </Badge>
    );
  if (draftMatchesLatest === true)
    return (
      <Badge variant="light" color="green">
        Published
      </Badge>
    );
  // The latest version can be known while its definition is unavailable.
  return (
    <Badge variant="light" color="gray">
      Draft saved
    </Badge>
  );
}

export function WorkflowEditorStatus({
  workflow,
  dirty,
  savingLayout,
  parentLink,
}: {
  workflow: Publication;
  dirty: boolean;
  savingLayout: boolean;
  parentLink?: { name: string; to: string; state: unknown };
}) {
  const { latestVersion, draftMatchesLatest } = workflow;
  return (
    <div className={classes.status}>
      {dirty ? (
        <span className={classes.dirty}>
          <Pencil size={14} aria-hidden="true" />
          Unsaved changes
        </span>
      ) : (
        <WorkflowPublicationBadge workflow={workflow} />
      )}
      <span>
        ·{' '}
        {!latestVersion
          ? 'No published version'
          : dirty
            ? `v${latestVersion} published`
            : draftMatchesLatest === false
              ? 'Draft saved'
              : `v${latestVersion}`}
      </span>
      {parentLink && (
        <span>
          · Child of{' '}
          <Anchor
            component={Link}
            to={parentLink.to}
            state={parentLink.state}
            underline="hover"
            fz="inherit"
          >
            {parentLink.name}
          </Anchor>
        </span>
      )}
      {savingLayout && <span>· Saving layout…</span>}
    </div>
  );
}
