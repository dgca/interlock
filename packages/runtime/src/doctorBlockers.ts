import type {
  DiagnosticCheck,
  ManagedExecution,
  PauseHold,
  ResourceReservation,
  WorkRequest,
} from '@interlock/core';
import type { Engine } from './index.js';
import {
  uncertainClaimCollection,
  uncertainOperationCollection,
} from './quiescence.js';
import { harnessDisplayName } from './executors/contracts.js';

/** Inspect active pauses, uncertain resources, stalls, and managed execution holds. */
export function checkDoctorBlockers(engine: Engine): DiagnosticCheck[] {
  const checks: DiagnosticCheck[] = [];
  try {
    let blockerIssues = 0;

    // 4a. Human pauses
    const pauses = engine.store
      .list<PauseHold>('pauseHolds')
      .filter((hold) => !hold.releasedAt);
    if (pauses.length > 0) {
      blockerIssues++;
      checks.push({
        category: 'blockers',
        name: 'Active pause holds',
        status: 'warn',
        message: `${pauses.length} active pause hold(s) preventing run execution`,
        details: {
          pauses: pauses.map((p) => ({
            id: p.id,
            scope: p.scope,
            reason: p.reason,
          })),
        },
        remediation: 'Review and resume active pause holds when ready.',
      });
    }

    // 4b. Uncertain resource/executor holds
    const uncertainClaims = engine.store.list(uncertainClaimCollection);
    const uncertainOps = engine.store.list(uncertainOperationCollection);
    const uncertainReservations = engine.store
      .list<ResourceReservation>('workResources')
      .filter((reservation) => reservation.state === 'uncertain');
    if (
      uncertainClaims.length > 0 ||
      uncertainOps.length > 0 ||
      uncertainReservations.length > 0
    ) {
      blockerIssues++;
      checks.push({
        category: 'blockers',
        name: 'Uncertain resource reservations',
        status: 'warn',
        message: `${uncertainClaims.length} uncertain claim(s) and ${uncertainOps.length} uncertain operation(s), and ${uncertainReservations.length} uncertain resource reservation(s)`,
        details: {
          uncertainClaimsCount: uncertainClaims.length,
          uncertainOperationsCount: uncertainOps.length,
          uncertainReservationsCount: uncertainReservations.length,
        },
        remediation:
          'Confirm whether stopped processes exited and reconcile resource reservations.',
      });
    }

    // 4c. Work stalls
    const stalls = engine.store.currentStalls();
    if (stalls.length > 0) {
      blockerIssues++;
      checks.push({
        category: 'blockers',
        name: 'Unresolved stalled work',
        status: 'fail',
        message: `${stalls.length} unresolved work stall(s) detected`,
        details: {
          stalls: stalls.map((s) => ({
            runId: s.runId,
            workId: s.workId,
            kind: s.kind,
            nodeId: s.nodeId,
          })),
        },
        remediation:
          'Inspect stalled work assignments and provide resolutions or manual retries.',
      });
    }

    // 4d. needs_model holds
    const managedExecutions =
      engine.store.list<ManagedExecution>('managedExecutions');
    const needsModel = managedExecutions.filter(
      (e) => e.state === 'needs_model',
    );
    if (needsModel.length > 0) {
      blockerIssues++;
      checks.push({
        category: 'blockers',
        name: 'Executions waiting for model (needs_model)',
        status: 'warn',
        message: `${needsModel.length} managed execution(s) held in needs_model state`,
        details: {
          executions: needsModel.map((e) => ({
            id: e.id,
            profileId: e.profile?.id,
          })),
        },
        remediation:
          'Select a supported model or enable a suitable harness profile.',
      });
    }

    // 4e. Auth-held executions waiting for harness sign-in
    const authHeld = managedExecutions.filter((e) => {
      if (e.state !== 'needs_human' || !e.endedAt) return false;
      const work = engine.store.get<WorkRequest>('work', e.workId);
      return (
        work?.status === 'held' &&
        work.hold?.category === 'credentials' &&
        work.hold.checkpointRef === `auth:${e.id}`
      );
    });
    if (authHeld.length > 0) {
      blockerIssues++;
      const names = [
        ...new Set(authHeld.map((e) => harnessDisplayName(e.profile?.harness))),
      ];
      checks.push({
        category: 'blockers',
        name: 'Executions waiting for harness sign-in',
        status: 'warn',
        message: `${authHeld.length} managed execution(s) paused waiting for sign-in (${names.join(', ')})`,
        details: {
          executions: authHeld.map((e) => ({
            id: e.id,
            workId: e.workId,
            profileId: e.profile?.id,
            harness: e.profile?.harness,
          })),
        },
        remediation: `Sign in to ${names.join(', ')} and resume the paused assignment.`,
      });
    }

    if (blockerIssues === 0) {
      checks.push({
        category: 'blockers',
        name: 'Blockers and stalls',
        status: 'ok',
        message: 'No active pause holds, stalls, or uncertain resource locks',
      });
    }
  } catch (err) {
    checks.push({
      category: 'blockers',
      name: 'Blocker inspection',
      status: 'warn',
      message: `Failed to inspect blockers: ${err instanceof Error ? err.message : String(err)}`,
    });
  }
  return checks;
}
