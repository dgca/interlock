import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { toJsonSchemaCompat } from '@modelcontextprotocol/sdk/server/zod-json-schema-compat.js';
import { z } from 'zod';
import {
  boardTypeContentSchema,
  definitionSchema,
  variableMutationError,
  variableMutationSchema,
} from '@interlock/core';

const boardTypeUri = 'interlock://schemas/board-type';
const definitionUri = 'interlock://schemas/workflow-definition';
const bundleUri = 'interlock://schemas/workflow-bundle';

// Discovery advertises a reference while validation still applies the complete
// schema: z.any() passes the value unchanged, so issues, paths and defaults
// match the inline schema these arguments used before.
function published<T extends z.ZodTypeAny>(schema: T, description: string) {
  return z.any().pipe(schema).describe(description);
}

export const sharedBoardTypeSchema = published(
  boardTypeContentSchema,
  `Board type with name and ordered lanes. See ${boardTypeUri} for rules, fields and actions.`,
);

export const sharedDefinitionSchema = published(
  definitionSchema,
  `Workflow JSON. Schema resource ${definitionUri}. Start from get_workflow.`,
);

// Core's bundle schema is passed in by the server module, which owns that import.
export function sharedBundle<T extends z.ZodTypeAny>(bundleSchema: T) {
  return published(
    bundleSchema,
    `Workflow bundle JSON object, normally an unmodified export_workflow result. Read the MCP resource ${bundleUri} for its complete JSON Schema; definitions inside it follow ${definitionUri}.`,
  );
}

/** Serve each large shared schema once instead of repeating it per tool. */
export function publishSchemaResources(
  server: McpServer,
  bundleSchema: z.ZodTypeAny,
  boardTypes: boolean,
) {
  for (const [name, uri, schema, description] of [
    [
      'workflow-definition-schema',
      definitionUri,
      definitionSchema,
      'JSON Schema for workflow definitions accepted by create_workflow, update_workflow and validate_workflow.',
    ],
    [
      'workflow-bundle-schema',
      bundleUri,
      bundleSchema,
      'JSON Schema for import_workflows bundles.',
    ],
    [
      'board-type-schema',
      boardTypeUri,
      boardTypeContentSchema,
      'JSON Schema for manage_workflow_boards save_type.type.',
    ],
  ] as const) {
    if (uri === boardTypeUri && !boardTypes) continue;
    server.registerResource(
      name,
      uri,
      { mimeType: 'application/schema+json', description },
      () => ({
        contents: [
          {
            uri,
            mimeType: 'application/schema+json',
            text: JSON.stringify(
              toJsonSchemaCompat(schema, {
                strictUnions: true,
                pipeStrategy: 'input',
              }),
            ),
          },
        ],
      }),
    );
  }
}

// SDK enum errors may quote malformed input; validate sensitive bodies first.
export const safeVariableMutationSchema = z.preprocess((input, context) => {
  if (variableMutationSchema.safeParse(input).success) return input;
  // Explain the removed field like the API does, without echoing the input.
  if (input !== null && typeof input === 'object' && 'enabled' in input)
    // Fatal stops the union check from appending its own discriminator error.
    context.addIssue({
      code: 'custom',
      message: variableMutationError(input),
      fatal: true,
    });
  return {};
}, variableMutationSchema);
