import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { CATEGORIES } from '../constants';
import type { AppContext } from '../context';
import { looksLikePerson } from './keys';
import { askAndStore, llmStatus } from './service';

interface StarterRow {
  id: number;
  cp_key: string;
  name: string;
  iban: string | null;
  kind: 'uitgave' | 'inkomst';
  count: number;
  total_cents: number;
  last_date: string | null;
  category: string | null;
  suggested: string | null;
  reason: string | null;
}

/** Starter list from the old history: Marc assigns categories once (with optional language model help). */
export async function startlistRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  app.get('/api/startlist', async (req) => {
    const { filter } = z.object({ filter: z.enum(['open', 'all']).default('open') }).parse(req.query);
    const rows = await ctx.db
      .prepare(`SELECT * FROM starter_entry ${filter === 'open' ? 'WHERE category IS NULL' : ''} ORDER BY count DESC, name LIMIT 500`)
      .all() as unknown as StarterRow[];
    const c = await ctx.db
      .prepare(`SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE category IS NOT NULL) AS done, COUNT(*) FILTER (WHERE category IS NULL AND suggested IS NOT NULL) AS suggested FROM starter_entry`)
      .get() as { total: number; done: number | null; suggested: number | null };
    return {
      items: rows.map((r) => ({ ...r, person: looksLikePerson(r.name) })),
      counts: { total: c.total, done: c.done ?? 0, suggested: c.suggested ?? 0 },
      llm: await llmStatus(ctx),
    };
  });

  app.put('/api/startlist/:id', async (req, reply) => {
    const { id } = z.object({ id: z.coerce.number().int().positive() }).parse(req.params);
    const body = z.object({ category: z.enum(CATEGORIES).nullable() }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Kies een categorie uit de lijst.' });
    const res = await ctx.db.prepare(`UPDATE starter_entry SET category = ?, updated_at = datetime('now') WHERE id = ?`).run(body.data.category, id);
    return res.changes ? { ok: true } : reply.code(404).send({ error: 'Onbekend.' });
  });

  /** Takes over every language model proposal on the list at once. */
  app.post('/api/startlist/accept-all', async () => {
    const res = await ctx.db.prepare(`UPDATE starter_entry SET category = suggested, updated_at = datetime('now') WHERE category IS NULL AND suggested IS NOT NULL`).run();
    return { accepted: Number(res.changes) };
  });

  /** Asks the language model for proposals for a batch of open lines, within the daily limit. */
  app.post('/api/startlist/suggest', async (req, reply) => {
    const { max } = z.object({ max: z.number().int().min(1).max(25).default(10) }).parse(req.body ?? {});
    const status = await llmStatus(ctx);
    if (!status.enabled) return reply.code(409).send({ error: 'Het taalmodel staat uit (Instellingen).' });
    if (!status.keyPresent) return reply.code(409).send({ error: 'Geen API-sleutel gevonden (ANTHROPIC_API_KEY in .env).' });
    const room = Math.max(0, status.limit - status.usedToday);
    if (room === 0) return reply.code(429).send({ error: `Het daglimiet van ${status.limit} vragen is bereikt.` });
    const rows = (await ctx.db
      .prepare(`SELECT * FROM starter_entry WHERE category IS NULL AND suggested IS NULL ORDER BY count DESC LIMIT 200`)
      .all() as unknown as StarterRow[]).filter((r) => !(status.skipPersons && looksLikePerson(r.name)));
    let asked = 0;
    let proposals = 0;
    for (const r of rows.slice(0, Math.min(max, room))) {
      asked++;
      const avg = r.count ? r.total_cents / r.count / 100 : 0;
      const a = await askAndStore(ctx, r.cp_key, { counterparty: r.name, description: '', euros: avg, kind: r.kind }, 'startlijst').catch(() => null);
      if (a?.category) {
        proposals++;
        await ctx.db.prepare(`UPDATE starter_entry SET suggested = ?, reason = ? WHERE id = ?`).run(a.category, a.reason, r.id);
      }
    }
    return { asked, proposals, remaining: rows.length - asked, llm: await llmStatus(ctx) };
  });
}
