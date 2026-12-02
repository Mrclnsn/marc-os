import { ledgerStart } from '../import/coverage';
import type { AppContext } from '../context';
import { getSetting, setSetting } from '../db/index';
import { getLedger, isoDate } from '../ledger/cache';
import type { FlatTx } from '../ledger/flatten';
import { toCents } from '../money';
import { expectedIn, isRecurringTx, listRecurring } from '../geld/recurring';

/**
 * Budgets (architecture, data flow 6): budgets and monthly limits live in Firefly; the app shows
 * spent, remaining and a forecast to the end of the month. Nothing is stored twice.
 *
 * Spent = withdrawals in the month booked on the budget, plus withdrawals without a budget whose
 * category has the same name as the budget (so "Boodschappen" works without a set_budget rule),
 * minus refunds (deposits) on the same budget or category.
 */

export interface BudgetView {
  id: string;
  name: string;
  active: boolean;
  /** Monthly limit in cents (budget limit for the month, else the auto-budget amount). */
  limitCents: number | null;
  limitId: string | null;
  spentCents: number;
  remainingCents: number | null;
  /**
   * Forecast spent at the end of the month: ordinary spending extrapolated (spent / days elapsed ×
   * days in the month), plus the confirmed fixed charges already paid, plus the ones still to come.
   * A budget marked "vaste lasten" is not extrapolated.
   */
  forecastCents: number;
  /** Confirmed fixed charges still expected this month in this budget. */
  expected: { name: string; date: string; cents: number }[];
  pct: number | null;
  fixed: boolean;
  auto: boolean;
}

export interface BudgetMonth {
  month: string; // YYYY-MM
  start: string;
  end: string;
  day: number; // days elapsed (incl. today) — the full month for past months
  days: number;
  budgets: BudgetView[];
  totals: { limitCents: number; spentCents: number; remainingCents: number };
}

