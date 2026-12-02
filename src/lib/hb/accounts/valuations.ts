import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context';
import type { AccountKind } from '../ib/collect';

/**
 * Kind of account (Firefly has no notion of investments) and the value of an investment account's
 * holdings on a date (architecture, data flow 13). Valuations are not money movements, so they live
 * here and not in Firefly. The IB module counts the valuation on 1 January as overige bezittingen.
 */

export const ACCOUNT_KINDS = ['betaal', 'spaar', 'belegging', 'lijfrente', 'zakelijk', 'kas', 'tegoed'] as const satisfies readonly AccountKind[];

const accountId = z.object({ id: z.string().regex(/^\d{1,12}$/) });
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const ValuationInput = z.object({
  date: isoDay,
  valueCents: z.number().int().min(0).max(1e13),
  source: z.enum(['handmatig', 'jaaropgave', 'export']).default('handmatig'),
  documentId: z.number().int().positive().nullable().default(null),
  note: z.string().max(500).nullable().default(null),
});

export async function accountKinds(ctx: AppContext): Promise<Record<string, AccountKind>> {
  return Object.fromEntries((await ctx.db.prepare('SELECT account_id, kind FROM account_kind').all() as { account_id: string; kind: AccountKind }[]).map((r) => [r.account_id, r.kind]));
}

export async function valuationRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  app.get('/api/accounts/kinds', async () => ({ kinds: await accountKinds(ctx), options: ACCOUNT_KINDS }));

  app.put('/api/accounts/:id/kind', async (req, reply) => {
    const { id } = accountId.parse(req.params);
    const b = z.object({ kind: z.enum(ACCOUNT_KINDS).nullable() }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Onbekende soort rekening.' });
    if (b.data.kind === null) await ctx.db.prepare('DELETE FROM account_kind WHERE account_id = ?').run(id);
    else {
      await ctx.db
        .prepare(`INSERT INTO account_kind (account_id, kind) VALUES (?, ?) ON CONFLICT(account_id) DO UPDATE SET kind = excluded.kind, updated_at = datetime('now')`)
        .run(id, b.data.kind);
    }
    return { ok: true, kind: b.data.kind };
  });

  app.get('/api/accounts/:id/valuations', async (req) => {
    const { id } = accountId.parse(req.params);
    const rows = await ctx.db
      .prepare(
        `SELECT v.id, v.date, v.value_cents AS valueCents, v.source, v.document_id AS documentId, v.note, d.sender AS documentSender, d.year AS documentYear
         FROM valuation v LEFT JOIN tax_document d ON d.id = v.document_id WHERE v.account_id = ? ORDER BY v.date DESC`,
      )
      .all(id);
    return { valuations: rows };
  });

  app.post('/api/accounts/:id/valuations', async (req, reply) => {
    const { id } = accountId.parse(req.params);
    const b = ValuationInput.safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Ongeldige invoer: datum en waarde zijn verplicht.' });
    const v = b.data;
    if (v.documentId !== null && !await ctx.db.prepare('SELECT 1 FROM tax_document WHERE id = ?').get(v.documentId)) {
      return reply.code(400).send({ error: 'Onbekend document.' });
    }
    // One valuation per account and date: a new one on the same date replaces it.
    const res = await ctx.db
      .prepare(
        `INSERT INTO valuation (account_id, date, value_cents, source, document_id, note) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(account_id, date) DO UPDATE SET value_cents = excluded.value_cents, source = excluded.source,
           document_id = excluded.document_id, note = excluded.note, created_at = datetime('now')`,
      )
      .run(id, v.date, v.valueCents, v.source, v.documentId, v.note);
    return { ok: true, id: Number(res.lastInsertRowid) };
  });

  app.delete('/api/valuations/:vid', async (req, reply) => {
    const { vid } = z.object({ vid: z.coerce.number().int().positive() }).parse(req.params);
    return (await ctx.db.prepare('DELETE FROM valuation WHERE id = ?').run(vid)).changes > 0 ? { ok: true } : reply.code(404).send({ error: 'Onbekend.' });
  });
}
