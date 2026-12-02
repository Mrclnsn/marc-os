import { ledgerStart } from '../import/coverage';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context';
import { isoDate } from '../ledger/cache';
import { getLedger } from '../ledger/cache';
import { llmStatus } from '../suggest/service';
import { syncReviewQueue } from './sync';
import { dismissItem, listOpen, listQueue, ReviewError, resolveItem, rulePreview } from './service';

const basis = z.enum(['naam', 'iban', 'omschrijving']);

export async function reviewRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const fail = (reply: { code: (n: number) => { send: (b: unknown) => unknown } }, err: unknown) => {
    if (err instanceof ReviewError) return reply.code(err.status).send({ error: err.message });
    throw err;
  };

  /** Raw review rows (one per reason); kept for the CLI and older callers. */
  app.get('/api/review', async (req) => {
    const q = z.object({ limit: z.coerce.number().int().min(1).max(500).default(100) }).parse(req.query);
    const items = await listOpen(ctx, q.limit);
    return { items, counts: await openCounts(ctx) };
  });

  /** Counts only, for the navigation badge (no Firefly calls). */
  // Catch up with Firefly at most every 10 minutes (transactions the webhook never saw).
  const catchUp = (log: { error: (o: object, m: string) => void }) =>
    syncReviewQueue(ctx, { maxAgeMs: 10 * 60_000 }).catch((err) => log.error({ err: String(err) }, 'review sync failed'));

  app.get('/api/review/count', async (req) => {
    await catchUp(req.log);
    const r = await ctx.db.prepare(`SELECT COUNT(DISTINCT journal_id) AS n FROM review_item WHERE status = 'open'`).get() as { n: number };
    return { open: r.n, counts: await openCounts(ctx) };
  });

  /** The queue as the screen shows it: one entry per transaction, oldest first, with a suggestion. */
  app.get('/api/review/queue', async (req) => {
    await catchUp(req.log);
    const items = await listQueue(ctx);
    return { items, stats: await stats(ctx), llm: await llmStatus(ctx) };
  });

  const resolveBody = z.object({
    category: z.string().min(1).max(255).optional(),
    addTags: z.array(z.string()).max(6).optional(),
    note: z.string().max(1000).optional(),
    always: z.boolean().optional(),
    basis: basis.optional(),
    word: z.string().max(100).optional(),
    suggested: z.object({ source: z.string(), category: z.string().nullable() }).optional(),
  });

  app.post('/api/review/:id/resolve', async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const body = resolveBody.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Ongeldige invoer.' });
    try {
      return await resolveItem(ctx, id, body.data);
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.post('/api/review/:id/rule-preview', async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const body = z.object({ basis, word: z.string().max(100).optional() }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Ongeldige invoer.' });
    try {
      return await rulePreview(ctx, id, body.data.basis, body.data.word);
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.post('/api/review/:id/dismiss', async (req, reply) => {
    try {
      return await dismissItem(ctx, Number((req.params as { id: string }).id));
    } catch (err) {
      return fail(reply, err);
    }
  });
}

async function openCounts(ctx: AppContext) {
  const counts = await ctx.db
    .prepare(`SELECT reason, COUNT(*) AS n FROM review_item WHERE status='open' GROUP BY reason`)
    .all() as { reason: string; n: number }[];
  return Object.fromEntries(counts.map((c) => [c.reason, c.n]));
}

/**
 * Share of this month's income and expenses that got a category without handwork
 * (by a rule, or by taking over a suggestion). Phase 3 target: at least 90%.
 */
export async function stats(ctx: AppContext) {
  const today = isoDate(ctx.now());
  const monthStart = `${today.slice(0, 8)}01`;
  const start = monthStart < await ledgerStart(ctx) ? await ledgerStart(ctx) : monthStart;
  const txs = (await getLedger(ctx, start, today)).filter((t) => t.type === 'withdrawal' || t.type === 'deposit');
  const hand = await ctx.db
    .prepare(`SELECT COUNT(DISTINCT journal_id) AS n FROM review_item WHERE reason='uncategorized' AND resolved_via='hand' AND tx_date BETWEEN ? AND ?`)
    .get(start, today) as { n: number };
  const categorised = txs.filter((t) => t.category).length;
  const auto = Math.max(0, categorised - hand.n);
  return {
    month: today.slice(0, 7),
    total: txs.length,
    automatic: auto,
    automaticPct: txs.length ? Math.round((auto / txs.length) * 100) : null,
  };
}
