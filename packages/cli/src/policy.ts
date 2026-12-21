import type { createClient } from '@interlock/client';
import { commandHelp } from './usage.js';

export function runPolicyCommand(
  client: ReturnType<typeof createClient>,
  args: string[],
) {
  const [action, workflowId, version, expectedHash] = args;
  if (action === 'inspect' && args.length === 2)
    return client.scripts.inspectPolicy.query({ workflowId });
  if (action === 'approve' && args.length === 4 && /^[1-9]\d*$/.test(version))
    return client.scripts.approvePolicy.mutate({
      workflowId,
      expectedVersion: Number(version),
      expectedHash,
    });
  throw new Error(commandHelp('policy'));
}
