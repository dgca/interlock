import {
  createTRPCClient,
  httpBatchLink,
  httpLink,
  splitLink,
} from '@trpc/client';
import type { AppRouter } from '@interlock/server';
import {
  agentResultProcedures,
  largeQueryProcedures,
} from '@interlock/server/transport';

/** Pass `token` to authenticate when the engine requires its API token. */
export function createClient(
  url = 'http://127.0.0.1:4310',
  {
    token,
    headers: extraHeaders = {},
    onUnauthorized,
  }: {
    token?: string;
    headers?: Record<string, string>;
    onUnauthorized?: () => void;
  } = {},
) {
  const headers = {
    ...extraHeaders,
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
  // Body-limit and token rejections arrive before tRPC and are not tRPC responses.
  const fetchChecked: typeof fetch = async (input, init) => {
    const response = await fetch(input, init);
    if (response.status === 413) throw new Error(await response.text());
    if (response.status === 401) {
      const body = await response.text();
      let message = body;
      try {
        message = (JSON.parse(body) as { error?: string }).error ?? body;
      } catch {
        // Keep the plain-text body.
      }
      onUnauthorized?.();
      throw new Error(message);
    }
    return response;
  };
  const link = { url: `${url}/trpc`, headers, fetch: fetchChecked };
  return createTRPCClient<AppRouter>({
    links: [
      splitLink({
        // Candidate definitions can exceed the HTTP request-line limit.
        condition: (operation) => largeQueryProcedures.includes(operation.path),
        true: httpLink({ ...link, methodOverride: 'POST' }),
        false: splitLink({
          // Isolate long waits and individually sized result submissions.
          condition: (operation) =>
            operation.path === 'runs.wait' ||
            agentResultProcedures.includes(operation.path),
          true: httpLink(link),
          false: httpBatchLink(link),
        }),
      }),
    ],
  });
}

export { TRPCClientError } from '@trpc/client';
export type { AppRouter } from '@interlock/server';
