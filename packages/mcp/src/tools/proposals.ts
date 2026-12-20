import { z } from 'zod';
import { proposalStatusSchema } from '@interlock/core/proposals';
import type { createMcpClient } from '../client.js';
import type { createProfileServer } from './register.js';

/** Agents propose draft edits; people review them outside MCP. */
export function registerProposalTools(
  tool: ReturnType<typeof createProfileServer>['tool'],
  client: ReturnType<typeof createMcpClient>,
) {
  tool(
    'read_workflow_proposals',
    'List proposal summaries or get one status with the human decision, if any.',
    { request: proposalStatusSchema },
    ({ request }) => client.proposals.status(request),
  );
  tool(
    'propose_workflow_change',
    'Suggest edits for human review without changing the draft. Pass workId and token to link a claim and default its workflow, otherwise supply workflowId. Workflow policy gates scope and unclaimed proposals. Open proposals deduplicate and have per-workflow and per-run caps.',
    {
      workflowId: z.string().optional(),
      workId: z.string().optional(),
      token: z.string().optional(),
      title: z.string().max(200),
      rationale: z.string().max(4000),
      edits: z
        .array(z.unknown())
        .min(1)
        .max(100)
        .describe('edit_workflow edits against the current draft'),
      sources: z
        .array(
          z.object({ runId: z.string(), executionId: z.string().optional() }),
        )
        .max(20)
        .optional()
        .describe('Other runs showing the problem'),
    },
    async (input) => {
      const proposal = await client.proposals.create(
        input as Parameters<typeof client.proposals.create>[0],
      );
      return {
        proposalId: proposal.id,
        status: proposal.status,
        baseDraftRevision: proposal.baseDraftRevision,
        deduplicated: 'deduplicated' in proposal,
      };
    },
  );
}
