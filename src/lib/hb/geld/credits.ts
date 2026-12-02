import type { AppContext } from '../context';
import { getWholeLedger, invalidateLedger, isoDate } from '../ledger/cache';
import { toCents } from '../money';
import { logChange } from './txlog';

/**
 * Contant geld, cadeaukaarten en tegoeden (bouwplan 5.7).
 * - Kas: a Firefly asset account (role cashWalletAsset, kind 'kas'). An ATM withdrawal from the bank
 *   becomes a transfer bank → Kas; cash spending is a withdrawal from Kas; after counting, the
 *   difference is booked as "Kasverschil".
 * - Tegoed (cadeaukaart, waardebon, winkeltegoed, OV-saldo): a Firefly asset account (kind 'tegoed')
 *   with issuer, expiry and optionally the last four digits in credit_meta. Never a pin, full card
 *   number or security code. Balance = Firefly's balance (begin + top-ups − spending), never negative.
 */

export class CreditError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface Credit {
  accountId: string;
  name: string;
  issuer: string;
  balanceCents: number;
  expires: string | null;
  daysLeft: number | null;
  last4: string | null;
  note: string | null;
  closed: boolean;
}

export interface CashView {
  account: { id: string; name: string; balanceCents: number } | null;
  /** Bank withdrawals that look like an ATM withdrawal and are not a transfer to Kas yet. */
  atm: { groupId: number; journalId: number; date: string; description: string; account: string | null; cents: number }[];
}

const ATM = /(geldautomaat|geldopname|geld opname|pinautomaat|cash withdrawal|atm\b|opname\s+(?:bank|geld)|chipknip)/i;

const kindOf = async (ctx: AppContext) => new Map((await ctx.db.prepare('SELECT account_id, kind FROM account_kind').all() as { account_id: string; kind: string }[]).map((r) => [r.account_id, r.kind]));
const dayBefore = (iso: string) => new Date(Date.parse(iso) - 86_400_000).toISOString().slice(0, 10);
const daysTo = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

export async function listCredits(ctx: AppContext): Promise<Credit[]> {
  const kinds = await kindOf(ctx);
  const meta = new Map((await ctx.db.prepare('SELECT * FROM credit_meta').all() as { account_id: string; issuer: string; expires: string | null; last4: string | null; note: string | null; closed_at: string | null }[]).map((m) => [m.account_id, m]));
  const today = isoDate(ctx.now());
  const assets = await ctx.ff.listAccounts('asset');
  return assets
    .filter((a) => kinds.get(a.id) === 'tegoed')
    .map((a): Credit => {
      const m = meta.get(a.id);
      return {
        accountId: a.id,
        name: a.attributes.name,
        issuer: m?.issuer ?? a.attributes.name,
        balanceCents: toCents(a.attributes.current_balance),
        expires: m?.expires ?? null,
        daysLeft: m?.expires ? daysTo(today, m.expires) : null,
        last4: m?.last4 ?? null,
        note: m?.note ?? null,
        closed: Boolean(m?.closed_at) || !a.attributes.active,
      };
    })
    .sort((x, y) => Number(x.closed) - Number(y.closed) || (x.daysLeft ?? 9e9) - (y.daysLeft ?? 9e9));
}

export async function addCredit(ctx: AppContext, c: { issuer: string; balanceCents: number; expires: string | null; last4: string | null; note: string | null }): Promise<{ accountId: string }> {
  if (c.last4 && !/^\d{4}$/.test(c.last4)) throw new CreditError(400, 'Alleen de laatste vier cijfers, geen volledig kaartnummer.');
  const today = isoDate(ctx.now());
  const name = `Tegoed ${c.issuer}${c.last4 ? ` …${c.last4}` : ''}`;
  const acc = await ctx.ff.createAccount({ name, type: 'asset', account_role: 'defaultAsset', opening_balance: (c.balanceCents / 100).toFixed(2), opening_balance_date: dayBefore(today), currency_code: 'EUR', include_net_worth: true });
  await ctx.db.prepare(`INSERT INTO account_kind (account_id, kind) VALUES (?, 'tegoed') ON CONFLICT(account_id) DO UPDATE SET kind = 'tegoed'`).run(acc.id);
  await ctx.db.prepare('INSERT INTO credit_meta (account_id, issuer, expires, last4, note) VALUES (?, ?, ?, ?, ?)').run(acc.id, c.issuer, c.expires, c.last4, c.note);
  invalidateLedger();
  return { accountId: acc.id };
}

export async function updateCredit(ctx: AppContext, accountId: string, c: { expires?: string | null; note?: string | null; closed?: boolean }): Promise<boolean> {
  const cur = await ctx.db.prepare('SELECT * FROM credit_meta WHERE account_id = ?').get(accountId) as { expires: string | null; note: string | null; closed_at: string | null } | undefined;
  if (!cur) return false;
  await ctx.db
    .prepare(`UPDATE credit_meta SET expires = ?, note = ?, closed_at = ?, updated_at = datetime('now') WHERE account_id = ?`)
    .run(c.expires === undefined ? cur.expires : c.expires, c.note === undefined ? cur.note : c.note, c.closed === undefined ? cur.closed_at : c.closed ? new Date().toISOString() : null, accountId);
  return true;
}

async function ownAccount(ctx: AppContext, id: string, kind: 'tegoed' | 'kas') {
  if ((await kindOf(ctx)).get(id) !== kind) throw new CreditError(404, kind === 'kas' ? 'Geen kasrekening.' : 'Tegoed niet gevonden.');
  return ctx.ff.getAccount(id);
}

