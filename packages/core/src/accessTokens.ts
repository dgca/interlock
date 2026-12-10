import { z } from 'zod';

export const accessTokenScopes = [
  'execute',
  'author',
  'operate',
  'admin',
] as const;

export type AccessTokenScope = (typeof accessTokenScopes)[number];

const accessTokenScopeSchema = z.enum(accessTokenScopes);

export interface AuthPrincipal {
  tokenId: string;
  name: string;
  scope: AccessTokenScope;
}

export interface AccessTokenSummary {
  id: string;
  name: string;
  scope: AccessTokenScope;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export const accessTokenCreateSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    scope: accessTokenScopeSchema,
  })
  .strict();

export const accessTokenRevokeSchema = z
  .object({
    id: z.string().min(1),
  })
  .strict();

export const accessTokenListSchema = z
  .object({
    includeRevoked: z.boolean().optional(),
  })
  .strict()
  .optional();

/** Thrown or used as an AbortSignal reason when a request's access token is revoked. */
export class AccessTokenRevokedError extends Error {
  constructor(message = 'Access token revoked') {
    super(message);
    this.name = 'AccessTokenRevokedError';
  }
}
