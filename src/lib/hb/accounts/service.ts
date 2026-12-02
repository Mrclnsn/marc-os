import { ledgerStart } from '../import/coverage';
import type { AppContext } from '../context';
import { syncConnections } from '../bank/service';
import { getLedger, getWholeLedger, invalidateLedger, isoDate } from '../ledger/cache';
import type { FlatTx } from '../ledger/flatten';
import { toCents } from '../money';

/**
 * Own accounts: balance per account, transactions per account with a running balance, and the
 * opening balance. Firefly holds the balances; the app only reads them and sets the opening balance.
 */

export class AccountError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

export interface AccountView {
  id: string;
  name: string;
  iban: string | null;
  kind: 'asset' | 'liability';
  role: string | null;
  active: boolean;
  balanceCents: number;
  openingCents: number | null;
  openingDate: string | null;
  bank: string | null;
  method: 'psd2' | 'handmatig' | null;
  lastTransaction: string | null;
  /** Earliest transaction (no opening balance); an opening balance must lie before it. */
  firstTransaction: string | null;
  includeNetWorth: boolean;
}

const isLiability = (type: string) => type === 'liabilities' || type === 'liability';

/** Effect of one transaction on one own account, in cents. */
export function deltaFor(t: FlatTx, accountId: string): number {
  let d = 0;
  if (t.accountId === accountId) d += t.type === 'transfer' ? -t.cents : t.cents;
  if (t.toAccountId === accountId) d += t.cents;
  return d;
}

export async function listAccounts(ctx: AppContext): Promise<AccountView[]> {
  const [assets, liabilities, ledger] = await Promise.all([ctx.ff.listAccounts('asset'), ctx.ff.listAccounts('liabilities'), await getWholeLedger(ctx)]);
  const conns = await syncConnections(ctx);
  const bankOf = new Map<string, { bank: string; method: 'psd2' | 'handmatig' }>();
  for (const c of conns) for (const id of JSON.parse(c.account_ids) as string[]) bankOf.set(id, { bank: c.bank, method: c.method });
  const last = new Map<string, string>();
  const first = new Map<string, string>();
  for (const t of ledger) {
    if (t.type === 'opening balance') continue;
    for (const id of [t.accountId, t.toAccountId]) {
      if (id && (!last.has(id) || t.date > last.get(id)!)) last.set(id, t.date);
      if (id && (!first.has(id) || t.date < first.get(id)!)) first.set(id, t.date);
    }
  }
  return [...assets, ...liabilities].map((a) => {
    const x = a.attributes;
    const ob = x.opening_balance_date ? toCents(x.opening_balance ?? '0') : null;
    return {
      id: a.id,
      name: x.name,
      iban: x.iban || null,
      kind: isLiability(x.type) ? 'liability' : 'asset',
      role: x.account_role,
      active: x.active,
      balanceCents: toCents(x.current_balance),
      openingCents: ob,
      openingDate: x.opening_balance_date ? x.opening_balance_date.slice(0, 10) : null,
      bank: bankOf.get(a.id)?.bank ?? null,
      method: bankOf.get(a.id)?.method ?? null,
      lastTransaction: last.get(a.id) ?? null,
      firstTransaction: first.get(a.id) ?? null,
      includeNetWorth: x.include_net_worth !== false,
    };
  });
}

export async function getAccountView(ctx: AppContext, id: string): Promise<AccountView> {
  const all = await listAccounts(ctx);
  const a = all.find((x) => x.id === id);
  if (!a) throw new AccountError('Rekening niet gevonden.', 404);
  return a;
}

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Transactions on one account in a period, newest first, each with the balance after it. */
export async function accountTransactions(ctx: AppContext, id: string, start: string, end: string) {
  const acc = await getAccountView(ctx, id);
  // The opening balance may lie before the ledger start; include it when the period covers it.
  const floor = acc.openingDate && acc.openingDate < await ledgerStart(ctx) ? acc.openingDate : await ledgerStart(ctx);
  const from = start < floor ? floor : start;
  if (from > end) return { account: acc, start, end, startCents: acc.openingCents ?? 0, endCents: acc.openingCents ?? 0, inCents: 0, outCents: 0, items: [] };
  const [txs, endAcc] = await Promise.all([getLedger(ctx, from, end), ctx.ff.getAccount(id, end)]);
  const mine = txs.filter((t) => t.accountId === id || t.toAccountId === id);
  const endCents = toCents(endAcc.attributes.current_balance);
  let running = endCents;
  let inCents = 0;
  let outCents = 0;
  const items = mine.map((t) => {
    const delta = deltaFor(t, id);
    const row = { ...t, delta, balanceAfter: running };
    running -= delta;
    if (t.type !== 'opening balance') {
      if (delta > 0) inCents += delta;
      else outCents += delta;
    }
    return row;
  });
  return { account: acc, start: from, end, startCents: running, endCents, inCents, outCents, items };
}

