import { useId, useRef, useState, type FormEvent } from 'react';
import {
  ActionError,
  Alert,
  Badge,
  Button,
  CopyButton,
  EmptyState,
  Group,
  Modal,
  ModalBody,
  ModalFooter,
  PageHeader,
  Placeholder,
  Radio,
  Stack,
  Switch,
  Text,
  TextInput,
  workspacePage,
} from '../../design-system';
import {
  AlertTriangle,
  Check,
  Copy,
  Plus,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import type { AccessTokenScope, AccessTokenSummary } from '@interlock/core';
import { api, errorMessage } from '../../lib/api';
import { useHostedPrincipal } from '../../lib/auth';
import { trpc, useQuery, useQueryClient } from '../../lib/query';
import {
  ListTable,
  ListTableRow,
  ListTableSkeleton,
  type ListTableLayout,
} from '../../components/ListTable/ListTable';
import styles from './Tokens.module.css';

const tokenTable: ListTableLayout = {
  minWidth: 560,
  columns: [
    { label: 'Name' },
    { label: 'Scope', width: '104px', compactWidth: '90px' },
    { label: 'Last used', width: '140px', compactWidth: '112px' },
    { label: 'Created', width: '140px', compactWidth: '112px' },
    { label: 'Action', fitContent: true },
  ],
};

const scopeOptions: readonly {
  value: AccessTokenScope;
  label: string;
  description: string;
}[] = [
  {
    value: 'execute',
    label: 'execute',
    description:
      'Claim and submit agent work, renew leases, and read assigned runs.',
  },
  {
    value: 'author',
    label: 'author',
    description:
      'Edit and publish workflows, prompts, variables, and test suites.',
  },
  {
    value: 'operate',
    label: 'operate',
    description:
      'Start, inspect, retry, and cancel runs, and answer approval requests.',
  },
  {
    value: 'admin',
    label: 'admin',
    description:
      'Full access, including managing access tokens and instance settings.',
  },
];

const scopeColors: Record<AccessTokenScope, string> = {
  execute: 'gray',
  author: 'violet',
  operate: 'teal',
  admin: 'blue',
};

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatLastUsed(iso: string): string {
  const timestamp = Date.parse(iso);
  if (Number.isNaN(timestamp)) return formatDate(iso);
  const diffMs = Date.now() - timestamp;
  if (diffMs < 60_000) return 'Just now';
  if (diffMs < 3_600_000) return `${Math.floor(diffMs / 60_000)}m ago`;
  if (diffMs < 86_400_000) return `${Math.floor(diffMs / 3_600_000)}h ago`;
  return formatDate(iso);
}

function TokenRowsSkeleton() {
  return (
    <ListTableSkeleton {...tokenTable} label="Loading access tokens…">
      <Placeholder h={14} w="60%" />
      <Placeholder h={18} w={62} />
      <Placeholder h={12} w={76} />
      <Placeholder h={12} w={84} />
      <Placeholder h={40} w={76} />
    </ListTableSkeleton>
  );
}

export function Tokens() {
  const principal = useHostedPrincipal();
  const connectionQuery = useQuery({
    ...trpc.connection.queryOptions(),
    enabled: false,
  });
  const localUnauthenticated = Boolean(
    connectionQuery.data &&
    !connectionQuery.data.hosted &&
    !connectionQuery.data.requireToken,
  );
  const isNonAdmin = Boolean(principal && principal.scope !== 'admin');
  const [includeRevoked, setIncludeRevoked] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [revokeError, setRevokeError] = useState('');
  const revokingRef = useRef(false);
  const createTrigger = useRef<HTMLButtonElement>(null);
  const queryClient = useQueryClient();

  const query = useQuery({
    ...trpc.tokens.list.queryOptions({ includeRevoked }),
    enabled: !isNonAdmin && !localUnauthenticated,
  });

  if (localUnauthenticated) {
    return (
      <section className={workspacePage.page}>
        <PageHeader title="Access tokens" />
        <div className={workspacePage.content}>
          <Alert icon={<ShieldAlert size={16} />} title="Token auth is off">
            Access tokens apply only in hosted mode or when
            INTERLOCK_REQUIRE_TOKEN=1 is enabled.
          </Alert>
        </div>
      </section>
    );
  }

  if (isNonAdmin && principal) {
    return (
      <section className={workspacePage.page}>
        <PageHeader title="Access tokens" />
        <div className={workspacePage.content}>
          <Alert
            icon={<ShieldAlert size={16} />}
            title="Admin access required"
            color="yellow"
          >
            Managing access tokens requires an admin token. You are signed in as{' '}
            <strong>{principal.name}</strong> ({principal.scope}).
          </Alert>
        </div>
      </section>
    );
  }

  const tokens = query.data;
  const error = query.error ? errorMessage(query.error) : '';
  const loading = !tokens && !error;

  const handleRevoke = async (id: string) => {
    if (revokingRef.current) return;
    revokingRef.current = true;
    setRevokingId(id);
    setRevokeError('');
    try {
      await api.tokens.revoke.mutate({ id });
      setConfirmRevokeId(null);
      await queryClient.invalidateQueries(trpc.tokens.list.queryFilter());
    } catch (err) {
      setRevokeError(errorMessage(err));
    } finally {
      revokingRef.current = false;
      setRevokingId(null);
    }
  };

  return (
    <section className={workspacePage.page} aria-busy={query.isFetching}>
      <PageHeader
        title="Access tokens"
        controls={
          <Switch
            label="Show revoked"
            size="xs"
            checked={includeRevoked}
            onChange={(event) => {
              setIncludeRevoked(event.currentTarget.checked);
              setConfirmRevokeId(null);
              setRevokeError('');
            }}
          />
        }
        actions={
          <Button
            ref={createTrigger}
            variant="primary"
            leftSection={<Plus size={14} />}
            onClick={() => setCreateOpen(true)}
          >
            Create token
          </Button>
        }
      />
      <div className={workspacePage.content}>
        {error && (
          <Alert
            icon={<XCircle size={16} />}
            title={
              tokens
                ? 'Could not refresh access tokens'
                : 'Could not load access tokens'
            }
            color="red"
            mb="lg"
          >
            <Stack gap="xs" align="flex-start">
              <Text size="sm">{error}</Text>
              {tokens && (
                <Text size="xs" c="dimmed">
                  Showing the last loaded tokens.
                </Text>
              )}
              <Button
                variant="ghost"
                onClick={() => void query.refetch({ cancelRefetch: false })}
              >
                Retry
              </Button>
            </Stack>
          </Alert>
        )}

        {revokeError && (
          <Alert
            icon={<XCircle size={16} />}
            title="Could not revoke token"
            color="red"
            mb="lg"
          >
            {revokeError}
          </Alert>
        )}

        {loading ? (
          <TokenRowsSkeleton />
        ) : tokens && tokens.length > 0 ? (
          <ListTable {...tokenTable} label="Access tokens">
            {tokens.map((token) => (
              <TokenRow
                key={token.id}
                token={token}
                confirming={confirmRevokeId === token.id}
                revoking={revokingId === token.id}
                busy={revokingId !== null}
                onRequestRevoke={() => {
                  setConfirmRevokeId(token.id);
                  setRevokeError('');
                }}
                onCancelRevoke={() => {
                  setConfirmRevokeId(null);
                  setRevokeError('');
                }}
                onConfirmRevoke={() => void handleRevoke(token.id)}
              />
            ))}
          </ListTable>
        ) : (
          tokens && (
            <EmptyState
              title={
                includeRevoked
                  ? 'No access tokens yet'
                  : 'No active access tokens'
              }
              description="Create a scoped token for an agent, runner, or teammate. The bootstrap api-token remains active with admin scope."
            >
              <Button variant="secondary" onClick={() => setCreateOpen(true)}>
                Create token
              </Button>
            </EmptyState>
          )
        )}
      </div>

      {createOpen && (
        <CreateTokenModal
          returnFocusTo={() => createTrigger.current}
          onCreated={() => {
            void queryClient.invalidateQueries(trpc.tokens.list.queryFilter());
          }}
          onClose={() => setCreateOpen(false)}
        />
      )}
    </section>
  );
}

function TokenRow({
  token,
  confirming,
  revoking,
  busy,
  onRequestRevoke,
  onCancelRevoke,
  onConfirmRevoke,
}: {
  token: AccessTokenSummary;
  confirming: boolean;
  revoking: boolean;
  busy: boolean;
  onRequestRevoke: () => void;
  onCancelRevoke: () => void;
  onConfirmRevoke: () => void;
}) {
  return (
    <ListTableRow>
      <span className={styles.nameCell}>
        <strong className={token.revokedAt ? styles.revokedName : undefined}>
          {token.name}
        </strong>
      </span>
      <Badge variant="light" color={scopeColors[token.scope]} size="sm">
        {token.scope}
      </Badge>
      {token.lastUsedAt ? (
        <time
          className={styles.date}
          dateTime={token.lastUsedAt}
          title={new Date(token.lastUsedAt).toLocaleString()}
        >
          {formatLastUsed(token.lastUsedAt)}
        </time>
      ) : (
        <span className={styles.muted}>Never</span>
      )}
      <time
        className={styles.date}
        dateTime={token.createdAt}
        title={new Date(token.createdAt).toLocaleString()}
      >
        {formatDate(token.createdAt)}
      </time>
      {token.revokedAt ? (
        <div className={styles.revokedStatus}>
          <Badge variant="light" color="red" size="sm">
            Revoked
          </Badge>
          <time
            className={styles.revokedDate}
            dateTime={token.revokedAt}
            title={new Date(token.revokedAt).toLocaleString()}
          >
            {formatDate(token.revokedAt)}
          </time>
        </div>
      ) : confirming ? (
        <Group gap="xs" wrap="nowrap" className={styles.actionGroup}>
          <Button
            variant="danger"
            loading={revoking}
            disabled={busy}
            onClick={onConfirmRevoke}
          >
            Revoke
          </Button>
          <Button
            variant="ghost"
            autoFocus
            disabled={busy}
            onClick={onCancelRevoke}
          >
            Cancel
          </Button>
        </Group>
      ) : (
        <Button
          variant="ghost"
          color="red"
          disabled={busy}
          aria-label={`Revoke ${token.name}`}
          onClick={onRequestRevoke}
        >
          Revoke
        </Button>
      )}
    </ListTableRow>
  );
}

function CreateTokenModal({
  onCreated,
  onClose,
  returnFocusTo,
}: {
  onCreated: () => void;
  onClose: () => void;
  returnFocusTo: () => HTMLElement | null;
}) {
  const formId = useId();
  const [name, setName] = useState('');
  const [scope, setScope] = useState<AccessTokenScope>('execute');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [created, setCreated] = useState<{
    token: AccessTokenSummary;
    secret: string;
  } | null>(null);

  const handleClose = () => {
    if (creating) return;
    setCreated(null);
    setName('');
    setScope('execute');
    setError('');
    onClose();
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || creating) return;
    setCreating(true);
    setError('');
    try {
      const result = await api.tokens.create.mutate({
        name: trimmed,
        scope,
      });
      setCreated(result);
      onCreated();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setCreating(false);
    }
  };

  if (created) {
    return (
      <Modal
        title="Token created"
        onClose={handleClose}
        returnFocusTo={returnFocusTo}
      >
        <ModalBody>
          <Stack gap="md">
            <Alert icon={<AlertTriangle size={16} />} color="yellow">
              Copy this token now — it won&apos;t be shown again.
            </Alert>
            <Group gap="xs" align="center">
              <Text size="sm" fw={500}>
                {created.token.name}
              </Text>
              <Badge
                variant="light"
                color={scopeColors[created.token.scope]}
                size="sm"
              >
                {created.token.scope}
              </Badge>
            </Group>
            <div className={styles.secretRow}>
              <input
                type="text"
                readOnly
                spellCheck={false}
                autoComplete="off"
                aria-label="Generated token secret"
                className={styles.secretInput}
                value={created.secret}
                onFocus={(event) => event.currentTarget.select()}
              />
              <CopyButton value={created.secret} timeout={2000}>
                {({ copied, copy }) => (
                  <Button
                    type="button"
                    variant="secondary"
                    leftSection={
                      copied ? <Check size={14} /> : <Copy size={14} />
                    }
                    onClick={copy}
                  >
                    {copied ? 'Copied' : 'Copy'}
                  </Button>
                )}
              </CopyButton>
            </div>
          </Stack>
        </ModalBody>
        <ModalFooter>
          <Button variant="primary" onClick={handleClose}>
            Done
          </Button>
        </ModalFooter>
      </Modal>
    );
  }

  return (
    <Modal
      title="Create access token"
      onClose={handleClose}
      busy={creating}
      returnFocusTo={returnFocusTo}
    >
      <ModalBody>
        <form
          id={formId}
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
        >
          <Stack gap="md">
            <TextInput
              label="Token name"
              placeholder="e.g. laptop-codex or alice"
              maxLength={120}
              required
              data-autofocus
              disabled={creating}
              value={name}
              onChange={(event) => setName(event.currentTarget.value)}
            />
            <Radio.Group
              label="Scope"
              value={scope}
              onChange={(value) => setScope(value)}
            >
              <div className={styles.scopeList}>
                {scopeOptions.map((option) => (
                  <Radio
                    key={option.value}
                    value={option.value}
                    label={option.label}
                    description={option.description}
                    disabled={creating}
                  />
                ))}
              </div>
            </Radio.Group>
            <ActionError message={error} />
          </Stack>
        </form>
      </ModalBody>
      <ModalFooter>
        <Button variant="secondary" disabled={creating} onClick={handleClose}>
          Cancel
        </Button>
        <Button
          type="submit"
          form={formId}
          variant="primary"
          loading={creating}
          disabled={!name.trim() || creating}
        >
          Create token
        </Button>
      </ModalFooter>
    </Modal>
  );
}
