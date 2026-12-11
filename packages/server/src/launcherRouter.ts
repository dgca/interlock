import {
  launcherCompleteSchema,
  launcherCredentialSchema,
  launcherFailSchema,
  launcherPollSchema,
  launcherTranscriptSchema,
} from '@interlock/core/launcherClient';
import { p, t } from './trpc.js';

/** Pull launcher clients lease and complete operations; operators rotate the credential. */
export const launcherRouter = t.router({
  poll: p.input(launcherPollSchema).mutation(({ ctx, input, signal }) => {
    const abort =
      ctx.signal && signal
        ? AbortSignal.any([ctx.signal, signal])
        : (ctx.signal ?? signal);
    return ctx.engine.executors.pull.poll(input, abort, ctx.principal?.tokenId);
  }),
  complete: p
    .input(launcherCompleteSchema)
    .mutation(({ ctx, input }) =>
      ctx.engine.executors.pull.complete(input, ctx.principal?.tokenId),
    ),
  fail: p
    .input(launcherFailSchema)
    .mutation(({ ctx, input }) =>
      ctx.engine.executors.pull.fail(input, ctx.principal?.tokenId),
    ),
  appendTranscript: p
    .input(launcherTranscriptSchema)
    .mutation(({ ctx, input }) =>
      ctx.engine.executors.pull.appendTranscript(input, ctx.principal?.tokenId),
    ),
  rotateCredential: p
    .input(launcherCredentialSchema)
    .mutation(({ ctx, input }) =>
      ctx.engine.executors.pull.rotateCredential(input),
    ),
});
