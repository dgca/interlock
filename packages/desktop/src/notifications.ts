import type { Engine } from '@interlock/runtime';
import type { Store } from '@interlock/storage';
import { createClient } from '@interlock/client';
import {
  requestKey,
  runDisplayTitle,
  type RequestSummary,
  type RequestTarget,
  type Run,
} from '@interlock/core';

export interface FailedRunItem {
  id: string;
  title?: string;
  error?: string;
}

export interface AttentionSnapshot {
  attentionRequests: (RequestSummary & { context?: string })[];
  failedRuns: FailedRunItem[];
}

export type NotificationItem = { title: string; body: string } & (
  | { kind: 'attention'; target: RequestTarget }
  | { kind: 'failed'; runId: string }
);

export interface AttentionTrackerOptions {
  snapshotProvider: () => Promise<AttentionSnapshot> | AttentionSnapshot;
  setDockBadge: (badge: string) => void;
  isWindowFocused: () => boolean;
  notify: (item: NotificationItem) => void;
}

// Both providers already read runs for failure notifications. Use that same
// snapshot for context, without fetching inspections or retaining run payloads.
function snapshot(requests: RequestSummary[], runs: Run[]): AttentionSnapshot {
  const active = new Map<string, Run>();
  const needed = new Set(
    requests.flatMap(({ cardId, target }) => [cardId, target.runId]),
  );
  const failedRuns: FailedRunItem[] = [];
  for (const run of runs) {
    if (needed.has(run.id)) active.set(run.id, run);
    if (run.status === 'failed') {
      failedRuns.push({
        id: run.id,
        title: run.title ?? run.workflowName,
        error: run.error,
      });
    }
  }
  const attentionRequests = requests.map((request) => {
    const { cardId, target, label } = request;
    const run = active.get(target.runId);
    const parent = active.get(cardId) ?? run;
    const step = run?.executions.find(({ id }) => id === target.executionId);
    const context = [
      parent && runDisplayTitle(parent),
      run?.workflowName,
      step?.label,
    ]
      .filter(
        (part, index, parts) =>
          part && part !== label && parts.indexOf(part) === index,
      )
      .join(' · ');
    return { ...request, context };
  });
  return { attentionRequests, failedRuns };
}

export function createOwnedSnapshot(
  engine?: Engine,
  store?: Store,
): AttentionSnapshot {
  const requests = engine?.requests.current() ?? [];
  let runs: Run[] = [];
  try {
    runs = store?.runs() ?? [];
  } catch {
    // Keep attention notifications available if failure history is unavailable.
  }
  return snapshot(requests, runs);
}

export function createAttachedSnapshotProvider(
  engineUrl: string,
  token?: string,
): () => Promise<AttentionSnapshot> {
  const client = createClient(engineUrl, { token });
  return async () => {
    try {
      const [requestList, runs] = await Promise.all([
        client.requests.list.query({ limit: 100, offset: 0 }),
        client.runs.list.query(),
      ]);
      return snapshot(requestList.items, runs);
    } catch {
      return { attentionRequests: [], failedRuns: [] };
    }
  };
}

export class AttentionNotificationTracker {
  private initialized = false;
  private seenRequestKeys = new Set<string>();
  private seenFailedRunIds = new Set<string>();
  private pollTimer?: NodeJS.Timeout;

  constructor(private readonly options: AttentionTrackerOptions) {}

  isInitialized(): boolean {
    return this.initialized;
  }

  reset(): void {
    this.initialized = false;
    this.seenRequestKeys.clear();
    this.seenFailedRunIds.clear();
  }

  start(intervalMs = 2000): void {
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = setInterval(() => {
      void this.evaluate();
    }, intervalMs);
    this.pollTimer.unref();
  }

  stop(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = undefined;
    }
  }

  async evaluate(providedSnapshot?: AttentionSnapshot): Promise<void> {
    const snapshot =
      providedSnapshot ?? (await this.options.snapshotProvider());

    const uniqueAttentionRuns = new Set<string>();
    for (const req of snapshot.attentionRequests) {
      const runId = req.cardId || req.target.runId;
      if (runId) {
        uniqueAttentionRuns.add(runId);
      }
    }

    const badgeCount = uniqueAttentionRuns.size;
    this.options.setDockBadge(badgeCount > 0 ? String(badgeCount) : '');

    if (!this.initialized) {
      for (const req of snapshot.attentionRequests) {
        this.seenRequestKeys.add(requestKey(req.target));
      }
      for (const run of snapshot.failedRuns) {
        this.seenFailedRunIds.add(run.id);
      }
      this.initialized = true;
      return;
    }

    const focused = this.options.isWindowFocused();

    for (const req of snapshot.attentionRequests) {
      const key = requestKey(req.target);
      if (!this.seenRequestKeys.has(key)) {
        this.seenRequestKeys.add(key);
        if (!focused) {
          this.options.notify({
            kind: 'attention',
            target: req.target,
            title: req.label || 'Run needs attention',
            body: req.context || `Run ${req.target.runId}`,
          });
        }
      }
    }

    for (const run of snapshot.failedRuns) {
      if (!this.seenFailedRunIds.has(run.id)) {
        this.seenFailedRunIds.add(run.id);
        if (!focused) {
          const title = run.title ? `Run Failed: ${run.title}` : 'Run Failed';
          const body = run.error
            ? `Run ${run.id}: ${run.error}`
            : `Run ${run.id} failed.`;
          this.options.notify({
            title,
            body,
            runId: run.id,
            kind: 'failed',
          });
        }
      }
    }
  }
}
