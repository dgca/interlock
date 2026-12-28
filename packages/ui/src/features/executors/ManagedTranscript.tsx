import { useEffect, useRef, useState } from 'react';
import {
  Button,
  Group,
  Pagination,
  Skeleton,
  Textarea,
} from '../../design-system';
import { CheckCircle2, Clock, ChevronRight } from 'lucide-react';
import type { ExecutorRequest, MessageReceipt } from '@interlock/core';
import { api, errorMessage } from '../../lib/api';
import { trpc, useQuery } from '../../lib/query';
import styles from './ManagedTranscript.module.css';
import { useManagedMessageDraft } from './managedMessageDrafts';

export function ManagedTranscript({
  executionId,
  current,
  opened = true,
  agentName,
  latestRequest,
}: {
  executionId: string;
  current: boolean;
  opened?: boolean;
  agentName?: string;
  latestRequest?: ExecutorRequest;
}) {
  const [cursor, setCursor] = useState<{ before?: number; after?: number }>({});
  const scroll = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const query = useQuery({
    ...trpc.executors.transcript.queryOptions({
      executionId,
      ...cursor,
      limit: 50,
    }),
    enabled: opened,
    refetchInterval:
      opened &&
      current &&
      cursor.before === undefined &&
      cursor.after === undefined
        ? 5000
        : false,
  });
  const page = query.data,
    loading = query.isFetching;
  const command =
    latestRequest?.kind === 'permission' &&
    latestRequest.title.endsWith('requests a command')
      ? latestRequest
      : undefined;
  const latest = () => {
    following.current = true;
    setCursor({});
    if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
    if (cursor.before === undefined && cursor.after === undefined)
      void query.refetch();
  };
  useEffect(() => {
    const region = scroll.current;
    if (!region) return;
    const observer = new ResizeObserver(() => {
      if (following.current) region.scrollTop = region.scrollHeight;
    });
    observer.observe(region);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!opened || !scroll.current || !page) return;
    if (cursor.before !== undefined || cursor.after === 0)
      scroll.current.scrollTop = 0;
    else if (following.current)
      scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [page, opened, cursor]);
  return (
    <div className={styles.conversation}>
      <div className={styles.history}>
        <div
          className={styles.scroll}
          ref={scroll}
          role="region"
          aria-label="Conversation messages"
          tabIndex={0}
          onScroll={(event) => {
            const el = event.currentTarget;
            following.current =
              el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          }}
        >
          {query.error && (
            <div role="alert" className={styles.error}>
              {errorMessage(query.error)}{' '}
              <Button variant="ghost" onClick={() => void query.refetch()}>
                Retry transcript
              </Button>
            </div>
          )}
          {!page && loading && (
            <Skeleton height={100} aria-label="Loading transcript" />
          )}
          {page && (
            <>
              {(page.gap || page.reason) && (
                <p role="status" className={styles.notice}>
                  {page.reason ??
                    'Older content was removed by transcript limits.'}
                  {page.omitted > 0
                    ? ` At least ${page.omitted} entries omitted.`
                    : ''}
                </p>
              )}
              <ol className={styles.entries} aria-label="Transcript entries">
                {page.items.map((entry) => (
                  <li key={entry.sequence} data-kind={entry.kind}>
                    {entry.kind === 'tool_call' ||
                    entry.kind === 'tool_result' ||
                    entry.kind === 'user' ? (
                      <details className={styles.tool}>
                        <summary>
                          <ChevronRight
                            className={styles.toolChevron}
                            size={14}
                            aria-hidden="true"
                          />
                          <span className={styles.toolName}>
                            {entry.kind === 'user' ? (
                              'Assignment prompt'
                            ) : (
                              <>
                                {entry.tool ?? 'Tool'}
                                <span>
                                  {entry.kind === 'tool_call'
                                    ? 'Call'
                                    : 'Result'}
                                </span>
                              </>
                            )}
                          </span>
                          <time dateTime={entry.at}>
                            {new Date(entry.at).toLocaleTimeString()}
                          </time>
                        </summary>
                        {entry.callId && (
                          <p className={styles.metadata}>Call {entry.callId}</p>
                        )}
                        <pre tabIndex={0}>{entry.text}</pre>
                      </details>
                    ) : (
                      <>
                        <div className={styles.entryHeading}>
                          <strong>
                            {entry.kind === 'assistant'
                              ? (agentName ?? 'Assistant')
                              : entry.kind === 'operator'
                                ? 'You'
                                : 'Activity'}
                          </strong>
                          <time dateTime={entry.at}>
                            {new Date(entry.at).toLocaleTimeString()}
                          </time>
                        </div>
                        <div className={styles.message}>{entry.text}</div>
                      </>
                    )}
                    {entry.truncated && (
                      <p className={styles.notice}>
                        Truncated
                        {entry.originalBytes
                          ? ` from ${entry.originalBytes.toLocaleString()} bytes`
                          : ''}
                        .
                      </p>
                    )}
                  </li>
                ))}
              </ol>
              {!page.items.length && (
                <p className={styles.empty}>
                  {page.gap
                    ? 'No transcript content remains within the retention policy.'
                    : page.capability === 'unavailable'
                      ? 'Conversation recording was unavailable for this attempt. Session links and progress are in Details.'
                      : 'Waiting for the agent’s first message…'}
                </p>
              )}
              {!page.newer && command && command.state !== 'cancelled' && (
                <div className={styles.command}>
                  {command.state === 'pending' ? (
                    <>
                      <Clock size={14} aria-hidden /> Waiting for command
                      approval
                    </>
                  ) : command.answer?.allow ? (
                    <>
                      <CheckCircle2 size={14} aria-hidden />
                      Command allowed once
                    </>
                  ) : (
                    'Command denied'
                  )}
                </div>
              )}
              {(!current || !page.messageAvailable) && (
                <p className={styles.metadata}>
                  {current
                    ? page.messageReason
                    : 'Messages can only be sent to the current active attempt.'}
                </p>
              )}
            </>
          )}
        </div>
        <nav
          hidden={
            !!page &&
            !page.older &&
            !page.newer &&
            cursor.before === undefined &&
            cursor.after === undefined
          }
          className={styles.navigation}
          aria-label="Transcript history"
        >
          {/* Cursor reads have no numbered pages. Server cursors drive each control. */}
          <Pagination.Root
            total={1}
            size={40}
            classNames={{ control: styles.pageControl }}
          >
            <Group gap="xs" justify="center">
              <Pagination.First
                aria-label="Oldest messages"
                title="Oldest messages"
                disabled={!page?.older || loading}
                onClick={() => {
                  following.current = false;
                  setCursor({ after: 0 });
                }}
              />
              <Pagination.Previous
                aria-label="Older messages"
                title="Older messages"
                disabled={!page?.older || loading}
                onClick={() => {
                  following.current = false;
                  setCursor({ before: page!.older! });
                }}
              />
              <Pagination.Next
                aria-label="Newer messages"
                title="Newer messages"
                disabled={!page?.newer || loading}
                onClick={() => {
                  following.current = true;
                  setCursor({ after: page!.newer! });
                }}
              />
              <Pagination.Last
                aria-label="Latest messages"
                title="Latest messages"
                disabled={loading}
                onClick={latest}
              />
            </Group>
          </Pagination.Root>
        </nav>
      </div>
      {current && (
        <Composer
          executionId={executionId}
          agentName={agentName}
          enabled={page?.messageAvailable ?? false}
          onRecorded={latest}
        />
      )}
    </div>
  );
}

