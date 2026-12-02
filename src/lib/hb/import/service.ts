import { randomUUID } from 'node:crypto';
import type { AppContext } from '../context';
import type { FfSplit } from '../firefly/types';
import { toCents } from '../money';
import { addCoverage, addDays, coverageOf, gaps, type Range } from './coverage';
import { type BankStatement, type BankTx, FORMAT_LABEL, parseBankFile } from './parse';

/**
 * Transacties uploaden: a bank file (CAMT.053 or CSV) goes into the household ledger, for accounts
 * without an automatic link or for periods before the link. Two steps:
 *   1. preview: read the file, match each account in it to an own account, and mark which
 *      transactions are already in Firefly (same amount, date within 3 days; same IBAN preferred).
 *   2. commit: from the chosen date on ("vanaf"), add only the new ones. The opening balance moves
 *      back so the current balance stays the same, and the period counts as covered.
 * The parsed file is kept in memory for an hour between the two steps; nothing of it is written to disk.
 */

const TTL_MS = 60 * 60 * 1000;
const MATCH_DAYS = 3;

interface Pending {
  id: string;
  filename: string;
  format: string;
  statements: BankStatement[];
  warnings: string[];
  created: number;
}
const pending = new Map<string, Pending>();

function sweep() {
  const now = Date.now();
  for (const [k, p] of pending) if (now - p.created > TTL_MS) pending.delete(k);
}

export class ImportError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

interface Existing {
  date: string;
  cents: number;
  iban: string | null;
}

const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
const normIban = (s: string | null | undefined) => (s ? s.replace(/\s+/g, '').toUpperCase() : null);

/**
 * Pure: which file transactions are not yet in the ledger. Each existing transaction matches at most
 * one file transaction (two identical coffees on one day stay two), within MATCH_DAYS (banks and the
 * importer can use booking or transaction date).
 */
export function markNew(file: BankTx[], existing: Existing[]): boolean[] {
  const used = new Set<number>();
  const order = file.map((t, i) => ({ t, i })).sort((a, b) => a.t.date.localeCompare(b.t.date));
  const isNew = new Array<boolean>(file.length).fill(true);
  // Exact dates first, then the nearby ones, so a match on the same day is never taken by a neighbour.
  for (const pass of [0, 1]) {
    for (const { t, i } of order) {
      if (!isNew[i]) continue;
      let best = -1;
      let bestScore = Infinity;
      existing.forEach((e, j) => {
        if (used.has(j) || e.cents !== t.cents) return;
        const d = Math.abs(days(e.date, t.date));
        if (pass === 0 ? d !== 0 : d > MATCH_DAYS) return;
        const score = d * 2 + (t.counterpartyIban && e.iban && t.counterpartyIban === e.iban ? 0 : 1);
        if (score < bestScore) {
          bestScore = score;
          best = j;
        }
      });
      if (best >= 0) {
        used.add(best);
        isNew[i] = false;
      }
    }
  }
  return isNew;
}

/** Transactions of an own account in Firefly, signed from that account's point of view. */
async function existingOf(ctx: AppContext, accountId: string, from: string, to: string): Promise<Existing[]> {
  const groups = await ctx.ff.listAccountTransactions(accountId, addDays(from, -MATCH_DAYS), addDays(to, MATCH_DAYS));
  const out: Existing[] = [];
  const seen = new Set<string>();
  for (const g of groups)
    for (const s of g.attributes.transactions as FfSplit[]) {
      if (s.type === 'opening balance' || seen.has(s.transaction_journal_id)) continue;
      seen.add(s.transaction_journal_id);
      const amt = toCents(s.amount);
      if (s.destination_id === accountId) out.push({ date: s.date.slice(0, 10), cents: Math.abs(amt), iban: normIban(s.source_iban) });
      else if (s.source_id === accountId) out.push({ date: s.date.slice(0, 10), cents: -Math.abs(amt), iban: normIban(s.destination_iban) });
    }
  return out;
}

