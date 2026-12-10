import { fileURLToPath } from 'node:url';
import type { AuthPrincipal, StartupSettings } from '@interlock/core';

export type ConnectionConfig = {
  command: string;
  args: string[];
  env?: Record<string, string>;
  engineUrl: string;
  /** The HTTP endpoint came from an explicit publicUrl setting. */
  publicUrlConfigured?: true;
  /** True when the engine is running in hosted mode. */
  hosted?: boolean;
  development: boolean;
  fallback?: { command: string; args: string[] };
  /** Per-install API token, sent by first-party clients in both modes. */
  token?: string;
  /** INTERLOCK_REQUIRE_TOKEN: reject /api, /trpc, /mcp and /events without the token. */
  requireToken?: boolean;
};

export function developmentConnection(): ConnectionConfig {
  return {
    command: process.execPath,
    args: [
      '--import',
      fileURLToPath(
        new URL('../../../node_modules/tsx/dist/loader.mjs', import.meta.url),
      ),
      fileURLToPath(new URL('../../mcp/src/index.ts', import.meta.url)),
    ],
    engineUrl: 'http://127.0.0.1:4310',
    development: true,
  };
}

export function connectionResponse(
  connection: ConnectionConfig | undefined,
  startupSettings: StartupSettings | undefined,
  principal?: AuthPrincipal,
) {
  const config = connection ?? developmentConnection();
  const hosted =
    startupSettings !== undefined
      ? startupSettings.mode.value === 'hosted'
      : Boolean(config.hosted);
  const { token, ...rest } = config;
  const hideToken =
    hosted ||
    token === undefined ||
    (principal !== undefined && principal.tokenId !== 'bootstrap');
  return {
    ...rest,
    ...(hideToken ? {} : { token }),
    hosted,
    mcpUrl: new URL('/mcp', config.engineUrl).href,
    ...(startupSettings
      ? {
          safety: {
            enforceMinimalScriptEnv:
              startupSettings.enforceMinimalScriptEnv.value,
            requireAgentScriptApproval:
              startupSettings.requireAgentScriptApproval.value,
            blockPrivateFetch: startupSettings.blockPrivateFetch.value,
          },
        }
      : {}),
  };
}
