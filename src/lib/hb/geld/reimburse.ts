import type { AppContext } from '../context';
import { getWholeLedger, invalidateLedger } from '../ledger/cache';
import type { FlatTx } from '../ledger/flatten';
import { nameKey } from '../suggest/keys';
import { logChange } from './txlog';

/**
 * Terug te vragen bedragen (bouwplan 5.3): part or all of a withdrawal that someone else pays back
 * (werkgever, verzekeraar, vriend). The withdrawal stays fully in the budget; a linked refund is an
 * income against it (the app gives the refund the same category, so the budget nets them).
 * Openstaand = te vragen − terugontvangen. A refund belongs to one claim; partial refunds are fine.
 */

export class ReimburseError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface Claim {
  id: number;
  journalId: number;
  groupId: number;
  date: string;
  description: string;
  party: string;
  amountCents: number;
  receivedCents: number;
  openCents: number;
  note: string | null;
  closed: boolean;
  payments: { journalId: number; date: string; cents: number }[];
  /** Deposits that may be the refund (same party or the open amount, within 120 days). */
  candidates: { groupId: number; journalId: number; date: string; counterparty: string | null; cents: number }[];
}

type Row = { id: number; journal_id: number; group_id: number; date: string; description: string; party: string; amount_cents: number; note: string | null; closed_at: string | null };

export async function listClaims(ctx: AppContext): Promise<{ claims: Claim[]; openCents: number }> {
  const rows = await ctx.db.prepare('SELECT * FROM reimbursement ORDER BY closed_at IS NOT NULL, date DESC').all() as Row[];
  const pays = await ctx.db.prepare('SELECT reimbursement_id, journal_id, date, amount_cents FROM reimbursement_payment').all() as { reimbursement_id: number; journal_id: number; date: string; amount_cents: number }[];
  const linked = new Set(pays.map((p) => p.journal_id));
  const ledger = rows.some((r) => !r.closed_at) ? await getWholeLedger(ctx) : [];
  const deposits = ledger.filter((t) => t.type === 'deposit' && !linked.has(t.journalId));
  const claims = rows.map((r): Claim => {
    const payments = pays.filter((p) => p.reimbursement_id === r.id).map((p) => ({ journalId: p.journal_id, date: p.date, cents: p.amount_cents }));
    const receivedCents = payments.reduce((t, p) => t + p.cents, 0);
    const openCents = Math.max(0, r.amount_cents - receivedCents);
    const pk = nameKey(r.party);
    const candidates = r.closed_at || openCents === 0
      ? []
      : deposits
          .filter((d) => d.date >= r.date && days(r.date, d.date) <= 120 && ((pk && nameKey(d.counterparty)?.includes(pk)) || d.cents === openCents))
          .slice(0, 5)
          .map((d) => ({ groupId: d.groupId, journalId: d.journalId, date: d.date, counterparty: d.counterparty, cents: d.cents }));
    return { id: r.id, journalId: r.journal_id, groupId: r.group_id, date: r.date, description: r.description, party: r.party, amountCents: r.amount_cents, receivedCents, openCents, note: r.note, closed: Boolean(r.closed_at) || openCents === 0, payments, candidates };
  });
  return { claims, openCents: claims.filter((c) => !c.closed).reduce((t, c) => t + c.openCents, 0) };
}

async function findTx(ctx: AppContext, groupId: number, journalId: number): Promise<FlatTx> {
  const g = await ctx.ff.getTransactionGroup(groupId).catch(() => null);
  const s = g?.attributes.transactions.find((t) => Number(t.transaction_journal_id) === journalId);
  if (!g || !s) throw new ReimburseError(404, 'Transactie niet gevonden.');
  const { flattenSplit } = await import('../ledger/flatten');
  return flattenSplit(groupId, s);
}