export function TranscriptRecordingDetails({
  executionId,
  opened,
}: {
  executionId: string;
  opened: boolean;
}) {
  const query = useQuery({
    ...trpc.executors.transcript.queryOptions({ executionId, limit: 50 }),
    enabled: opened,
  });
  const page = query.data;
  return (
    <section className={styles.recording} aria-label="Transcript storage">
      <h3>Transcript storage</h3>
      {query.error && (
        <p role="alert" className={styles.error}>
          {errorMessage(query.error)}
        </p>
      )}
      {page && (
        <p className={styles.metadata}>
          {page.capability === 'conversation'
            ? 'Conversation capture'
            : page.capability === 'partial'
              ? 'Partial capture'
              : 'Recording unavailable'}{' '}
          · {page.retainedEntries.toLocaleString()} retained entries ·{' '}
          {(page.retainedBytes / 1024).toFixed(1)} KiB
        </p>
      )}
      <p className={styles.metadata}>
        Up to 2,000 entries and 10 MiB per execution, within a 256 MiB library
        budget. Entries expire 14 days after execution ends. Older content may
        be removed sooner.
      </p>
    </section>
  );
}
function Composer({
  executionId,
  agentName,
  enabled,
  onRecorded,
}: {
  executionId: string;
  enabled: boolean;
  agentName?: string;
  onRecorded: () => void;
}) {
  const { state, read, update } = useManagedMessageDraft(executionId);
  const { text, busy, receipt, error, requestId } = state;
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const acknowledge = (value: MessageReceipt) => {
    if (value.status === 'accepted') {
      update({ receipt: value, text: '', requestId: undefined });
      if (alive.current) onRecorded();
    } else if (value.status === 'failed') {
      update({ receipt: value, requestId: undefined });
    } else {
      update({ receipt: value });
    }
  };
  const check = async () => {
    const current = read();
    if (!current.requestId || current.busy) return;
    update({ busy: true, error: undefined });
    try {
      const result = await api.executors.receipt.query({
        executionId,
        requestId: current.requestId,
      });
      if (result.receipt) acknowledge(result.receipt);
      else if (result.receiptsPruned) {
        update({
          error:
            'Delivery receipts for this ended execution were pruned. This request cannot be resent.',
        });
      } else {
        update({
          requestId: undefined,
          error:
            'The server has no delivery receipt. The message was not dispatched.',
        });
      }
    } catch {
      update({
        error:
          'Delivery status is unavailable. Check again before sending another message.',
      });
    } finally {
      update({ busy: false });
    }
  };
  const send = async () => {
    const current = read();
    if (!enabled || current.busy || current.requestId || !current.text.trim())
      return;
    const request = { requestId: crypto.randomUUID(), message: current.text };
    update({
      requestId: request.requestId,
      busy: true,
      error: undefined,
      receipt: undefined,
    });
    try {
      const value = (await api.executors.manage.mutate({
        action: 'message',
        executionId,
        ...request,
        source: 'ui',
        operator: 'local-user',
      })) as MessageReceipt;
      acknowledge(value);
    } catch {
      // Retain the exact request across views, even if delivery is unknown.
      update({
        error:
          'Delivery is unconfirmed. Check its status before sending again.',
      });
    } finally {
      update({ busy: false });
    }
  };
  if (!enabled && !receipt && !requestId && !text) return null;
  return (
    <div className={styles.composer}>
      {(enabled || receipt || requestId || text) && (
        <Textarea
          aria-label="Message agent"
          value={text}
          maxLength={4000}
          minRows={2}
          maxRows={5}
          placeholder={`Message ${agentName ?? 'agent'}…`}
          autosize
          disabled={!enabled || busy || !!requestId}
          onChange={(e) => update({ text: e.currentTarget.value })}
        />
      )}
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      {receipt && (
        <p role="status" className={styles.metadata}>
          {receipt.status === 'accepted'
            ? 'Message accepted by the harness.'
            : receipt.status === 'unknown'
              ? 'Delivery is unknown. This request will not be resent.'
              : receipt.status === 'pending'
                ? 'Waiting for delivery confirmation.'
                : (receipt.reason ?? 'Message was not sent.')}
        </p>
      )}
      <Group gap="xs" justify="flex-end">
        {requestId ? (
          <>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => void check()}
            >
              Check delivery
            </Button>
            {receipt?.status === 'unknown' && (
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => {
                  update({
                    requestId: undefined,
                    text: '',
                    receipt: undefined,
                    error: undefined,
                  });
                }}
              >
                Write another message
              </Button>
            )}
          </>
        ) : (
          enabled && (
            <Button
              variant="primary"
              disabled={busy || !text.trim()}
              onClick={() => void send()}
            >
              {busy ? 'Sending…' : 'Send message'}
            </Button>
          )
        )}
      </Group>
    </div>
  );
}
