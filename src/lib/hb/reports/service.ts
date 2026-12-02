import { ledgerStart } from '../import/coverage';
import type { AppContext } from '../context';
import { budgetMonth, monthBounds } from '../budgets/service';
import { getLedger, isoDate } from '../ledger/cache';
import type { FlatTx } from '../ledger/flatten';
import { toCents } from '../money';

/**
 * Basic reports for the dashboard (architecture, data flow 7, phase 3). Everything is calculated
 * from Firefly on request; nothing is stored twice.
 */

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

const isSpend = (t: FlatTx) => t.type === 'withdrawal';
const isIncome = (t: FlatTx) => t.type === 'deposit';

/** Expenses per category: withdrawals minus refunds (deposits in a spending category). */
export function byCategory(txs: FlatTx[]): { category: string | null; cents: number }[] {
  const m = new Map<string | null, number>();
  for (const t of txs) {
    if (isSpend(t)) m.set(t.category, (m.get(t.category) ?? 0) - t.cents);
  }
  // Refunds reduce the category they belong to (not Inkomen).
  for (const t of txs) {
    if (isIncome(t) && t.category && t.category !== 'Inkomen' && m.has(t.category)) m.set(t.category, m.get(t.category)! - t.cents);
  }
  return [...m.entries()].map(([category, cents]) => ({ category, cents: Math.max(0, cents) })).filter((x) => x.cents > 0).sort((a, b) => (a.category === null ? 1 : b.category === null ? -1 : b.cents - a.cents));
}

export function totals(txs: FlatTx[]) {
  const refunds = txs.filter((t) => isIncome(t) && t.category && t.category !== 'Inkomen').reduce((a, t) => a + t.cents, 0);
  const income = txs.filter((t) => isIncome(t)).reduce((a, t) => a + t.cents, 0) - refunds;
  const spent = txs.filter(isSpend).reduce((a, t) => a - t.cents, 0) - refunds;
  return { incomeCents: income, spentCents: Math.max(0, spent) };
}

export async function overview(ctx: AppContext, ym?: string) {
  const today = isoDate(ctx.now());
  const month = ym ?? today.slice(0, 7);
  const { start, end, days } = monthBounds(month);
  const from = start < await ledgerStart(ctx) ? await ledgerStart(ctx) : start;
  const to = end < today ? end : today;
  const txs = from <= to ? await getLedger(ctx, from, to) : [];
  const day = month === today.slice(0, 7) ? Number(today.slice(8, 10)) : days;

  // Net worth: own accounts now (assets minus liabilities that count for net worth).
  const [assets, liabilities] = await Promise.all([ctx.ff.listAccounts('asset'), ctx.ff.listAccounts('liabilities')]);
  const activeAssets = assets.filter((a) => a.attributes.active);
  const assetCents = activeAssets.reduce((a, x) => a + toCents(x.attributes.current_balance), 0);
  const liabilityCents = liabilities.filter((a) => a.attributes.active && a.attributes.include_net_worth !== false).reduce((a, x) => a + Math.abs(toCents(x.attributes.current_balance)), 0);

  // Income: the largest source this month, for "waarvan … van …".
  const t = totals(txs);
  const sources = new Map<string, number>();
  for (const x of txs.filter((x) => isIncome(x) && (!x.category || x.category === 'Inkomen'))) sources.set(x.counterparty ?? '—', (sources.get(x.counterparty ?? '—') ?? 0) + x.cents);
  const topSource = [...sources.entries()].sort((a, b) => b[1] - a[1])[0] ?? null;

  // Balance per own account through the month: balance the day before + daily movements.
  const balanceStart = addDays(from, -1);
  const series = await Promise.all(
    activeAssets.map(async (a) => {
      const startBal = toCents((await ctx.ff.getAccount(a.id, balanceStart)).attributes.current_balance);
      const deltas = new Map<string, number>();
      for (const x of txs) {
        let d = 0;
        if (x.accountId === a.id) d += x.type === 'transfer' ? -x.cents : x.cents;
        if (x.toAccountId === a.id) d += x.cents;
        if (d) deltas.set(x.date, (deltas.get(x.date) ?? 0) + d);
      }
      const points: { date: string; cents: number }[] = [];
      let bal = startBal;
      for (let dte = from; dte <= to; dte = addDays(dte, 1)) {
        bal += deltas.get(dte) ?? 0;
        points.push({ date: dte, cents: bal });
      }
      return { id: a.id, name: a.attributes.name, role: a.attributes.account_role, points };
    }),
  );

  // Months since the ledger start (max 12): income and expenses.
  const months: { month: string; incomeCents: number; spentCents: number }[] = [];
  let mm = (await ledgerStart(ctx)).slice(0, 7);
  const firstShown = (() => {
    const d = new Date(`${month}-01T12:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() - 11);
    return d.toISOString().slice(0, 7);
  })();
  if (mm < firstShown) mm = firstShown;
  while (mm <= month) {
    const b = monthBounds(mm);
    const f = b.start < await ledgerStart(ctx) ? await ledgerStart(ctx) : b.start;
    const e = b.end < today ? b.end : today;
    const mt = f <= e ? totals(await getLedger(ctx, f, e)) : { incomeCents: 0, spentCents: 0 };
    months.push({ month: mm, ...mt });
    const d = new Date(`${mm}-01T12:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() + 1);
    mm = d.toISOString().slice(0, 7);
  }

  const budgets = await budgetMonth(ctx, month);
  return {
    month,
    day,
    days,
    netWorth: { cents: assetCents - liabilityCents, accounts: activeAssets.length, liabilitiesCents: liabilityCents },
    income: { cents: t.incomeCents, topSource: topSource ? { name: topSource[0], cents: topSource[1] } : null },
    spent: { cents: t.spentCents },
    categories: byCategory(txs),
    balances: series,
    months,
    budgets: budgets.budgets.filter((b) => b.limitCents).slice(0, 4),
  };
}
