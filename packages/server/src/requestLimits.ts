import type { Context, MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { agentResultProcedures } from './transport.js';

const mib = 1024 * 1024;
const ordinaryBytes = 2 * mib;
const resultBytes = 16 * mib;
const resultPaths = new Set(
  agentResultProcedures.map((name) => '/trpc/' + name),
);
const resultCall = z.object({
  method: z.literal('tools/call'),
  params: z.object({ name: z.enum(['preflight_result', 'submit_result']) }),
});

function tooLarge(c: Context, bytes: number) {
  return c.text(
    `Request body exceeds the ${bytes / mib} MiB limit. Reduce the request size.`,
    413,
    // Do not reuse a socket while the adapter drains the rejected body.
    { 'Keep-Alive': 'timeout=0' },
  );
}

const ordinaryLimit = bodyLimit({
  maxSize: ordinaryBytes,
  onError: (c) => tooLarge(c, ordinaryBytes),
});
const resultLimit = bodyLimit({
  maxSize: resultBytes,
  onError: (c) => tooLarge(c, resultBytes),
});

export const requestLimit: MiddlewareHandler = (c, next) => {
  if (c.req.method === 'POST' && resultPaths.has(c.req.path))
    return resultLimit(c, next);
  // MCP multiplexes tools on one URL. Classify the body after authentication.
  if (c.req.method === 'POST' && /^\/mcp(?:\/[^/]+)?$/.test(c.req.path))
    return next();
  return ordinaryLimit(c, next);
};

/** Read at most one result envelope. Only single result calls get the extra space. */
export async function handleMcpBody(
  c: Context,
  handle: (
    request: Request,
    options?: { parsedBody: unknown },
  ) => Promise<Response>,
) {
  const request = c.req.raw;
  const length = request.headers.get('content-length');
  if (length !== null && !request.headers.has('transfer-encoding')) {
    if (Number(length) > resultBytes) return tooLarge(c, resultBytes);
    if (Number(length) <= ordinaryBytes) return handle(request);
  }
  const reader = request.body?.getReader();
  if (!reader) return handle(request);
  let size = 0;
  const chunks: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > resultBytes) {
      void reader.cancel().catch(() => {});
      return tooLarge(c, resultBytes);
    }
    chunks.push(value);
  }
  const bytes = Buffer.concat(chunks, size);
  if (size <= ordinaryBytes)
    return handle(new Request(request, { body: bytes }));
  let message: unknown;
  try {
    message = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return tooLarge(c, ordinaryBytes);
  }
  if (!resultCall.safeParse(message).success) {
    return tooLarge(c, ordinaryBytes);
  }
  return handle(request, { parsedBody: message });
}
