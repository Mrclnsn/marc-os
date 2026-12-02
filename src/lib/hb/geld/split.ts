import type { AppContext } from '../context';
import { invalidateLedger } from '../ledger/cache';
import { toCents } from '../money';
import { logChange } from './txlog';

/**
 * Transactie splitsen (bouwplan 5.1): one withdrawal or deposit into parts with their own category
 * (and IB tag). The parts add up to the transaction. Firefly stores it as a group with several
 * splits; the first part keeps the original journal.
 */

export class SplitError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface SplitPart {
  amountCents: number;
  category: string | null;
  description?: string;
  tag?: string | null;
}

export async function splitTransaction(ctx: AppContext, groupId: number, parts: SplitPart[]): Promise<{ journals: number }> {
  const g = await ctx.ff.getTransactionGroup(groupId).catch(() => null);
  if (!g) throw new SplitError(404, 'Transactie niet gevonden.');
  const splits = g.attributes.transactions;
  const first = splits[0]!;
  if (first.type !== 'withdrawal' && first.type !== 'deposit') throw new SplitError(400, 'Alleen een uitgave of ontvangst kan gesplitst worden.');
  const total = splits.reduce((t, s) => t + Math.abs(toCents(s.amount)), 0);
  if (parts.length < 1) throw new SplitError(400, 'Geef minstens één deel.');
  if (parts.some((p) => p.amountCents <= 0)) throw new SplitError(400, 'Elk deel moet een bedrag hebben.');
  const sum = parts.reduce((t, p) => t + p.amountCents, 0);
  if (sum !== total) throw new SplitError(400, `De delen tellen op tot € ${(sum / 100).toFixed(2).replace('.', ',')}, de transactie is € ${(total / 100).toFixed(2).replace('.', ',')}.`);
  const cats = new Set((await ctx.ff.listCategories()).map((c) => c.attributes.name));
  for (const p of parts) if (p.category && !cats.has(p.category)) throw new SplitError(400, `Onbekende categorie: ${p.category}`);

  const title = first.description;
  const body = parts.map((p, i) => {
    const keep = splits[i];
    const common = {
      type: first.type,
      date: first.date,
      amount: (p.amountCents / 100).toFixed(2),
      description: p.description?.trim() || first.description,
      source_id: first.source_id,
      destination_id: first.destination_id,
      category_name: p.category,
      tags: [...(keep?.tags ?? first.tags ?? []).filter((t) => !t.startsWith('ib-')), ...(p.tag ? [p.tag] : (keep?.tags ?? []).filter((t) => t.startsWith('ib-')))],
      notes: keep?.notes ?? null,
    };
    return keep ? { transaction_journal_id: keep.transaction_journal_id, ...common } : common;
  });
  await ctx.ff.updateGroupSplits(groupId, title, body);
  await logChange(ctx, groupId, null, 'gesplitst', splits.length === 1 ? 'één deel' : `${splits.length} delen`, parts.map((p) => `${(p.amountCents / 100).toFixed(2)} ${p.category ?? 'zonder categorie'}`).join('; '));
  invalidateLedger();
  return { journals: parts.length };
}