export interface OwnAccount {
  id: string;
  name: string;
  iban: string | null;
  active: boolean;
  openingDate: string | null;
}

export async function ownAccounts(ctx: AppContext): Promise<OwnAccount[]> {
  return (await ctx.ff.listAccounts('asset')).map((a) => ({
    id: a.id,
    name: a.attributes.name,
    iban: normIban(a.attributes.iban),
    active: a.attributes.active !== false,
    openingDate: a.attributes.opening_balance_date ? a.attributes.opening_balance_date.slice(0, 10) : null,
  }));
}

/** Own account for a statement: same IBAN, or the account number inside the IBAN (ABN AMRO TAB: 9 digits). */
function matchAccount(s: BankStatement, own: OwnAccount[]): OwnAccount | null {
  if (s.iban) return own.find((a) => a.iban === s.iban) ?? null;
  if (s.rekeningnummer) {
    const nr = s.rekeningnummer.replace(/\D/g, '');
    if (nr.length >= 7) return own.find((a) => a.iban?.endsWith(nr.padStart(10, '0'))) ?? own.find((a) => a.name.replace(/\D/g, '').includes(nr)) ?? null;
  }
  return null;
}

const range = (txs: BankTx[]) => {
  const ds = txs.map((t) => t.date).sort();
  return { from: ds[0] ?? null, to: ds[ds.length - 1] ?? null };
};

export interface PreviewAccount {
  key: number;
  iban: string | null;
  rekeningnummer: string | null;
  accountId: string | null;
  accountName: string | null;
  from: string | null;
  to: string | null;
  count: number;
  /** Dates of the transactions that are not in the ledger yet (the client counts them from "vanaf"). */
  newDates: string[];
  opening: { date: string; cents: number } | null;
  closing: { date: string; cents: number } | null;
  /** Parts of the file's period that the ledger does not cover yet. */
  gaps: Range[];
}

export async function previewImport(ctx: AppContext, filename: string, body: Buffer) {
  sweep();
  let parsed;
  try {
    parsed = parseBankFile(filename, body);
  } catch (err) {
    throw new ImportError(400, (err as Error).message);
  }
  if (!parsed.statements.length) throw new ImportError(400, 'Geen transacties gevonden in het bestand.');
  const own = await ownAccounts(ctx);
  const accounts: PreviewAccount[] = [];
  for (const [key, s] of parsed.statements.entries()) {
    const acc = matchAccount(s, own);
    const { from, to } = range(s.txs);
    let newDates = s.txs.map((t) => t.date);
    let gapList: Range[] = from && to ? [{ from, to }] : [];
    if (acc && from && to) {
      const isNew = markNew(s.txs, await existingOf(ctx, acc.id, from, to));
      newDates = s.txs.filter((_, i) => isNew[i]).map((t) => t.date);
      gapList = gaps(await coverageOf(ctx, acc.id), from, to);
    }
    accounts.push({ key, iban: s.iban, rekeningnummer: s.rekeningnummer, accountId: acc?.id ?? null, accountName: acc?.name ?? null, from, to, count: s.txs.length, newDates: newDates.sort(), opening: s.opening, closing: s.closing, gaps: gapList });
  }
  const id = randomUUID();
  pending.set(id, { id, filename, format: parsed.format, statements: parsed.statements, warnings: parsed.warnings, created: Date.now() });
  return { id, filename, format: FORMAT_LABEL[parsed.format], warnings: parsed.warnings, accounts, ownAccounts: own.map((a) => ({ id: a.id, name: a.name, iban: a.iban })) };
}

export interface CommitChoice {
  key: number;
  /** Own account id, 'nieuw' to create one, or null to skip this account. */
  accountId: string | 'nieuw' | null;
  name?: string | null;
}

export interface CommitResult {
  key: number;
  accountId: string | null;
  accountName: string | null;
  added: number;
  skippedExisting: number;
  skippedBefore: number;
  created: boolean;
  /** Opening balance moved back: [old date, new date], with the old and new amount (cents). */
  opening: { from: string | null; to: string; oldCents: number; newCents: number } | null;
  /** The bank's own balance at the start disagrees with what the app computes (missing transactions?). */
  balanceWarning: string | null;
  failed: number;
}