export async function createClaim(ctx: AppContext, c: { groupId: number; journalId: number; party: string; amountCents?: number; note?: string | null }): Promise<{ id: number }> {
  const t = await findTx(ctx, c.groupId, c.journalId);
  if (t.type !== 'withdrawal') throw new ReimburseError(400, 'Alleen een uitgave kan (deels) terug te vragen zijn.');
  const max = Math.abs(t.cents);
  const amount = c.amountCents ?? max;
  if (amount > max) throw new ReimburseError(400, 'Het terug te vragen bedrag is hoger dan de uitgave.');
  const already = (await ctx.db.prepare('SELECT COALESCE(SUM(amount_cents), 0) AS t FROM reimbursement WHERE journal_id = ?').get(c.journalId) as { t: number }).t;
  if (already + amount > max) throw new ReimburseError(409, 'Van deze uitgave staat al (een deel) als terug te vragen.');
  const r = await ctx.db.prepare('INSERT INTO reimbursement (journal_id, group_id, date, description, party, amount_cents, note) VALUES (?, ?, ?, ?, ?, ?, ?)').run(c.journalId, c.groupId, t.date, t.description || t.counterparty || 'Uitgave', c.party, amount, c.note ?? null);
  await logChange(ctx, c.groupId, c.journalId, 'terug te vragen', null, `${(amount / 100).toFixed(2)} bij ${c.party}`);
  return { id: Number(r.lastInsertRowid) };
}

/** Links a received payment; the refund gets the category of the expense (so the budget nets them). */
export async function linkPayment(ctx: AppContext, claimId: number, p: { groupId: number; journalId: number; amountCents?: number }): Promise<void> {
  const claim = await ctx.db.prepare('SELECT * FROM reimbursement WHERE id = ?').get(claimId) as Row | undefined;
  if (!claim) throw new ReimburseError(404, 'Niet gevonden.');
  const dep = await findTx(ctx, p.groupId, p.journalId);
  if (dep.type !== 'deposit') throw new ReimburseError(400, 'Kies een ontvangst.');
  if (await ctx.db.prepare('SELECT 1 FROM reimbursement_payment WHERE journal_id = ?').get(p.journalId)) throw new ReimburseError(409, 'Deze ontvangst is al gekoppeld.');
  const received = (await ctx.db.prepare('SELECT COALESCE(SUM(amount_cents), 0) AS t FROM reimbursement_payment WHERE reimbursement_id = ?').get(claimId) as { t: number }).t;
  const open = claim.amount_cents - received;
  const amount = Math.min(p.amountCents ?? dep.cents, dep.cents, open);
  if (amount <= 0) throw new ReimburseError(409, 'Er staat niets meer open.');
  await ctx.db.prepare('INSERT INTO reimbursement_payment (reimbursement_id, journal_id, date, amount_cents) VALUES (?, ?, ?, ?)').run(claimId, p.journalId, dep.date, amount);
  const exp = await findTx(ctx, claim.group_id, claim.journal_id).catch(() => null);
  if (exp?.category && dep.category !== exp.category) {
    await ctx.ff.updateSplit(p.groupId, p.journalId, { category_name: exp.category });
    await logChange(ctx, p.groupId, p.journalId, 'categorie', dep.category, exp.category, 'terugbetaling');
    invalidateLedger();
  }
  if (open - amount <= 0) await ctx.db.prepare(`UPDATE reimbursement SET closed_at = datetime('now') WHERE id = ?`).run(claimId);
}

export async function unlinkPayment(ctx: AppContext, claimId: number, journalId: number): Promise<boolean> {
  const ok = (await ctx.db.prepare('DELETE FROM reimbursement_payment WHERE reimbursement_id = ? AND journal_id = ?').run(claimId, journalId)).changes > 0;
  if (ok) await ctx.db.prepare('UPDATE reimbursement SET closed_at = NULL WHERE id = ?').run(claimId);
  return ok;
}

export async function closeClaim(ctx: AppContext, id: number, closed: boolean): Promise<boolean> {
  return (await ctx.db.prepare(`UPDATE reimbursement SET closed_at = ${closed ? "datetime('now')" : 'NULL'} WHERE id = ?`).run(id)).changes > 0;
}

export async function deleteClaim(ctx: AppContext, id: number): Promise<boolean> {
  return (await ctx.db.prepare('DELETE FROM reimbursement WHERE id = ?').run(id)).changes > 0;
}

const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
