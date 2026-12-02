import type { AppContext } from '../context';

/**
 * Which periods the household ledger covers per account. From LEDGER_START on, the bank link (or the
 * manual import) covers every account; uploaded bank files add earlier periods (account_coverage).
 */

export interface Range {
  from: string;
  to: string;
}

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Merged ranges (adjacent days join) per account, including the bank-link period. */
export async function coverageOf(ctx: AppContext, accountId: string): Promise<Range[]> {
  const rows = await ctx.db.prepare('SELECT from_date AS "from", to_date AS "to" FROM account_coverage WHERE account_id = ? ORDER BY from_date').all(accountId) as unknown as Range[];
  return merge([...rows, { from: ctx.config.LEDGER_START, to: '9999-12-31' }]);
}

export function merge(ranges: Range[]): Range[] {
  const sorted = [...ranges].sort((a, b) => a.from.localeCompare(b.from));
  const out: Range[] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r.from <= addDays(last.to, 1)) {
      if (r.to > last.to) last.to = r.to;
    } else out.push({ ...r });
  }
  return out;
}

export const covers = (ranges: Range[], date: string) => ranges.some((r) => r.from <= date && date <= r.to);

/** The parts of [from, to] that are not covered. */
export function gaps(ranges: Range[], from: string, to: string): Range[] {
  const out: Range[] = [];
  let cur = from;
  for (const r of merge(ranges)) {
    if (r.to < cur) continue;
    if (r.from > to) break;
    if (r.from > cur) out.push({ from: cur, to: addDays(r.from, -1) < to ? addDays(r.from, -1) : to });
    if (r.to >= to) return out;
    cur = addDays(r.to, 1);
    if (cur > to) return out;
  }
  if (cur <= to) out.push({ from: cur, to });
  return out;
}

/** First day the ledger holds anything: LEDGER_START, or earlier when bank files were uploaded. */
export async function ledgerStart(ctx: AppContext): Promise<string> {
  const r = await ctx.db.prepare('SELECT MIN(from_date) AS d FROM account_coverage').get() as { d: string | null };
  return r.d && r.d < ctx.config.LEDGER_START ? r.d : ctx.config.LEDGER_START;
}

export async function addCoverage(ctx: AppContext, accountId: string, from: string, to: string, source: string, added: number): Promise<void> {
  await ctx.db.prepare('INSERT INTO account_coverage (account_id, from_date, to_date, source, added) VALUES (?, ?, ?, ?, ?)').run(accountId, from, to, source, added);
}

export async function coverageAll(ctx: AppContext): Promise<Map<string, Range[]>> {
  const ids = (await ctx.db.prepare('SELECT DISTINCT account_id FROM account_coverage').all() as { account_id: string }[]).map((r) => r.account_id);
  const out = new Map<string, Range[]>();
  for (const id of ids) out.set(id, await coverageOf(ctx, id));
  return out;
}

export { addDays };
