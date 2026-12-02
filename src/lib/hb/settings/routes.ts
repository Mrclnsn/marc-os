import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { CATEGORIES } from '../constants';
import type { AppContext } from '../context';
import { setSetting } from '../db/index';
import { llmStatus } from '../suggest/service';


/** Settings page (phase 3): language model switch, usage and log. */
export async function settingsRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  app.get('/api/settings/llm', async () => {
    const log = await ctx.db
      .prepare(`SELECT at, cp_key, model, purpose, result, error FROM llm_call ORDER BY id DESC LIMIT 100`)
      .all();
    const perDay = await ctx.db
      .prepare(`SELECT date(at, 'localtime') AS day, COUNT(*) AS n FROM llm_call WHERE at >= datetime('now', '-30 days') GROUP BY day ORDER BY day`)
      .all();
    const acceptance = await ctx.db
      .prepare(`SELECT COUNT(*) FILTER (WHERE accepted = 1) AS taken, COUNT(*) FILTER (WHERE accepted = 0) AS overruled, COUNT(*) AS total FROM suggestion`)
      .get();
    return { status: await llmStatus(ctx), log, perDay, acceptance };
  });

  app.put('/api/settings/llm', async (req, reply) => {
    const body = z.object({ enabled: z.boolean().optional(), skipPersons: z.boolean().optional() }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Ongeldige invoer.' });
    if (body.data.enabled !== undefined) await setSetting(ctx.db, 'llm_enabled', body.data.enabled ? '1' : '0');
    if (body.data.skipPersons !== undefined) await setSetting(ctx.db, 'llm_skip_persons', body.data.skipPersons ? '1' : '0');
    return { status: await llmStatus(ctx) };
  });

  // --- categories -----------------------------------------------------------------------

  /** Creates categories in Firefly: the missing household ones, or one extra by name. */
  app.post('/api/settings/categories', async (req, reply) => {
    const body = z.object({ name: z.string().trim().min(1).max(100).optional(), missing: z.boolean().optional() }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Ongeldige invoer.' });
    const existing = new Set((await ctx.ff.listCategories()).map((c) => c.attributes.name));
    const wanted = body.data.missing ? CATEGORIES.filter((c) => !existing.has(c)) : body.data.name && !existing.has(body.data.name) ? [body.data.name] : [];
    for (const name of wanted) await ctx.ff.createCategory(name);
    return { created: wanted };
  });

  // Beveiliging (wachtwoord, code-app, sessies) zit in Marc OS zelf: Instellingen, Beveiliging.
}
