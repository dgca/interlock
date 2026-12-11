import { useId, useRef, useState } from 'react';
import type { PendingRunnerPairing, RunnerHarness } from '@interlock/core';
import { ActionError, Badge, Button, NativeSelect } from '../../design-system';
import { api, errorMessage } from '../../lib/api';
import { useHostedPrincipal } from '../../lib/auth';
import { trpc, useQuery, useQueryClient } from '../../lib/query';
import { runnerHarnessLabel } from './harnessProfiles';
import styles from './PendingRunnerPairings.module.css';

type BusyItem = {
  pairId: string;
  action: 'approve' | 'deny';
};

export function PendingRunnerPairings() {
  const titleId = useId();
  const principal = useHostedPrincipal();
  const canManageRunners = !principal || principal.scope === 'admin';
  const queryClient = useQueryClient();
  const pendingQuery = useQuery({
    ...trpc.runners.pending.queryOptions(),
    enabled: canManageRunners,
    refetchInterval: canManageRunners ? 3000 : false,
  });
  const [selectedHarnesses, setSelectedHarnesses] = useState<
    Record<string, RunnerHarness>
  >({});
  const [busyItem, setBusyItem] = useState<BusyItem | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const busyRef = useRef(false);

  const pending = pendingQuery.data;
  if (!canManageRunners || !pending?.length) return null;

  const selectedHarnessFor = (
    item: PendingRunnerPairing,
  ): RunnerHarness | undefined => {
    const selected = selectedHarnesses[item.pairId];
    if (selected && item.harnesses.includes(selected)) return selected;
    if (item.defaultHarness && item.harnesses.includes(item.defaultHarness)) {
      return item.defaultHarness;
    }
    return item.harnesses[0];
  };

  const handleApprove = async (item: PendingRunnerPairing) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusyItem({ pairId: item.pairId, action: 'approve' });
    setErrors((current) => {
      if (!(item.pairId in current)) return current;
      const next = { ...current };
      delete next[item.pairId];
      return next;
    });
    const runnerHarness = selectedHarnessFor(item);
    try {
      await api.runners.approve.mutate({
        pairId: item.pairId,
        ...(runnerHarness ? { runnerHarness } : {}),
      });
      await Promise.all([
        queryClient.invalidateQueries(trpc.runners.pending.queryFilter()),
        queryClient.invalidateQueries(trpc.executors.profiles.queryFilter()),
      ]);
    } catch (error) {
      setErrors((current) => ({
        ...current,
        [item.pairId]: errorMessage(error),
      }));
    } finally {
      busyRef.current = false;
      setBusyItem(null);
    }
  };

  const handleDeny = async (item: PendingRunnerPairing) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusyItem({ pairId: item.pairId, action: 'deny' });
    setErrors((current) => {
      if (!(item.pairId in current)) return current;
      const next = { ...current };
      delete next[item.pairId];
      return next;
    });
    try {
      await api.runners.deny.mutate({ pairId: item.pairId });
      await queryClient.invalidateQueries(trpc.runners.pending.queryFilter());
    } catch (error) {
      setErrors((current) => ({
        ...current,
        [item.pairId]: errorMessage(error),
      }));
    } finally {
      busyRef.current = false;
      setBusyItem(null);
    }
  };

  return (
    <section className={styles.panel} aria-labelledby={titleId}>
      <div className={styles.header}>
        <h3 id={titleId} className={styles.title}>
          Pending runner pairings
        </h3>
        <Badge variant="light" color="blue" size="sm" tt="none">
          {pending.length}
        </Badge>
      </div>
      <ul className={styles.list}>
        {pending.map((item) => {
          const itemBusy = busyItem !== null;
          const isApproving =
            busyItem?.pairId === item.pairId && busyItem.action === 'approve';
          const isDenying =
            busyItem?.pairId === item.pairId && busyItem.action === 'deny';
          const selectedHarness = selectedHarnessFor(item);
          const itemError = errors[item.pairId];
          const nameId = `${titleId}-${item.pairId}-name`;
          return (
            <li key={item.pairId} className={styles.item}>
              <div className={styles.row}>
                <div className={styles.info}>
                  <div className={styles.identityLine}>
                    <strong id={nameId} className={styles.name}>
                      {item.name}
                    </strong>
                    <code className={styles.code} aria-label="Approval code">
                      {item.code}
                    </code>
                  </div>
                  <div className={styles.harnesses}>
                    {item.harnesses.length > 0 ? (
                      item.harnesses.map((harness) => (
                        <Badge
                          key={harness}
                          variant="light"
                          color="gray"
                          size="sm"
                          tt="none"
                        >
                          {runnerHarnessLabel(harness)}
                        </Badge>
                      ))
                    ) : (
                      <span className={styles.noHarnesses}>
                        No harnesses detected
                      </span>
                    )}
                  </div>
                  <p className={styles.root}>
                    Root: <code>{item.root}</code>
                  </p>
                </div>
                <div className={styles.controls}>
                  {item.harnesses.length > 1 && selectedHarness && (
                    <NativeSelect
                      className={styles.harnessSelect}
                      aria-label={`Default harness for ${item.name}`}
                      disabled={itemBusy}
                      value={selectedHarness}
                      onChange={(event) =>
                        setSelectedHarnesses((current) => ({
                          ...current,
                          [item.pairId]: event.currentTarget
                            .value as RunnerHarness,
                        }))
                      }
                      data={item.harnesses.map((harness) => ({
                        value: harness,
                        label: runnerHarnessLabel(harness),
                      }))}
                    />
                  )}
                  <div className={styles.actions}>
                    <Button
                      variant="ghost"
                      disabled={itemBusy}
                      loading={isDenying}
                      aria-describedby={nameId}
                      onClick={() => void handleDeny(item)}
                    >
                      Deny
                    </Button>
                    <Button
                      variant="primary"
                      disabled={itemBusy}
                      loading={isApproving}
                      aria-describedby={nameId}
                      onClick={() => void handleApprove(item)}
                    >
                      Approve
                    </Button>
                  </div>
                </div>
              </div>
              {itemError && (
                <ActionError message={itemError} className={styles.error} />
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
