import { z } from 'zod';
import type { AppContext } from '../context';
import { getSetting, setSetting } from '../db/index';
import { ledgerStart } from '../import/coverage';
import { isoDate } from '../ledger/cache';
import { toCents } from '../money';

/**
 * Vermogen: bezittingen en schulden (bouwplan 5.4).
 * nettovermogen = saldi van de rekeningen + laatste waardering van bezittingen − schulden.
 * An investment account counts once: money balance + value of the holdings (valuation), never also
 * as a separate possession. Debts: Firefly liability accounts (mortgage, loan, debt) and debts the
 * user adds by hand (studieschuld, lening bij familie). Possessions outside the bank (woning, auto,
 * …) are kept as a value on a date.
 */

export const Extra = z.object({
  naam: z.string().trim().min(1).max(100),
  soort: z.enum(['woning', 'bezitting', 'schuld']),
  /** Value (possession) or balance (debt) in euros, positive. */
  bedrag: z.number().min(0).max(100_000_000),
  datum: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  /** For a debt: interest in percent per year (for the record). */
  rente: z.number().min(0).max(100).nullable().default(null),
});
export type Extra = z.infer<typeof Extra>;
type StoredExtra = Extra & { id: number };

export async function extras(ctx: AppContext): Promise<StoredExtra[]> {
  try {
    return JSON.parse(await getSetting(ctx.db, 'vermogen_extra') ?? '[]') as StoredExtra[];
  } catch {
    return [];
  }
}
async function saveExtras(ctx: AppContext, list: StoredExtra[]) {
  await setSetting(ctx.db, 'vermogen_extra', JSON.stringify(list));
}
export async function addExtra(ctx: AppContext, e: Extra): Promise<{ id: number }> {
  const list = await extras(ctx);
  const id = list.reduce((m, x) => Math.max(m, x.id), 0) + 1;
  await saveExtras(ctx, [...list, { ...e, id }]);
  return { id };
}
export async function updateExtra(ctx: AppContext, id: number, e: Extra): Promise<boolean> {
  const list = await extras(ctx);
  if (!list.some((x) => x.id === id)) return false;
  await saveExtras(ctx, list.map((x) => (x.id === id ? { ...e, id } : x)));
  return true;
}
export async function deleteExtra(ctx: AppContext, id: number): Promise<boolean> {
  const list = await extras(ctx);
  if (!list.some((x) => x.id === id)) return false;
  await saveExtras(ctx, list.filter((x) => x.id !== id));
  return true;
}

export interface VermogenLine {
  naam: string;
  soort: string;
  cents: number;
  bron: 'rekening' | 'waardering' | 'handmatig';
  datum?: string;
  id?: number | string;
}
export interface Vermogen {
  datum: string;
  bezittingen: VermogenLine[];
  schulden: VermogenLine[];
  bezittingenCents: number;
  schuldenCents: number;
  nettoCents: number;
  reeks: { datum: string; bezittingenCents: number; schuldenCents: number; nettoCents: number }[];
}

const KIND_LABEL: Record<string, string> = { betaal: 'Betaalrekening', spaar: 'Spaarrekening', belegging: 'Beleggingsrekening', lijfrente: 'Lijfrente', zakelijk: 'Zakelijke rekening', kas: 'Contant geld', tegoed: 'Tegoed' };

