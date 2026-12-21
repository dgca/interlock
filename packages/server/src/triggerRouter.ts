import {
  InterlockError,
  scheduleMutationSchema,
  scheduleReadSchema,
  scheduleTimingSchema,
  triggerListQuerySchema,
} from '@interlock/core';
import { z } from 'zod';
import { p, t } from './trpc.js';
export const triggerRouter = t.router({
  access: p
    .input(
      z.union([
        z.object({ workflowId: z.string().min(1) }).strict(),
        z
          .object({
            workflowId: z.string().min(1),
            triggerId: z.string().min(1),
            expectedRevision: z.number().int().positive(),
          })
          .strict(),
      ]),
    )
    .query(({ ctx, input }) =>
      'triggerId' in input
        ? ctx.engine.triggers.access(
            input.workflowId,
            input.triggerId,
            input.expectedRevision,
          )
        : ctx.engine.triggers.access(input.workflowId),
    ),
  approveAndEnable: p
    .input(
      z
        .object({
          id: z.string().min(1),
          expectedRevision: z.number().int().positive(),
          expectedFingerprint: z.string().min(1),
        })
        .strict(),
    )
    .mutation(({ ctx, input }) => {
      if (ctx.author === 'agent')
        throw new InterlockError(
          'A person must approve automation access in the Interlock UI.',
        );
      return ctx.engine.triggers.approveAndEnable(input);
    }),
  read: p
    .input(scheduleReadSchema)
    .query(({ ctx, input }) => ctx.engine.triggers.read(input)),
  list: p
    .input(triggerListQuerySchema)
    .query(({ ctx, input }) =>
      ctx.engine.triggers.list(
        input.workflowId,
        input.offset,
        input.limit,
        input.kind,
        { search: input.search, status: input.status },
      ),
    ),
  inspect: p
    .input(
      z.object({
        id: z.string().min(1),
        offset: z.number().int().min(0).default(0),
        limit: z.number().int().min(1).max(100).default(20),
      }),
    )
    .query(({ ctx, input }) =>
      ctx.engine.triggers.inspect(input.id, input.offset, input.limit),
    ),
  preview: p
    .input(z.object({ timing: scheduleTimingSchema }))
    .query(({ ctx, input }) => ctx.engine.triggers.preview(input.timing)),
  attention: p
    .input(
      z
        .object({
          workflowId: z.string().optional(),
          offset: z.number().int().min(0).default(0),
          limit: z.number().int().min(1).max(100).default(20),
        })
        .default({}),
    )
    .query(({ ctx, input }) =>
      ctx.engine.triggers.attention(
        input.workflowId,
        input.offset,
        input.limit,
      ),
    ),
  manage: p.input(scheduleMutationSchema).mutation(({ ctx, input }) => {
    return ctx.engine.triggers.mutate(input);
  }),
});
