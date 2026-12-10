import type { createClient } from '@interlock/client';
import { accessTokenScopes, type AccessTokenScope } from '@interlock/core';

const usage =
  'Usage: interlock tokens [list [--all] | create <name> <execute|author|operate|admin> | revoke <id>]';

function isTokenScope(value: string): value is AccessTokenScope {
  return (accessTokenScopes as readonly string[]).includes(value);
}

/** Manage named scoped access tokens (admin only). */
export async function runTokensCommand(
  client: ReturnType<typeof createClient>,
  args: string[],
) {
  if (args.length === 0) return await client.tokens.list.query();
  const [action, ...rest] = args;
  if (action === 'list') {
    if (rest.length === 0) return await client.tokens.list.query();
    if (rest.length === 1 && rest[0] === '--all')
      return await client.tokens.list.query({ includeRevoked: true });
    throw new Error(usage);
  }
  if (action === 'create') {
    if (rest.length !== 2) throw new Error(usage);
    const [name, scope] = rest;
    if (!name.trim() || !isTokenScope(scope)) throw new Error(usage);
    return await client.tokens.create.mutate({ name, scope });
  }
  if (action === 'revoke') {
    if (rest.length !== 1 || !rest[0].trim()) throw new Error(usage);
    return await client.tokens.revoke.mutate({ id: rest[0] });
  }
  throw new Error(usage);
}
