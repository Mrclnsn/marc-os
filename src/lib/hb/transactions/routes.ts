import { ledgerStart } from '../import/coverage';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { CATEGORIES, IB_TAGS, isIbTag } from '../constants';
import type { AppContext } from '../context';
import { getLedger, invalidateLedger, isoDate } from '../ledger/cache';
import type { FlatTx } from '../ledger/flatten';
import { logChange } from '../geld/txlog';

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Transactions list, recategorising, and the reference data the screens need. */
export async function transactionRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  app.get('/api/meta', async () => {
    const [cats, assets] = await Promise.all([ctx.ff.listCategories(), ctx.ff.listAccounts('asset')]);
    const names = cats.map((c) => c.attributes.name);
    // Household categories first in their fixed order, then anything else made in Firefly.
    const ordered = [...CATEGORIES.filter((c) => names.includes(c)), ...names.filter((n) => !(CATEGORIES as readonly string[]).includes(n)).sort()];
    return {
      categories: ordered,
      missingCategories: CATEGORIES.filter((c) => !names.includes(c)),
      ibTags: IB_TAGS,
      accounts: assets
        .filter((a) => a.attributes.active)
        .map((a) => ({ id: a.id, name: a.attributes.name, iban: a.attributes.iban, role: a.attributes.account_role, balance: a.attributes.current_balance })),
      ledgerStart: await ledgerStart(ctx),
      today: isoDate(ctx.now()),
    };
  });

  const listQuery = z.object({
    start: isoDay.optional(),
    end: isoDay.optional(),
    account: z.string().max(20).optional(),
    category: z.string().max(255).optional(),
    view: z.enum(['all', 'none', 'ib']).default('all'),
    q: z.string().max(100).optional(),
  });

  app.get('/api/transactions', async (req) => {
    const q = listQuery.parse(req.query);
    const today = isoDate(ctx.now());
    const end = q.end ?? today;
    const start = q.start ?? `${end.slice(0, 8)}01`;
    const all = await getLedger(ctx, start < await ledgerStart(ctx) ? await ledgerStart(ctx) : start, end);
    let items = q.account ? all.filter((t) => t.accountId === q.account || t.toAccountId === q.account) : all;
    if (q.category) items = items.filter((t) => (q.category === '__none' ? !t.category : t.category === q.category));
    const counts = {
      all: items.length,
      none: items.filter(needsCategory).length,
      ib: items.filter((t) => t.tags.some(isIbTag)).length,
    };
    if (q.view === 'none') items = items.filter(needsCategory);
    if (q.view === 'ib') items = items.filter((t) => t.tags.some(isIbTag));
    if (q.q) {
      const needle = q.q.toLowerCase().trim();
      const asAmount = Number(needle.replace(/\./g, '').replace(',', '.').replace(/[€\s]/g, ''));
      items = items.filter(
        (t) =>
          (t.counterparty ?? '').toLowerCase().includes(needle) ||
          t.description.toLowerCase().includes(needle) ||
          (Number.isFinite(asAmount) && asAmount > 0 && Math.abs(t.cents) === Math.round(asAmount * 100)),
      );
    }
    const inCents = items.filter((t) => t.type === 'deposit').reduce((a, t) => a + t.cents, 0);
    const outCents = items.filter((t) => t.type === 'withdrawal').reduce((a, t) => a + t.cents, 0);
    return { start, end, counts, totals: { inCents, outCents }, items };
  });

  const patchBody = z.object({
    category: z.string().min(1).max(255).nullable().optional(),
    /** Replaces the IB tag (there is at most one); null removes it. Other tags are kept. */
    ibTag: z.string().nullable().optional(),
    notes: z.string().max(2000).nullable().optional(),
  });

  app.patch('/api/transactions/:groupId/:journalId', async (req, reply) => {
    const { groupId, journalId } = z.object({ groupId: z.coerce.number().int().positive(), journalId: z.coerce.number().int().positive() }).parse(req.params);
    const body = patchBody.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Ongeldige invoer.' });
    const b = body.data;
    if (b.ibTag && !isIbTag(b.ibTag)) return reply.code(400).send({ error: `Onbekende tag: ${b.ibTag}` });
    if (b.category) {
      const cats = await ctx.ff.listCategories();
      if (!cats.some((c) => c.attributes.name === b.category)) return reply.code(400).send({ error: `Onbekende categorie: ${b.category}` });
    }
    const group = await ctx.ff.getTransactionGroup(groupId);
    const split = group.attributes.transactions.find((t) => Number(t.transaction_journal_id) === journalId);
    if (!split) return reply.code(404).send({ error: 'Transactie niet gevonden.' });

    const change: { category_name?: string | null; tags?: string[]; notes?: string | null } = {};
    if (b.category !== undefined) change.category_name = b.category;
    if (b.ibTag !== undefined) change.tags = [...(split.tags ?? []).filter((t) => !isIbTag(t)), ...(b.ibTag ? [b.ibTag] : [])];
    if (b.notes !== undefined) change.notes = b.notes;
    await ctx.ff.updateSplit(groupId, journalId, change);
    invalidateLedger();
    if (b.category !== undefined) await logChange(ctx, groupId, journalId, 'categorie', split.category_name ?? null, b.category);
    if (b.ibTag !== undefined) await logChange(ctx, groupId, journalId, 'aangifte', (split.tags ?? []).find(isIbTag) ?? null, b.ibTag);
    if (b.notes !== undefined) await logChange(ctx, groupId, journalId, 'notitie', split.notes ?? null, b.notes);

    // A manual booking settles the review queue for this transaction (the webhook will confirm).
    if (b.category) {
      await ctx.db
        .prepare(`UPDATE review_item SET status='resolved', resolved_at=datetime('now'), resolved_via='hand' WHERE journal_id=? AND reason='uncategorized' AND status='open'`)
        .run(journalId);
    }
    if (b.ibTag !== undefined) {
      await ctx.db
        .prepare(`UPDATE review_item SET status='resolved', resolved_at=datetime('now'), resolved_via='hand' WHERE journal_id=? AND reason='ib_candidate' AND status='open'`)
        .run(journalId);
    }
    return { ok: true };
  });
}

const needsCategory = (t: FlatTx) => (t.type === 'withdrawal' || t.type === 'deposit') && !t.category;
