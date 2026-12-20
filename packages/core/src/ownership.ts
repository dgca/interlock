import { z } from 'zod';

const owner = z.string().min(1).nullable();
export const ownershipPreviewSchema = z
  .object({
    id: z.string().min(1).describe('Workflow to move.'),
    ownerWorkflowId: owner.describe('New owner ID or null to release.'),
  })
  .strict();
export const ownershipChangeSchema = ownershipPreviewSchema.extend({
  folderId: z
    .string()
    .min(1)
    .optional()
    .describe('Release only. Defaults to the library root.'),
  expectedOwnerWorkflowId: owner.describe(
    'Current owner ID or null for a library workflow.',
  ),
});
export type OwnershipPreviewInput = z.infer<typeof ownershipPreviewSchema>;
export type OwnershipChangeInput = z.infer<typeof ownershipChangeSchema>;