/** Spending from a credit or from cash: a withdrawal from that account. */
export async function spend(ctx: AppContext, accountId: string, kind: 'tegoed' | 'kas', s: { amountCents: number; description: string; category: string | null; date?: string }): Promise<{ groupId: string }> {
  const acc = await ownAccount(ctx, accountId, kind);
  const balance = toCents(acc.attributes.current_balance);
  if (s.amountCents > balance) {
    throw new CreditError(409, `Het saldo is ${eur(balance)}. ${kind === 'tegoed' ? 'Boek het tegoed als besteding en het restant als gewone uitgave van je bankrekening.' : 'Tel eerst de kas (kasverschil) of boek de uitgave van een andere rekening.'}`);
  }
  const date = s.date ?? isoDate(ctx.now());
  const g = await ctx.ff.createTransaction({ type: 'withdrawal', date, amount: (s.amountCents / 100).toFixed(2), description: s.description, source_id: accountId, destination_name: s.description, category_name: s.category ?? undefined }, { applyRules: true });
  await logChange(ctx, Number(g.id), null, 'aangemaakt', null, `${kind === 'kas' ? 'contant' : 'tegoed'} ${eur(s.amountCents)}`);
  invalidateLedger();
  return { groupId: g.id };
}

/** Topping up a credit, or buying one for yourself from a bank account: a transfer. */
export async function topUp(ctx: AppContext, accountId: string, t: { amountCents: number; fromAccountId: string | null; date?: string }): Promise<void> {
  await ownAccount(ctx, accountId, 'tegoed');
  const date = t.date ?? isoDate(ctx.now());
  if (t.fromAccountId) await ctx.ff.createTransaction({ type: 'transfer', date, amount: (t.amountCents / 100).toFixed(2), description: 'Opwaarderen tegoed', source_id: t.fromAccountId, destination_id: accountId });
  else await ctx.ff.createTransaction({ type: 'deposit', date, amount: (t.amountCents / 100).toFixed(2), description: 'Tegoed ontvangen', source_name: 'Tegoed ontvangen', destination_id: accountId });
  invalidateLedger();
}

export async function cashView(ctx: AppContext): Promise<CashView> {
  const kinds = await kindOf(ctx);
  const assets = await ctx.ff.listAccounts('asset');
  const kas = assets.find((a) => kinds.get(a.id) === 'kas' && a.attributes.active);
  const ledger = await getWholeLedger(ctx);
  const atm = ledger
    .filter((t) => t.type === 'withdrawal' && ATM.test(`${t.counterparty ?? ''} ${t.description}`))
    .slice(0, 20)
    .map((t) => ({ groupId: t.groupId, journalId: t.journalId, date: t.date, description: t.description, account: t.account, cents: t.cents }));
  return { account: kas ? { id: kas.id, name: kas.attributes.name, balanceCents: toCents(kas.attributes.current_balance) } : null, atm };
}

export async function ensureCash(ctx: AppContext, startCents: number): Promise<{ accountId: string }> {
  const v = await cashView(ctx);
  if (v.account) return { accountId: v.account.id };
  const acc = await ctx.ff.createAccount({ name: 'Kas', type: 'asset', account_role: 'cashWalletAsset', opening_balance: (startCents / 100).toFixed(2), opening_balance_date: dayBefore(isoDate(ctx.now())), currency_code: 'EUR' });
  await ctx.db.prepare(`INSERT INTO account_kind (account_id, kind) VALUES (?, 'kas') ON CONFLICT(account_id) DO UPDATE SET kind = 'kas'`).run(acc.id);
  invalidateLedger();
  return { accountId: acc.id };
}

/** An ATM withdrawal becomes a transfer from the bank to Kas (no expense: the money is still yours). */
export async function atmToCash(ctx: AppContext, groupId: number, journalId: number): Promise<void> {
  const v = await cashView(ctx);
  if (!v.account) throw new CreditError(409, 'Maak eerst een kasrekening aan.');
  const g = await ctx.ff.getTransactionGroup(groupId);
  const s = g.attributes.transactions.find((t) => Number(t.transaction_journal_id) === journalId);
  if (!s || s.type !== 'withdrawal') throw new CreditError(400, 'Alleen een opname (uitgave) kan naar de kas.');
  await ctx.ff.updateSplitRaw(groupId, journalId, { type: 'transfer', destination_id: v.account.id, category_name: null });
  await logChange(ctx, groupId, journalId, 'soort', 'uitgave', `overboeking naar ${v.account.name}`);
  invalidateLedger();
}

/** After counting the cash: books the difference with the balance as "Kasverschil". */
export async function countCash(ctx: AppContext, countedCents: number): Promise<{ differenceCents: number }> {
  const v = await cashView(ctx);
  if (!v.account) throw new CreditError(409, 'Maak eerst een kasrekening aan.');
  const diff = countedCents - v.account.balanceCents;
  if (diff === 0) return { differenceCents: 0 };
  const date = isoDate(ctx.now());
  const amount = (Math.abs(diff) / 100).toFixed(2);
  if (diff < 0) await ctx.ff.createTransaction({ type: 'withdrawal', date, amount, description: 'Kasverschil', source_id: v.account.id, destination_name: 'Kasverschil' }, { applyRules: false });
  else await ctx.ff.createTransaction({ type: 'deposit', date, amount, description: 'Kasverschil', source_name: 'Kasverschil', destination_id: v.account.id }, { applyRules: false });
  invalidateLedger();
  return { differenceCents: diff };
}

const eur = (c: number) => `€ ${(c / 100).toLocaleString('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