async function snapshot(ctx: AppContext, date: string | undefined): Promise<{ bezittingen: VermogenLine[]; schulden: VermogenLine[] }> {
  const day = date ?? isoDate(ctx.now());
  const kinds = new Map((await ctx.db.prepare('SELECT account_id, kind FROM account_kind').all() as { account_id: string; kind: string }[]).map((r) => [r.account_id, r.kind]));
  const [assets, liabilities] = await Promise.all([ctx.ff.listAccounts('asset', date), ctx.ff.listAccounts('liabilities', date)]);
  const bezittingen: VermogenLine[] = [];
  const schulden: VermogenLine[] = [];
  for (const a of assets) {
    if (!a.attributes.active && toCents(a.attributes.current_balance) === 0) continue;
    const cents = toCents(a.attributes.current_balance);
    const kind = kinds.get(a.id);
    if (cents < 0) schulden.push({ naam: a.attributes.name, soort: a.attributes.account_role === 'ccAsset' ? 'Creditcard' : 'Rood staan', cents: -cents, bron: 'rekening', id: a.id });
    else if (cents > 0) bezittingen.push({ naam: a.attributes.name, soort: (kind && KIND_LABEL[kind]) ?? (a.attributes.account_role === 'savingAsset' ? 'Spaarrekening' : 'Rekening'), cents, bron: 'rekening', id: a.id });
    if (kind === 'belegging') {
      const v = await ctx.db.prepare('SELECT date, value_cents FROM valuation WHERE account_id = ? AND date <= ? ORDER BY date DESC LIMIT 1').get(a.id, day) as { date: string; value_cents: number } | undefined;
      if (v) bezittingen.push({ naam: `${a.attributes.name} — beleggingen`, soort: 'Beleggingen', cents: v.value_cents, bron: 'waardering', datum: v.date, id: a.id });
    }
  }
  for (const l of liabilities) {
    const cents = Math.abs(toCents(l.attributes.current_balance));
    if (!cents) continue;
    schulden.push({ naam: l.attributes.name, soort: l.attributes.liability_type === 'mortgage' ? 'Hypotheek' : l.attributes.liability_type === 'loan' ? 'Lening' : 'Schuld', cents, bron: 'rekening', id: l.id });
  }
  for (const x of (await extras(ctx)).filter((e) => e.datum <= day)) {
    const line: VermogenLine = { naam: x.naam, soort: x.soort === 'woning' ? 'Woning' : x.soort === 'schuld' ? 'Schuld' : 'Bezitting', cents: Math.round(x.bedrag * 100), bron: 'handmatig', datum: x.datum, id: x.id };
    (x.soort === 'schuld' ? schulden : bezittingen).push(line);
  }
  return { bezittingen, schulden };
}

const sum = (l: VermogenLine[]) => l.reduce((t, x) => t + x.cents, 0);
const monthEnd = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);

export async function vermogen(ctx: AppContext, months = 12): Promise<Vermogen> {
  const today = isoDate(ctx.now());
  const now = await snapshot(ctx, undefined);
  const start = await ledgerStart(ctx);
  const reeks: Vermogen['reeks'] = [];
  const [ty, tm] = today.split('-').map(Number) as [number, number];
  for (let i = months - 1; i >= 1; i--) {
    const d = monthEnd(ty, tm - i);
    if (d < start) continue;
    const s = await snapshot(ctx, d);
    reeks.push({ datum: d, bezittingenCents: sum(s.bezittingen), schuldenCents: sum(s.schulden), nettoCents: sum(s.bezittingen) - sum(s.schulden) });
  }
  reeks.push({ datum: today, bezittingenCents: sum(now.bezittingen), schuldenCents: sum(now.schulden), nettoCents: sum(now.bezittingen) - sum(now.schulden) });
  return { datum: today, ...now, bezittingenCents: sum(now.bezittingen), schuldenCents: sum(now.schulden), nettoCents: sum(now.bezittingen) - sum(now.schulden), reeks };
}

/** A debt in Firefly (liability account): hypotheek, lening or andere schuld. */
export async function addLiability(ctx: AppContext, l: { naam: string; soort: 'mortgage' | 'loan' | 'debt'; saldoCents: number; rente: number | null; datum: string }): Promise<{ id: string }> {
  const acc = await ctx.ff.createAccount({
    name: l.naam,
    type: 'liabilities',
    liability_type: l.soort,
    liability_direction: 'credit',
    opening_balance: (l.saldoCents / 100).toFixed(2),
    opening_balance_date: l.datum,
    interest: l.rente !== null ? String(l.rente) : '0',
    interest_period: 'yearly',
    currency_code: 'EUR',
  });
  return { id: acc.id };
}
