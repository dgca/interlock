import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { TRPCClientError } from '@trpc/client';
import { ResultRejection } from '@interlock/core';
import {
  inMcpProfile,
  profileInstructions,
  profileSchema,
  profileShape,
  profileText,
  withProfileNextCall,
  type McpProfile,
} from './profiles.js';

/** Creates the server and a tool registrar limited to one profile. */
export function createProfileServer(profile: McpProfile, version: string) {
  const server = new McpServer(
    { name: 'interlock', version },
    { instructions: profileInstructions(profile) },
  );
  function tool<S extends z.ZodRawShape>(
    name: string,
    description: string,
    inputSchema: S | z.ZodObject<S, 'strict'>,
    fn: (
      input: z.infer<z.ZodObject<S>>,
      signal: AbortSignal,
    ) => Promise<unknown>,
    outputSchema?: z.AnyZodObject,
  ) {
    if (!inMcpProfile(profile, name)) return;
    const schema: z.ZodRawShape | z.AnyZodObject =
      inputSchema instanceof z.ZodType
        ? profileSchema(profile, inputSchema)
        : profileShape(profile, inputSchema);
    server.registerTool<z.AnyZodObject, typeof schema>(
      name,
      {
        description: profileText(profile, description),
        inputSchema: schema,
        ...(outputSchema
          ? { outputSchema: profileSchema(profile, outputSchema) }
          : {}),
      },
      async (input, extra) => {
        try {
          const result = withProfileNextCall(
            profile,
            await fn(input as z.infer<z.ZodObject<S>>, extra.signal),
          );
          return {
            structuredContent:
              result !== null &&
              typeof result === 'object' &&
              !Array.isArray(result)
                ? (result as Record<string, unknown>)
                : Array.isArray(result)
                  ? { items: result }
                  : { value: result },
            content: [
              { type: 'text' as const, text: JSON.stringify(result, null, 2) },
            ],
          };
        } catch (error) {
          const resultCheck =
            error instanceof TRPCClientError
              ? (error.data as { resultCheck?: unknown } | undefined)
                  ?.resultCheck
              : error instanceof ResultRejection
                ? error.resultCheck
                : error instanceof Error &&
                    error.cause instanceof ResultRejection
                  ? error.cause.resultCheck
                  : undefined;
          return {
            isError: true,
            ...(resultCheck ? { structuredContent: { resultCheck } } : {}),
            content: [
              {
                type: 'text' as const,
                text: error instanceof Error ? error.message : String(error),
              },
            ],
          };
        }
      },
    );
  }
  return { server, tool };
}
