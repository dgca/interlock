import { Text, Group, Button, ActionError } from '../../design-system';

import { useState } from 'react';
import { Copy } from 'lucide-react';

import styles from './RunInspector.module.css';
import { errorMessage } from '../../lib/api';
import { trpc, useQueryClient } from '../../lib/query';

export function AgentHandoff({
  runId,
  onConnect,
}: {
  runId: string;
  onConnect?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const client = useQueryClient();
  const copy = async () => {
    setCopied(false);
    setError('');
    try {
      const state = client.getQueryState(
        trpc.connection.queryOptions().queryKey,
      );
      const publicMcpUrl =
        state?.status === 'success' && state.data?.publicUrlConfigured
          ? state.data.mcpUrl
          : undefined;
      await navigator.clipboard.writeText(
        `Continue existing Interlock run ${runId}. Do not start a new run.\n` +
          (publicMcpUrl
            ? `Connect to Interlock MCP at ${publicMcpUrl}.\n`
            : '') +
          `Resume with get_run_briefing and use list_work with runId "${runId}" to find available assignments, including child runs. ` +
          'Use get_run_result for selected inputs or outputs; use get_run for full inspection. When blocked, use wait_for_run_change with the briefing cursor for a finite wait, and recover explicitly from cursor reset after restart. ' +
          "Claim assignments using your actual capabilities. Follow each assignment's prompt, input, context policy, and output schema, then submit JSON with its claim token. " +
          'For context.continuityGroup, resume continuity.session and declare session:{executorId,sessionId} when claiming. If unbound, choose a session; if replacing it, use handoff_context_group with a reason and checkpoint reference after the active claim ends. Groups are local to each assignment run. ' +
          'Follow executionInstructions when present, including isolation and user handoff guidance for fresh-context assignments. Do not claim fresh context in an existing conversation. Renew claims before they expire. ' +
          'Follow next:continue_as_new through its nextCall into the successor run. Continue until the chain finishes, fails, or is cancelled. Detached descendants may remain active afterward; report their run IDs and continue independent work by its own run ID. If another worker has claimed an assignment, do not take over its claim. Report any blocker.',
      );
      setCopied(true);
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return (
    <Group className={styles.handoff} justify="space-between" gap="sm">
      <Text size="sm" c="dimmed" className={styles.handoffMessage}>
        Paste these instructions into your connected agent to continue this run
        and its child assignments.
        {onConnect && ' Connecting alone won’t start work.'}
      </Text>
      <Group gap="xs">
        {onConnect && (
          <Button variant="ghost" onClick={onConnect}>
            Connect an agent
          </Button>
        )}
        <Button
          variant="primary"
          leftSection={<Copy size={16} />}
          onClick={() => void copy()}
        >
          {copied ? 'Instructions copied' : 'Copy instructions for agent'}
        </Button>
      </Group>
      <ActionError message={error} />
    </Group>
  );
}
