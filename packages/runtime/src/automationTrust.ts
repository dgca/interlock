import {
  InterlockError,
  triggerConfig,
  type WorkflowTrigger,
} from '@interlock/core';
import {
  scriptApprovalId,
  type ScriptApproval,
  type Store,
} from '@interlock/storage';
import type { automationAccess } from './automationAccess.js';
import { fingerprint } from './versionIdentity.js';

const reviewRequired =
  'Review access in Automations before enabling this automation.';
type Access = ReturnType<typeof automationAccess>;

// The preview binds the grants as well as the configuration. After enabling,
// only the effective access and trigger configuration should remain pinned.
function previewKey(access: Access, trigger?: WorkflowTrigger) {
  return fingerprint([
    access.fingerprint,
    access.pending,
    trigger && [trigger.id, trigger.revision, triggerConfig(trigger)],
  ]);
}

function approvedKey(trigger: WorkflowTrigger, access: Access) {
  return fingerprint([triggerConfig(trigger), access.fingerprint]);
}

export class AutomationTrust {
  constructor(
    private store: Store,
    private resolve: (workflowId: string) => Access,
  ) {}

  preview(workflowId: string, trigger?: WorkflowTrigger) {
    const access = this.resolve(workflowId);
    return { ...access, trigger, fingerprint: previewKey(access, trigger) };
  }

  // Called inside the trigger write transaction, after checking the trigger revision.
  enable(trigger: WorkflowTrigger, expectedFingerprint?: string) {
    const access = this.resolve(trigger.workflowId);
    if (
      expectedFingerprint !== undefined &&
      expectedFingerprint !== previewKey(access, trigger)
    ) {
      throw new InterlockError(
        'Access changed. Review the latest configuration before enabling.',
      );
    }
    if (!access.required) {
      delete trigger.accessFingerprint;
      return;
    }
    if (!expectedFingerprint) throw new InterlockError(reviewRequired);
    for (const { workflowId, hash } of access.pending) {
      const record = this.store.get<ScriptApproval>(
        'scriptApprovals',
        scriptApprovalId(workflowId, hash),
      );
      if (!record || record.state !== 'pending')
        throw new InterlockError(reviewRequired);
      this.store.put<ScriptApproval>('scriptApprovals', {
        ...record,
        state: 'approved',
        approvedAt: new Date().toISOString(),
      });
    }
    trigger.accessFingerprint = approvedKey(trigger, access);
  }

  // Verify at admission, including changes made after a schedule was enabled.
  // An event waiting for review retains its payload. Schedules retain their
  // normal missed-fire behavior on resume.
  pauseIfChanged(trigger: WorkflowTrigger) {
    if (trigger.autoPaused) return true;
    try {
      const access = this.resolve(trigger.workflowId);
      if (!access.required && !trigger.accessFingerprint) return false;
      if (
        trigger.accessFingerprint === approvedKey(trigger, access) &&
        !access.pending.length
      )
        return false;
    } catch (error) {
      if (!(error instanceof InterlockError)) throw error;
      // Never dispatch when effective access cannot be resolved.
    }
    trigger.autoPaused = {
      at: new Date().toISOString(),
      reason: reviewRequired,
    };
    this.store.put('workflowTriggers', trigger);
    return true;
  }
}
