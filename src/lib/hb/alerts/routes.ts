import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context';
import { ALERT_KINDS, type AlertKind, alertRules, runAlerts } from './service';

export async function alertRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  app.get('/api/alerts', async (req) => {
    const { filter } = z.object({ filter: z.enum(['all', 'unread']).default('all') }).parse(req.query);
    const items = await ctx.db
      .prepare(
        `SELECT id, kind, level, title, body, link, created_at, read_at, resolved_at FROM alert
         ${filter === 'unread' ? 'WHERE read_at IS NULL' : ''}
         ORDER BY (resolved_at IS NOT NULL), id DESC LIMIT 200`,
      )
      .all();
    return { items, unread: await unreadCount(ctx), rules: await (async () => { const r = await alertRules(ctx); return ALERT_KINDS.map((k) => ({ ...k, ...r[k.kind] })); })() };
  });

  app.get('/api/alerts/count', async () => ({ unread: await unreadCount(ctx) }));

  app.post('/api/alerts/:id/read', async (req) => {
    const { id } = z.object({ id: z.coerce.number().int().positive() }).parse(req.params);
    await ctx.db.prepare(`UPDATE alert SET read_at = datetime('now') WHERE id = ? AND read_at IS NULL`).run(id);
    return { ok: true };
  });

  app.post('/api/alerts/read-all', async () => {
    await ctx.db.prepare(`UPDATE alert SET read_at = datetime('now') WHERE read_at IS NULL`).run();
    return { ok: true };
  });

  /** Runs the checks now (button on the page, and handy after changing a threshold). */
  app.post('/api/alerts/check', async () => runAlerts(ctx));

  app.put('/api/alerts/rules/:kind', async (req, reply) => {
    const { kind } = z.object({ kind: z.enum(ALERT_KINDS.map((k) => k.kind) as [AlertKind, ...AlertKind[]]) }).parse(req.params);
    const body = z.object({ enabled: z.boolean().optional(), threshold: z.number().int().min(1).max(365).nullable().optional() }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Ongeldige invoer.' });
    const cur = (await alertRules(ctx))[kind];
    const def = ALERT_KINDS.find((k) => k.kind === kind)!;
    const threshold = def.threshold === null ? null : (body.data.threshold ?? cur.threshold);
    await ctx.db
      .prepare(
        `INSERT INTO alert_rule (kind, enabled, threshold) VALUES (?, ?, ?)
         ON CONFLICT(kind) DO UPDATE SET enabled = excluded.enabled, threshold = excluded.threshold, updated_at = datetime('now')`,
      )
      .run(kind, (body.data.enabled ?? cur.enabled) ? 1 : 0, threshold);
    return { ok: true };
  });
}

async function unreadCount(ctx: AppContext): Promise<number> {
  return (await ctx.db.prepare(`SELECT COUNT(*) AS n FROM alert WHERE read_at IS NULL AND resolved_at IS NULL`).get() as { n: number }).n;
}
