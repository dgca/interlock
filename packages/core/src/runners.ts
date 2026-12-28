import { z } from 'zod';

const runnerProfileIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/);

export const runnerHarnessSchema = z.enum(['claude-code', 'codex', 'pi']);
export type RunnerHarness = z.infer<typeof runnerHarnessSchema>;

export const runnerCapabilitiesSchema = z
  .object({
    runFolders: z.literal(1).optional(),
    harnesses: z.array(runnerHarnessSchema).max(10).default([]),
    root: z.string().trim().min(1).max(4096).optional(),
  })
  .strict();
export type RunnerCapabilities = z.infer<typeof runnerCapabilitiesSchema>;

export const runnerPairRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    clientId: z.string().trim().min(1).max(200),
    root: z.string().trim().min(1).max(4096),
    harnesses: z.array(runnerHarnessSchema).max(10).default([]),
    defaultHarness: runnerHarnessSchema.optional(),
  })
  .strict();

export const runnerPairPollSchema = z
  .object({
    pairSecret: z.string().min(1).max(200),
  })
  .strict();

export const runnerApproveSchema = z
  .object({
    code: z.string().trim().min(1).max(32).optional(),
    pairId: z.string().trim().min(1).max(120).optional(),
    profileId: runnerProfileIdSchema.optional(),
    name: z.string().trim().min(1).max(120).optional(),
    runnerHarness: runnerHarnessSchema.optional(),
  })
  .strict()
  .refine((v) => Boolean(v.code || v.pairId), 'Provide code or pairId');

export const runnerDenySchema = z
  .object({
    code: z.string().trim().min(1).max(32).optional(),
    pairId: z.string().trim().min(1).max(120).optional(),
  })
  .strict()
  .refine((v) => Boolean(v.code || v.pairId), 'Provide code or pairId');

export interface PendingRunnerPairing {
  pairId: string;
  code: string;
  name: string;
  clientId: string;
  root: string;
  harnesses: RunnerHarness[];
  defaultHarness?: RunnerHarness;
  createdAt: string;
  expiresAt: string;
}

export const runnerConfigSchema = z
  .object({
    url: z.string().trim().url().max(2048),
    profileId: runnerProfileIdSchema,
    clientId: z.string().trim().min(1).max(200),
    token: z.string().min(1).max(500).optional(),
    credential: z.string().min(1).max(200).optional(),
    root: z.string().trim().min(1).max(4096),
    sharedRunFolders: z
      .object({
        enabled: z.literal(true),
        root: z.string().startsWith('/').max(4096),
      })
      .strict()
      .optional(),
    harness: runnerHarnessSchema.optional(),
  })
  .strict();