/**
 * Sets the opening balance. Either directly (amount on a date), or from what the bank says the
 * balance was on a day: the opening balance moves by the difference, so all later balances match.
 */
export async function setOpeningBalance(
  ctx: AppContext,
  id: string,
  input: { date: string; amountCents: number } | { date: string; bankCents: number; bankDate: string },
) {
  const acc = await getAccountView(ctx, id);
  if (acc.kind !== 'asset') throw new AccountError('Het beginsaldo van een schuld stel je in Firefly in.');
  const today = isoDate(ctx.now());
  if (input.date > today) throw new AccountError('De datum van het beginsaldo ligt in de toekomst.');
  const firstTx = (await getWholeLedger(ctx)).filter((t) => (t.accountId === id || t.toAccountId === id) && t.type !== 'opening balance').reduce<string | null>((m, t) => (!m || t.date < m ? t.date : m), null);
  if (firstTx && input.date >= firstTx) throw new AccountError(`Kies een datum vóór de eerste transactie (${firstTx}), meestal de dag ervoor.`);

  let amountCents: number;
  let basis: { bankCents: number; bankDate: string; appCents: number } | null = null;
  if ('amountCents' in input) {
    amountCents = input.amountCents;
  } else {
    if (input.bankDate > today) throw new AccountError('De datum van het banksaldo ligt in de toekomst.');
    const appCents = toCents((await ctx.ff.getAccount(id, input.bankDate)).attributes.current_balance);
    amountCents = (acc.openingCents ?? 0) + (input.bankCents - appCents);
    basis = { bankCents: input.bankCents, bankDate: input.bankDate, appCents };
  }
  await ctx.ff.updateAccount(id, {
    name: acc.name,
    opening_balance: (amountCents / 100).toFixed(2),
    opening_balance_date: input.date,
  });
  invalidateLedger();
  return { previousCents: acc.openingCents, openingCents: amountCents, openingDate: input.date, basis };
}

/**
 * An opening balance dated on or after transactions of the account. It happens when a bank is linked
 * with a recent "vanaf": the opening balance is the bank's balance at the end of that day, and the
 * daily import then adds the 30 days before it. Those transactions are already in the bank's balance,
 * so they count twice. The fix: move the opening balance to the day before the first transaction and
 * take off what happened up to its old date. The balance of today stays as the bank said.
 */
export function openingFix(ledger: FlatTx[], acc: { id: string; openingCents: number | null; openingDate: string | null }): { date: string; cents: number; movedCents: number; count: number } | null {
  if (!acc.openingDate) return null;
  const before = ledger.filter((t) => t.type !== 'opening balance' && (t.accountId === acc.id || t.toAccountId === acc.id) && t.date <= acc.openingDate!);
  if (!before.length) return null;
  const movedCents = before.reduce((a, t) => a + deltaFor(t, acc.id), 0);
  const firstDate = before.reduce((m, t) => (t.date < m ? t.date : m), before[0]!.date);
  return { date: addDays(firstDate, -1), cents: (acc.openingCents ?? 0) - movedCents, movedCents, count: before.length };
}

/** Puts an opening balance that lies on or after transactions before the first one (see openingFix). */
export async function repairOpeningBalance(ctx: AppContext, id: string) {
  const acc = await getAccountView(ctx, id);
  if (acc.kind !== 'asset') throw new AccountError('Het beginsaldo van een schuld stel je in Firefly in.');
  const fix = openingFix(await getWholeLedger(ctx), acc);
  if (!fix) throw new AccountError('Het beginsaldo staat al vóór de eerste transactie.');
  await ctx.ff.updateAccount(id, { name: acc.name, opening_balance: (fix.cents / 100).toFixed(2), opening_balance_date: fix.date });
  invalidateLedger();
  return { previousCents: acc.openingCents, previousDate: acc.openingDate, openingCents: fix.cents, openingDate: fix.date, count: fix.count };
}

export const dayBefore = (iso: string) => addDays(iso, -1);
