import { once } from 'node:events';
import { serve } from '@hono/node-server';
import { describe, expect, it } from 'vitest';
import { createClient } from '@interlock/client';
import { Engine } from '@interlock/runtime';
import { Store } from '@interlock/storage';
import { runTokensCommand } from '../packages/cli/src/tokens';
import { createApp } from '../packages/server/src/app';
import {
  developmentConnection,
  type ConnectionConfig,
} from '../packages/server/src/connection';

const BOOTSTRAP_TOKEN = 'bootstrap-cli-tokens-test-1234567890';

describe('CLI interlock tokens command', () => {
  it('creates, lists, uses, and revokes scoped tokens over HTTP', async () => {
    const store = new Store(':memory:');
    const engine = new Engine(store, process.cwd());
    const connection: ConnectionConfig = {
      ...developmentConnection(),
      engineUrl: 'http://127.0.0.1:4310',
      publicUrlConfigured: true,
      hosted: true,
      requireToken: true,
      token: BOOTSTRAP_TOKEN,
    };
    const app = createApp(engine, connection, {
      host: '127.0.0.1',
      internalOrigin: 'http://127.0.0.1:4310',
      publicUrl: connection.engineUrl,
    });
    const server = serve({
      fetch: app.fetch,
      hostname: '127.0.0.1',
      port: 0,
    });
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No listener');
    const url = `http://127.0.0.1:${address.port}`;
    try {
      const adminClient = createClient(url, { token: BOOTSTRAP_TOKEN });
      const created = (await runTokensCommand(adminClient, [
        'create',
        'cli-author',
        'author',
      ])) as {
        token: { id: string; name: string; scope: string };
        secret: string;
      };
      expect(created.secret.startsWith('ilk_')).toBe(true);
      expect(created.token.scope).toBe('author');

      const active = (await runTokensCommand(adminClient, ['list'])) as Array<{
        id: string;
      }>;
      expect(active.map((t) => t.id)).toEqual([created.token.id]);

      const authorClient = createClient(url, { token: created.secret });
      expect(Array.isArray(await authorClient.workflows.list.query())).toBe(
        true,
      );
      await expect(authorClient.tokens.list.query()).rejects.toThrow(
        /cannot call/,
      );

      await runTokensCommand(adminClient, ['revoke', created.token.id]);
      expect(await runTokensCommand(adminClient, [])).toEqual([]);
      const all = (await runTokensCommand(adminClient, [
        'list',
        '--all',
      ])) as Array<{ id: string; revokedAt: string | null }>;
      expect(all[0]?.revokedAt).toBeTruthy();
      await expect(authorClient.workflows.list.query()).rejects.toThrow();
      await expect(
        runTokensCommand(adminClient, ['create', 'bad', 'superuser']),
      ).rejects.toThrow(/Usage: interlock tokens/);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      engine.stop();
      store.close();
    }
  });
});
