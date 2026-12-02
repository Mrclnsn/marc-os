import { readFile } from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context';
import { getSetting } from '../db/index';

/** Health for Docker, and a status overview for the dashboard (ops jobs, Firefly, webhook). */
export async function statusRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  app.get('/api/health', { logLevel: 'warn' }, async () => ({ ok: true }));

  app.get('/api/status', async () => {
    let ops: unknown = null;
    try {
      ops = JSON.parse(await readFile(ctx.config.OPS_STATUS_PATH, 'utf8'));
    } catch {
      ops = null;
    }
    let firefly: { ok: boolean; version?: string; error?: string };
    try {
      const a = await ctx.ff.about();
      firefly = { ok: true, version: a.data.version };
    } catch (err) {
      firefly = { ok: false, error: String(err) };
    }
    const lastEvent = await ctx.db.prepare('SELECT received_at, trigger, error FROM webhook_event ORDER BY id DESC LIMIT 1').get() ?? null;
    return {
      firefly,
      webhook: { configured: Boolean(await getSetting(ctx.db, 'webhook_secret')), id: await getSetting(ctx.db, 'webhook_id') ?? null, lastEvent },
      ops,
    };
  });
}
