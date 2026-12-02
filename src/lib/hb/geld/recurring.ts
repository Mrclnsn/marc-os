import type { AppContext } from '../context';
import { getWholeLedger, isoDate } from '../ledger/cache';
import type { FlatTx } from '../ledger/flatten';
import { nameKey } from '../suggest/keys';

/**
 * Vaste lasten en abonnementen (bouwplan 5.2): a payment to the same counterparty with a similar
 * amount, three times or more at a fixed rhythm (month, quarter, year), is proposed as a fixed
 * charge. It only counts (in the budget forecast) after the user confirms it.
 */

export type Interval = 'maand' | 'kwartaal' | 'jaar';
export interface Recurring {
  key: string;
  name: string;
  interval: Interval;
  amountCents: number;
  day: number | null;
  category: string | null;
  status: 'voorstel' | 'bevestigd' | 'afgewezen';
  lastDate: string | null;
  nextDate: string | null;
  count: number;
}

const RANGES: { interval: Interval; min: number; max: number; months: number }[] = [
  { interval: 'maand', min: 25, max: 36, months: 1 },
  { interval: 'kwartaal', min: 84, max: 98, months: 3 },
  { interval: 'jaar', min: 350, max: 380, months: 12 },
];
const MIN_COUNT = 3;
/** Amounts within this share of the median count as "similar" (price changes, usage). */
const AMOUNT_TOLERANCE = 0.15;

const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : Math.round((s[m - 1]! + s[m]!) / 2);
};

export function addMonths(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const target = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return target.toISOString().slice(0, 10);
}

/** Pure detection on a list of transactions (newest first or any order). */
export function detectRecurring(txs: FlatTx[]): Omit<Recurring, 'status'>[] {
  const groups = new Map<string, FlatTx[]>();
  for (const t of txs) {
    if (t.type !== 'withdrawal') continue;
    const k = nameKey(t.counterparty) ?? (t.counterpartyIban ? `iban:${t.counterpartyIban}` : null);
    if (!k) continue;
    groups.set(k, [...(groups.get(k) ?? []), t]);
  }
  const out: Omit<Recurring, 'status'>[] = [];
  for (const [k, list] of groups) {
    if (list.length < MIN_COUNT) continue;
    const sorted = [...list].sort((a, b) => a.date.localeCompare(b.date));
    // A counterparty can have several charges (two subscriptions at one provider): split by amount.
    const byAmount: FlatTx[][] = [];
    for (const t of sorted) {
      const amt = Math.abs(t.cents);
      const g = byAmount.find((x) => Math.abs(Math.abs(median(x.map((y) => y.cents))) - amt) <= Math.abs(median(x.map((y) => y.cents))) * AMOUNT_TOLERANCE);
      if (g) g.push(t);
      else byAmount.push([t]);
    }
    for (const series of byAmount) {
      if (series.length < MIN_COUNT) continue;
      const gaps = series.slice(1).map((t, i) => days(series[i]!.date, t.date));
      const g = median(gaps);
      const r = RANGES.find((x) => g >= x.min && g <= x.max);
      if (!r) continue;
      // Most gaps must fit the rhythm (one missed or double payment is fine).
      const fit = gaps.filter((x) => x >= r.min && x <= r.max).length;
      if (fit < Math.max(MIN_COUNT - 1, Math.ceil(gaps.length * 0.7))) continue;
      const last = series[series.length - 1]!;
      const amountCents = median(series.map((t) => Math.abs(t.cents)));
      const cats = series.map((t) => t.category).filter(Boolean) as string[];
      const category = cats.length ? (cats.sort((a, b) => cats.filter((c) => c === b).length - cats.filter((c) => c === a).length)[0] ?? null) : null;
      out.push({
        key: `${k}|${r.interval}|${Math.round(amountCents / 100)}`,
        name: last.counterparty ?? k,
        interval: r.interval,
        amountCents,
        day: Number(last.date.slice(8, 10)),
        category,
        lastDate: last.date,
        nextDate: addMonths(last.date, r.months),
        count: series.length,
      });
    }
  }
  return out.sort((a, b) => b.amountCents - a.amountCents);
}

