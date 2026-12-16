import {
  Check,
  Copy,
  FileCode,
  FileText,
  GitBranch,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import {
  ActionIcon,
  Badge,
  CopyButton,
  Group,
  Stack,
} from '../../design-system';
import type { Json } from '@interlock/core';
import type { api } from '../../lib/api';
import classes from './Boards.module.css';
import { MarkdownContent } from './MarkdownContent';

type Detail = Awaited<ReturnType<typeof api.requests.get.query>>;
const languages = {
  javascript: 'JavaScript',
  bash: 'Bash',
  'permission-policy': 'Policy',
};

const hexRevision = /^[0-9a-f]{16,}$/i;

function formatRevision(revision: string) {
  return hexRevision.test(revision)
    ? { label: `Rev ${revision.slice(0, 8)}`, isHash: true }
    : { label: revision, isHash: false };
}

/** Outcome of an approved Script or permission policy request. */
const approvedLabel = (detail: Extract<Detail, { kind: 'scriptApproval' }>) =>
  detail.script.language === 'permission-policy'
    ? detail.policyDetails?.workspace?.hooks.length
      ? 'Policy, worktree, and hooks approved'
      : detail.policyDetails?.workspace
        ? 'Policy and worktree approved'
        : 'Policy approved'
    : 'Script approved';

/** The receipt for an accepted request. */
export function decision(detail: Detail) {
  if (detail.kind === 'human' && typeof detail.value === 'string') {
    const value =
      detail.value.length > 100
        ? detail.value.slice(0, 100) + '…'
        : detail.value;
    return `Accepted “${value}”`;
  }
  if (
    detail.kind === 'human' &&
    detail.answer.kind === 'choice' &&
    detail.value &&
    typeof detail.value === 'object' &&
    'choice' in detail.value
  ) {
    const label = detail.answer.choices.find(
      (choice) => choice.value === (detail.value as { choice: Json }).choice,
    )?.label;
    if (label === 'Approve') return 'Approved';
    if (label === 'Request changes') return 'Changes requested';
    return label ? `Answer accepted: ${label}` : 'Answer accepted';
  }
  if (detail.kind === 'permission')
    return detail.request.answer?.allow ? 'Allowed once' : 'Denied';
  if (detail.kind === 'model') return 'Replacement model recorded';
  if (detail.kind === 'recovery')
    return detail.recoveryKind === 'auth'
      ? 'Sign-in confirmed; step resumed'
      : 'Stop confirmed';
  if (detail.kind === 'scriptApproval') return approvedLabel(detail);
  return 'Answer accepted';
}

/** Material a person reviews before answering: Human input evidence or Script/policy approval details. */
export function RequestEvidence({ detail }: { detail: Detail }) {
  if (detail.kind === 'scriptApproval') {
    const policy = detail.policyDetails;
    if (policy) {
      return (
        <Stack gap="sm">
          <section className={classes.evidence}>
            <Group gap="xs" className={classes.evidenceHeader}>
              <ShieldCheck size={16} aria-hidden="true" />
              <h3>Allowed actions</h3>
              <Badge color="gray" variant="light">
                Permission policy
              </Badge>
            </Group>
            <ul className={classes.policyList}>
              {policy.rules.map((rule, index) => (
                <li key={index}>{rule}</li>
              ))}
            </ul>
          </section>
          <section className={classes.evidence}>
            <Group gap="xs" className={classes.evidenceHeader}>
              <GitBranch size={16} aria-hidden="true" />
              <h3>Managed worktree</h3>
            </Group>
            {policy.workspace ? (
              <dl className={classes.policyMeta}>
                <div>
                  <dt>Repository</dt>
                  <dd>
                    <code>{policy.workspace.repository}</code>
                  </dd>
                </div>
                <div>
                  <dt>Base ref</dt>
                  <dd>
                    <code>{policy.workspace.baseRef}</code>
                  </dd>
                </div>
                <div>
                  <dt>Branch</dt>
                  <dd>
                    <code>{policy.workspace.branch}</code>
                  </dd>
                </div>
              </dl>
            ) : (
              <p className={classes.reviewText}>
                No managed worktree: every action still asks.
              </p>
            )}
          </section>
          {policy.workspace && policy.workspace.hooks.length > 0 && (
            <section className={classes.evidence}>
              <Group gap="xs" className={classes.evidenceHeader}>
                <Terminal size={16} aria-hidden="true" />
                <h3>Workspace hooks</h3>
              </Group>
              <Stack gap="sm">
                {policy.workspace.hooks.map((hook) => (
                  <div key={hook.name} className={classes.hookBlock}>
                    <Group gap="xs" mb={6}>
                      <span className={classes.hookTitle}>{hook.label}</span>
                      <Badge color="gray" variant="light">
                        {languages[hook.language]}
                      </Badge>
                    </Group>
                    <pre tabIndex={0} aria-label={`${hook.label} command`}>
                      {hook.command}
                    </pre>
                  </div>
                ))}
              </Stack>
            </section>
          )}
        </Stack>
      );
    }
    return (
      <section className={classes.evidence}>
        <Group gap="xs" className={classes.evidenceHeader}>
          <FileCode size={16} aria-hidden="true" />
          <h3>{detail.script.label}</h3>
          <Badge color="gray" variant="light">
            {languages[detail.script.language]}
          </Badge>
        </Group>
        <pre tabIndex={0} aria-label={`${detail.script.label} code`}>
          {detail.script.command}
        </pre>
      </section>
    );
  }
  if (detail.kind !== 'human' || !detail.evidence) return null;
  const rev = detail.evidence.revision
    ? formatRevision(detail.evidence.revision)
    : undefined;
  return (
    <section className={classes.evidence}>
      <Group gap="xs" className={classes.evidenceHeader}>
        <FileText size={16} aria-hidden="true" />
        <h3>{detail.evidence.title}</h3>
        {rev && detail.evidence.revision && (
          <Group gap={4} ml="auto">
            <Badge
              color="blue"
              variant="light"
              tt="none"
              title={rev.isHash ? detail.evidence.revision : undefined}
            >
              {rev.label}
            </Badge>
            {rev.isHash && (
              <CopyButton value={detail.evidence.revision}>
                {({ copied, copy }) => (
                  <ActionIcon
                    variant="subtle"
                    color="gray"
                    aria-label={
                      copied
                        ? 'Copied full revision hash'
                        : 'Copy full revision hash'
                    }
                    title={
                      copied
                        ? 'Copied full revision hash'
                        : 'Copy full revision hash'
                    }
                    onClick={copy}
                  >
                    {copied ? <Check size={14} /> : <Copy size={14} />}
                  </ActionIcon>
                )}
              </CopyButton>
            )}
          </Group>
        )}
      </Group>
      <div
        className={classes.evidenceBody}
        tabIndex={0}
        role="region"
        aria-label={detail.evidence.title}
      >
        <MarkdownContent>{detail.evidence.content}</MarkdownContent>
      </div>
    </section>
  );
}
