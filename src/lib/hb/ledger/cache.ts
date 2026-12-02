import { ledgerStart } from '../import/coverage';
import type { AppContext } from '../context';
import { flatten, type FlatTx } from './flatten';

/**
 * Short-lived cache of Firefly transactions per date range. Firefly is the only store;
 * this just avoids asking it again for every screen. Cleared on every webhook.
 */
const TTL_MS = 2 * 60 * 1000;
const cache = new Map<string, { at: number; data: Promise<FlatTx[]> }>();

export function invalidateLedger(): void {
  cache.clear();
}

export function getLedger(ctx: AppContext, start: string, end: string): Promise<FlatTx[]> {
  const key = `${start}|${end}`;
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && now - hit.at < TTL_MS) return hit.data;
  const data = ctx.ff.listTransactions(start, end).then(flatten);
  data.catch(() => cache.delete(key));
  cache.set(key, { at: now, data });
  return data;
}

/** All transactions in the book so far (from the ledger start to today). */
export async function getWholeLedger(ctx: AppContext): Promise<FlatTx[]> {
  return getLedger(ctx, await ledgerStart(ctx), isoDate(ctx.now()));
}

export function isoDate(d: Date): string {
  // Local date in the configured time zone (TZ is set in the container).
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: process.env.TZ || 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  return parts;
}