type Row = { key: string; name: string; interval: Interval; amount_cents: number; day: number | null; category: string | null; status: Recurring['status']; last_date: string | null; next_date: string | null; count: number };
const fromRow = (r: Row): Recurring => ({ key: r.key, name: r.name, interval: r.interval, amountCents: r.amount_cents, day: r.day, category: r.category, status: r.status, lastDate: r.last_date, nextDate: r.next_date, count: r.count });

/** Detects on the whole ledger and stores the result; the user's decision per charge is kept. */
export async function refreshRecurring(ctx: AppContext): Promise<Recurring[]> {
  const found = detectRecurring(await getWholeLedger(ctx));
  const up = await ctx.db.prepare(
    `INSERT INTO recurring (key, name, interval, amount_cents, day, category, last_date, next_date, count) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET name = excluded.name, amount_cents = excluded.amount_cents, day = excluded.day,
       category = COALESCE(recurring.category, excluded.category), last_date = excluded.last_date, next_date = excluded.next_date,
       count = excluded.count, updated_at = datetime('now')`,
  );
  for (const f of found) await up.run(f.key, f.name, f.interval, f.amountCents, f.day, f.category, f.lastDate, f.nextDate, f.count);
  return await listRecurring(ctx);
}

export async function listRecurring(ctx: AppContext): Promise<Recurring[]> {
  return (await ctx.db.prepare(`SELECT * FROM recurring ORDER BY status = 'afgewezen', amount_cents DESC`).all() as Row[]).map(fromRow);
}

export async function setRecurring(ctx: AppContext, key: string, change: { status?: Recurring['status']; category?: string | null }): Promise<boolean> {
  const cur = await ctx.db.prepare('SELECT key FROM recurring WHERE key = ?').get(key);
  if (!cur) return false;
  if (change.status) await ctx.db.prepare(`UPDATE recurring SET status = ?, updated_at = datetime('now') WHERE key = ?`).run(change.status, key);
  if (change.category !== undefined) await ctx.db.prepare(`UPDATE recurring SET category = ?, updated_at = datetime('now') WHERE key = ?`).run(change.category, key);
  return true;
}

/** Monthly cost of the confirmed charges (a quarter counts a third, a year a twelfth). */
export function monthlyCost(list: Recurring[]): number {
  return list.filter((r) => r.status === 'bevestigd').reduce((t, r) => t + Math.round(r.amountCents / (r.interval === 'maand' ? 1 : r.interval === 'kwartaal' ? 3 : 12)), 0);
}

/**
 * Confirmed charges expected in the rest of a period: due after `today`, on or before `end`, and not
 * paid yet in the period (no payment of that counterparty after `start`).
 */
export async function expectedIn(ctx: AppContext, start: string, end: string, today: string, paid: FlatTx[]): Promise<Recurring[]> {
  const list = (await listRecurring(ctx)).filter((r) => r.status === 'bevestigd');
  const out: Recurring[] = [];
  for (const r of list) {
    if (!r.nextDate) continue;
    let next = r.nextDate;
    const months = r.interval === 'maand' ? 1 : r.interval === 'kwartaal' ? 3 : 12;
    // Roll forward past dates that already went by (a payment the ledger has not seen yet).
    while (next <= today && next < start) next = addMonths(next, months);
    if (next <= today || next > end) continue;
    const ck = r.key.split('|')[0]!;
    const already = paid.some((t) => t.date >= start && t.type === 'withdrawal' && (nameKey(t.counterparty) ?? '') === ck && Math.abs(Math.abs(t.cents) - r.amountCents) <= r.amountCents * AMOUNT_TOLERANCE);
    if (!already) out.push({ ...r, nextDate: next });
  }
  return out;
}

export function isRecurringTx(list: Recurring[], t: FlatTx): boolean {
  if (t.type !== 'withdrawal') return false;
  const ck = nameKey(t.counterparty) ?? '';
  return list.some((r) => r.status === 'bevestigd' && r.key.split('|')[0] === ck && Math.abs(Math.abs(t.cents) - r.amountCents) <= r.amountCents * AMOUNT_TOLERANCE);
}

export const today = (ctx: AppContext) => isoDate(ctx.now());
