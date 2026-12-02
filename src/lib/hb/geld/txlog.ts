import type { AppContext } from '../context';

/**
 * Wijzigingslog per transactie (bouwplan 5.1, fase B): every change the app makes to a transaction
 * (category, IB tag, note, split, linked refund), with the old and new value. Firefly stays the
 * store of the transaction itself; this only records who changed what, so a booking stays traceable.
 */

export async function logChange(ctx: AppContext, groupId: number, journalId: number | null, field: string, oldValue: string | null, newValue: string | null, via = 'app'): Promise<void> {
  if ((oldValue ?? '') === (newValue ?? '')) return;
  await ctx.db.prepare('INSERT INTO tx_log (group_id, journal_id, field, old, new, via) VALUES (?, ?, ?, ?, ?, ?)').run(groupId, journalId, field, oldValue, newValue, via);
}

export async function txLog(ctx: AppContext, groupId: number): Promise<{ at: string; journalId: number | null; field: string; old: string | null; new: string | null; via: string }[]> {
  return (await ctx.db.prepare('SELECT at, journal_id, field, old, new, via FROM tx_log WHERE group_id = ? ORDER BY id DESC').all(groupId) as { at: string; journal_id: number | null; field: string; old: string | null; new: string | null; via: string }[]).map((r) => ({
    at: r.at,
    journalId: r.journal_id,
    field: r.field,
    old: r.old,
    new: r.new,
    via: r.via,
  }));
}
