import type { AppContext } from '../context';
import { getSetting, setSetting } from '../db/index';
import { addDays } from '../import/coverage';
import type { BankTx } from '../import/parse';
import { addToAccount, ownAccounts, signed } from '../import/service';
import type { EbTransaction, EnableBanking } from './enablebanking';
import { requestImport } from './ops';
import type { LinkedAccount } from './service';

/**
 * Right after linking a bank: fetch the transactions from the chosen date ("vanaf") straight from
 * Enable Banking and add the new ones, so nobody has to download files. The daily import (Data
 * Importer, last 30 days, external ids) keeps doing the rest; to never overlap with it, this step
 * stops 31 days before today. For an account the app just made, the opening balance follows from the
 * bank's current balance minus everything since "vanaf".
 * Runs after the redirect back to the app; the status is kept per link (setting eb_backfill:<file>).
 */

export interface BackfillStatus {
  status: 'bezig' | 'klaar' | 'fout';
  bank: string;
  vanaf: string | null;
  at: string;
  accounts: { name: string; added: number; skipped: number; created: boolean; warning: string | null }[];
  message: string | null;
}

const KEY = 'eb_backfill:';
const running = new Map<string, Promise<void>>();

export async function backfillStatus(ctx: AppContext, file: string): Promise<BackfillStatus | null> {
  const raw = await getSetting(ctx.db, KEY + file);
  return raw ? (JSON.parse(raw) as BackfillStatus) : null;
}

/** For tests: wait for a running backfill. */
export const backfillDone = (file: string) => running.get(file) ?? Promise.resolve();

export function ebToTx(t: EbTransaction): BankTx | null {
  if (t.status && t.status !== 'BOOK') return null;
  const date = (t.booking_date ?? t.value_date ?? t.transaction_date ?? '').slice(0, 10);
  const value = Math.round(Number(t.transaction_amount?.amount) * 100);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(value)) return null;
  const out = t.credit_debit_indicator === 'DBIT';
  const party = out ? t.creditor : t.debtor;
  const acct = out ? t.creditor_account : t.debtor_account;
  const desc = (t.remittance_information ?? []).join(' ').replace(/\s+/g, ' ').trim();
  const name = party?.name?.trim() || null;
  return {
    date,
    cents: out ? -Math.abs(value) : Math.abs(value),
    counterparty: name,
    counterpartyIban: acct?.iban ? acct.iban.replace(/\s+/g, '').toUpperCase() : null,
    description: desc || name || '(geen omschrijving)',
    balanceAfter: null,
  };
}

async function balanceOf(eb: EnableBanking, uid: string): Promise<number | null> {
  try {
    const r = await eb.accountBalances(uid);
    const list = r.balances ?? [];
    for (const type of ['ITBD', 'CLBD', 'XPCD', 'ITAV', 'CLAV', 'OPBD']) {
      const b = list.find((x) => x.balance_type === type);
      if (b) return Math.round(Number(b.balance_amount.amount) * 100);
    }
    return list[0] ? Math.round(Number(list[0].balance_amount.amount) * 100) : null;
  } catch {
    return null;
  }
}

/**
 * First day fetched at a link: "vanaf", or 30 days ago without it. The daily import then starts at
 * the same day (see importDays), so the opening balance on the day before never overlaps with it.
 */
export function linkFrom(vanaf: string | null, today: string): string {
  return vanaf ?? addDays(today, -30);
}

export async function startBackfill(ctx: AppContext, eb: EnableBanking, p: { file: string; bank: string; vanaf: string | null; linked: LinkedAccount[] }): Promise<void> {
  const status: BackfillStatus = { status: 'bezig', bank: p.bank, vanaf: p.vanaf, at: ctx.now().toISOString(), accounts: [], message: null };
  const save = async () => await setSetting(ctx.db, KEY + p.file, JSON.stringify(status));
  await save();
  const job = (async () => {
    const today = ctx.now().toISOString().slice(0, 10);
    const until = addDays(today, -31);
    const own = (await ownAccounts(ctx)).map((a) => ({ id: a.id, name: a.name, iban: a.iban }));
    for (const l of p.linked) {
      if (!p.vanaf && !l.created) continue;
      const from = linkFrom(p.vanaf, today);
      const row = { name: l.name, added: 0, skipped: 0, created: l.created, warning: null as string | null };
      status.accounts.push(row);
      try {
        const txs = (await eb.accountTransactions(l.uid, from))
          .map(ebToTx)
          .filter((t): t is BankTx => t !== null && t.date >= from && t.date <= today)
          .sort((a, b) => a.date.localeCompare(b.date));
        const balance = await balanceOf(eb, l.uid);
        // Balance at the end of the day before "vanaf", according to the bank.
        const bankOpening = balance === null ? null : balance - txs.reduce((a, t) => a + t.cents, 0);
        if (l.created) {
          if (bankOpening === null) row.warning = 'De bank gaf geen saldo; zet het beginsaldo bij Rekeningen.';
          else await ctx.ff.updateAccount(l.accountId, { opening_balance: signed(bankOpening), opening_balance_date: addDays(from, -1) });
        }
        const part = p.vanaf ? txs.filter((t) => t.date <= until) : [];
        if (part.length) {
          const r = await addToAccount(ctx, { id: String(l.accountId), name: l.name, iban: l.iban }, part, {
            own,
            note: `Opgehaald bij het koppelen van ${p.bank}`,
            vanaf: p.vanaf!,
            bankOpening: l.created ? null : bankOpening,
            created: l.created,
            coverage: { from: p.vanaf!, to: until, source: `koppeling ${p.bank}` },
          });
          row.added = r.added;
          row.skipped = r.skippedExisting;
          row.warning ??= r.balanceWarning;
        }
        if (p.vanaf && txs.length && txs[0]!.date > addDays(p.vanaf, 31)) {
          row.warning ??= `De bank gaf transacties vanaf ${txs[0]!.date.split('-').reverse().join('-')}; eerder kan deze bank niet (of er was niets). Upload een bankbestand voor de periode daarvoor.`;
        }
      } catch (err) {
        row.warning = `Ophalen mislukt: ${(err as Error).message}`.slice(0, 300);
      }
      await save();
    }
    status.status = status.accounts.some((a) => a.warning?.startsWith('Ophalen mislukt')) ? 'fout' : 'klaar';
    const added = status.accounts.reduce((a, x) => a + x.added, 0);
    status.message = p.vanaf ? `${added} oudere transactie(s) ingeladen; de recente dagen (vanaf ${p.vanaf.split('-').reverse().join('-')}, hooguit 30 terug) komen met de import.` : 'Rekeningen aangemaakt; de import haalt de laatste 30 dagen op.';
    await save();
    // The daily import picks up the last 30 days right away.
    requestImport(ctx);
  })().catch(async (err) => {
    status.status = 'fout';
    status.message = String((err as Error).message ?? err).slice(0, 300);
    await save();
  });
  running.set(p.file, job);
}