export async function fixedBudgetIds(ctx: AppContext): Promise<Set<string>> {
  try {
    return new Set(JSON.parse(await getSetting(ctx.db, 'budget_fixed') ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

export async function setFixed(ctx: AppContext, id: string, fixed: boolean) {
  const s = await fixedBudgetIds(ctx);
  if (fixed) s.add(id);
  else s.delete(id);
  await setSetting(ctx.db, 'budget_fixed', JSON.stringify([...s]));
}

export function monthBounds(ym: string) {
  const [y, m] = ym.split('-').map(Number) as [number, number];
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { start: `${ym}-01`, end: `${ym}-${String(days).padStart(2, '0')}`, days };
}

export function spentFor(name: string, txs: FlatTx[]): number {
  let cents = 0;
  for (const t of txs) {
    const onBudget = t.budget === name || (!t.budget && t.category === name);
    if (!onBudget) continue;
    if (t.type === 'withdrawal') cents += -t.cents;
    else if (t.type === 'deposit') cents -= t.cents;
  }
  return Math.max(0, cents);
}

export async function budgetMonth(ctx: AppContext, ym?: string): Promise<BudgetMonth> {
  const today = isoDate(ctx.now());
  const month = ym ?? today.slice(0, 7);
  const { start, end, days } = monthBounds(month);
  const day = month < today.slice(0, 7) ? days : month > today.slice(0, 7) ? 0 : Number(today.slice(8, 10));
  const from = start < await ledgerStart(ctx) ? await ledgerStart(ctx) : start;
  const txs = from <= end && month <= today.slice(0, 7) ? await getLedger(ctx, from, end < today ? end : today) : [];
  const fixed = await fixedBudgetIds(ctx);

  const budgets = (await ctx.ff.listBudgets()).filter((b) => b.attributes.active);
  const recurring = await listRecurring(ctx);
  const views: BudgetView[] = [];
  for (const b of budgets) {
    const limits = await ctx.ff.listBudgetLimits(b.id, start, end);
    // The limit that covers this month (Firefly's auto-budget creates one per month).
    const lim = limits.find((l) => l.attributes.start.slice(0, 10) <= start && l.attributes.end.slice(0, 10) >= end.slice(0, 10)) ?? limits[0];
    const auto = b.attributes.auto_budget_type !== null && b.attributes.auto_budget_type !== undefined && b.attributes.auto_budget_type !== 'none';
    const limitCents = lim ? toCents(lim.attributes.amount) : auto && b.attributes.auto_budget_amount ? toCents(b.attributes.auto_budget_amount) : null;
    const spentCents = spentFor(b.attributes.name, txs);
    const isFixed = fixed.has(b.id);
    const onBudget = txs.filter((t) => t.budget === b.attributes.name || (!t.budget && t.category === b.attributes.name));
    const recurringSpent = Math.min(spentCents, onBudget.filter((t) => isRecurringTx(recurring, t)).reduce((a, t) => a - t.cents, 0));
    const variable = spentCents - recurringSpent;
    const exp = (await expectedIn(ctx, start, end, today, onBudget)).filter((r) => r.category === b.attributes.name);
    const expCents = exp.reduce((a, r) => a + r.amountCents, 0);
    const extrapolated = isFixed || day === 0 || day >= days ? variable : Math.round((variable / day) * days);
    const forecastCents = extrapolated + recurringSpent + (day >= days ? 0 : expCents);
    views.push({
      id: b.id,
      name: b.attributes.name,
      active: b.attributes.active,
      limitCents,
      limitId: lim?.id ?? null,
      spentCents,
      remainingCents: limitCents === null ? null : limitCents - spentCents,
      forecastCents,
      expected: day >= days ? [] : exp.map((r) => ({ name: r.name, date: r.nextDate!, cents: r.amountCents })),
      pct: limitCents ? Math.round((spentCents / limitCents) * 100) : null,
      fixed: isFixed,
      auto,
    });
  }
  views.sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1));
  const limitCents = views.reduce((a, v) => a + (v.limitCents ?? 0), 0);
  const spentCents = views.reduce((a, v) => a + v.spentCents, 0);
  return { month, start, end, day, days, budgets: views, totals: { limitCents, spentCents, remainingCents: limitCents - spentCents } };
}

export interface BudgetYearView {
  id: string;
  name: string;
  amountCents: number | null;
  spentCents: number;
  forecastCents: number;
  pct: number | null;
}

/** Year budgets (bouwplan 5.2): an amount per year per budget next to the monthly limits. */
export async function budgetYear(ctx: AppContext, year: number): Promise<{ year: number; dayOfYear: number; daysInYear: number; budgets: BudgetYearView[] }> {
  const today = isoDate(ctx.now());
  const start = `${year}-01-01`;
  const end = `${year}-12-31`;
  const daysInYear = new Date(Date.UTC(year, 1, 29)).getUTCMonth() === 1 ? 366 : 365;
  const dayOfYear = today < start ? 0 : today > end ? daysInYear : Math.round((Date.parse(today) - Date.parse(start)) / 86_400_000) + 1;
  const from = start < await ledgerStart(ctx) ? await ledgerStart(ctx) : start;
  const to = end < today ? end : today;
  const txs = from <= to ? await getLedger(ctx, from, to) : [];
  // The ledger may start during the year: extrapolate over the covered days only.
  const covered = from > to ? 0 : Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
  const remaining = Math.max(0, Math.round((Date.parse(end) - Date.parse(to)) / 86_400_000));
  const amounts = new Map((await ctx.db.prepare('SELECT budget_id, amount_cents FROM budget_year WHERE year = ?').all(year) as { budget_id: string; amount_cents: number }[]).map((r) => [r.budget_id, r.amount_cents]));
  const out: BudgetYearView[] = [];
  for (const b of (await ctx.ff.listBudgets()).filter((x) => x.attributes.active)) {
    const spentCents = spentFor(b.attributes.name, txs);
    const forecastCents = covered > 0 ? spentCents + Math.round((spentCents / covered) * remaining) : spentCents;
    const amountCents = amounts.get(b.id) ?? null;
    out.push({ id: b.id, name: b.attributes.name, amountCents, spentCents, forecastCents, pct: amountCents ? Math.round((spentCents / amountCents) * 100) : null });
  }
  out.sort((a, b) => (b.amountCents !== null ? 1 : 0) - (a.amountCents !== null ? 1 : 0) || (b.pct ?? -1) - (a.pct ?? -1));
  return { year, dayOfYear, daysInYear, budgets: out };
}

export async function setBudgetYear(ctx: AppContext, budgetId: string, year: number, amountCents: number | null): Promise<void> {
  if (amountCents === null) await ctx.db.prepare('DELETE FROM budget_year WHERE budget_id = ? AND year = ?').run(budgetId, year);
  else await ctx.db.prepare('INSERT INTO budget_year (budget_id, year, amount_cents) VALUES (?, ?, ?) ON CONFLICT(budget_id, year) DO UPDATE SET amount_cents = excluded.amount_cents').run(budgetId, year, amountCents);
}