const euro = (c: number) => `€ ${(c / 100).toLocaleString('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const amount = (c: number) => (Math.abs(c) / 100).toFixed(2);
export const signed = (c: number) => `${c < 0 ? '-' : ''}${amount(c)}`;

export interface OwnAccountRef {
  id: string;
  name: string;
  iban: string | null;
}

/**
 * Adds the new transactions among `txs` (sorted, already limited to the period) to an own account:
 * skips what Firefly already has, makes transfers to other own accounts, moves the opening balance back
 * when transactions land before it (today's balance stays), and records the covered period.
 * Shared by the bank file upload and by fetching the history right after linking a bank.
 */
export async function addToAccount(
  ctx: AppContext,
  acc: OwnAccountRef,
  txs: BankTx[],
  o: { own: OwnAccountRef[]; note: string; vanaf: string; bankOpening: number | null; created: boolean; coverage: { from: string; to: string; source: string } | null },
): Promise<Pick<CommitResult, 'added' | 'skippedExisting' | 'failed' | 'opening' | 'balanceWarning'>> {
  const res: Pick<CommitResult, 'added' | 'skippedExisting' | 'failed' | 'opening' | 'balanceWarning'> = { added: 0, skippedExisting: 0, failed: 0, opening: null, balanceWarning: null };
  if (!txs.length) return res;
  const isNew = o.created ? txs.map(() => true) : markNew(txs, await existingOf(ctx, acc.id, txs[0]!.date, txs[txs.length - 1]!.date));
  const ownByIban = new Map(o.own.filter((a) => a.iban && a.id !== acc.id).map((a) => [a.iban!, a]));
  const added: BankTx[] = [];
  for (const [i, t] of txs.entries()) {
    if (!isNew[i]) {
      res.skippedExisting++;
      continue;
    }
    const other = t.counterpartyIban ? ownByIban.get(t.counterpartyIban) : undefined;
    const cp = t.counterparty || t.description.slice(0, 60) || '(onbekend)';
    const split: Record<string, unknown> = {
      type: other ? 'transfer' : t.cents < 0 ? 'withdrawal' : 'deposit',
      date: t.date,
      amount: amount(t.cents),
      description: t.description.slice(0, 1000),
      notes: o.note,
      ...(t.cents < 0
        ? { source_id: acc.id, ...(other ? { destination_id: other.id } : { destination_name: cp, destination_iban: t.counterpartyIban ?? undefined }) }
        : { destination_id: acc.id, ...(other ? { source_id: other.id } : { source_name: cp, source_iban: t.counterpartyIban ?? undefined }) }),
    };
    try {
      await ctx.ff.createTransaction(split);
      added.push(t);
      res.added++;
    } catch {
      res.failed++;
    }
  }
  // Keep today's balance: transactions before the old opening date move the opening balance back.
  if (!o.created && added.length) {
    const a = await ctx.ff.getAccount(acc.id);
    const oldDate = a.attributes.opening_balance_date ? a.attributes.opening_balance_date.slice(0, 10) : null;
    const oldCents = a.attributes.opening_balance ? toCents(a.attributes.opening_balance) : 0;
    const before = added.filter((t) => oldDate === null || t.date <= oldDate);
    if (before.length) {
      const newCents = oldCents - before.reduce((x, t) => x + t.cents, 0);
      const newDate = addDays(o.vanaf, -1);
      await ctx.ff.updateAccount(acc.id, { opening_balance: signed(newCents), opening_balance_date: newDate });
      res.opening = { from: oldDate, to: newDate, oldCents, newCents };
      if (o.bankOpening !== null && Math.abs(o.bankOpening - newCents) > 1) {
        res.balanceWarning = `Volgens de bank was het saldo op ${newDate.split('-').reverse().join('-')} ${euro(o.bankOpening)}, de app komt op ${euro(newCents)} (verschil ${euro(newCents - o.bankOpening)}). Ontbreken er transacties tussen het bestand en de bankkoppeling?`;
      }
    }
  }
  if (o.coverage) await addCoverage(ctx, acc.id, o.coverage.from, o.coverage.to, o.coverage.source, res.added);
  return res;
}

export async function commitImport(ctx: AppContext, id: string, vanaf: string, choices: CommitChoice[]): Promise<{ results: CommitResult[]; message: string }> {
  sweep();
  const p = pending.get(id);
  if (!p) throw new ImportError(404, 'Deze upload is verlopen (na een uur). Upload het bestand opnieuw.');
  const today = new Date().toISOString().slice(0, 10);
  let own = await ownAccounts(ctx);
  const results: CommitResult[] = [];
  for (const c of choices) {
    const s = p.statements[c.key];
    if (!s || c.accountId === null) continue;
    const txs = s.txs.filter((t) => t.date >= vanaf && t.date <= today).sort((a, b) => a.date.localeCompare(b.date));
    const res: CommitResult = { key: c.key, accountId: null, accountName: null, added: 0, skippedExisting: 0, skippedBefore: s.txs.length - txs.length, created: false, opening: null, balanceWarning: null, failed: 0 };
    results.push(res);
    if (!txs.length) continue;

    // Balance at the start of "vanaf" according to the bank, when the file tells.
    const bankOpening = s.opening && s.opening.date <= txs[0]!.date ? s.opening.cents + s.txs.filter((t) => t.date < vanaf && t.date >= s.opening!.date).reduce((a, t) => a + t.cents, 0) : null;

    let acc: OwnAccount;
    if (c.accountId === 'nieuw') {
      const name = (c.name ?? '').trim() || (s.iban ? `Rekening ${s.iban}` : `Rekening ${s.rekeningnummer ?? ''}`.trim());
      const opening = bankOpening ?? 0;
      const created = await ctx.ff.createAccount({ name, type: 'asset', account_role: 'defaultAsset', iban: s.iban ?? undefined, account_number: s.iban ? undefined : (s.rekeningnummer ?? undefined), opening_balance: signed(opening), opening_balance_date: addDays(vanaf, -1), currency_code: 'EUR' });
      acc = { id: created.id, name, iban: s.iban, active: true, openingDate: addDays(vanaf, -1) };
      own = [...own, acc];
      res.created = true;
      if (bankOpening === null) res.balanceWarning = 'Het bestand noemt geen saldo; het beginsaldo staat op € 0,00. Stel het in bij Rekeningen → Beginsaldo.';
    } else {
      const found = own.find((a) => a.id === c.accountId);
      if (!found) throw new ImportError(400, `Onbekende rekening ${c.accountId}.`);
      acc = found;
    }
    res.accountId = acc.id;
    res.accountName = acc.name;
    // Covered: from "vanaf" (when the file starts there, or within a month: a quiet account has no booking for weeks) to the end of the file.
    const fileStart = s.opening?.date ?? range(s.txs).from!;
    const from = fileStart <= vanaf || days(vanaf, txs[0]!.date) <= 31 ? vanaf : txs[0]!.date;
    const last = txs[txs.length - 1]!.date;
    const r = await addToAccount(ctx, acc, txs, {
      own,
      note: `Geïmporteerd uit ${p.filename}`,
      vanaf,
      bankOpening,
      created: res.created,
      coverage: { from, to: s.closing && s.closing.date > last ? s.closing.date : last, source: `${p.filename} (${p.format})` },
    });
    Object.assign(res, r, res.balanceWarning && !r.balanceWarning ? { balanceWarning: res.balanceWarning } : {});
  }
  pending.delete(id);
  const total = results.reduce((a, r) => a + r.added, 0);
  const skipped = results.reduce((a, r) => a + r.skippedExisting, 0);
  return { results, message: `${total} nieuwe transactie(s) toegevoegd, ${skipped} stonden er al.` };
}

/** For tests. */
export function _pendingCount() {
  return pending.size;
}
