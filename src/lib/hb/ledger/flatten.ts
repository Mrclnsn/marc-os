import type { FfSplit, FfTransactionGroup } from '../firefly/types';
import { toCents } from '../money';
import { counterparty } from '../review/hints';

/** One split as the app shows it. Amount is signed from Marc's point of view: money out is negative. */
export interface FlatTx {
  groupId: number;
  journalId: number;
  date: string; // YYYY-MM-DD
  type: string;
  description: string;
  /** Own account (asset/liability side). For transfers: the source. */
  account: string | null;
  accountId: string | null;
  /** For transfers: the destination own account. */
  toAccount: string | null;
  toAccountId: string | null;
  counterparty: string | null;
  counterpartyIban: string | null;
  cents: number;
  category: string | null;
  budget: string | null;
  tags: string[];
  notes: string | null;
}

export function flattenSplit(groupId: number, s: FfSplit): FlatTx {
  const amount = toCents(s.amount);
  // Opening balance and reconciliation: the own account is the side that is not Firefly's
  // bookkeeping account; money into the own account is positive.
  if (s.type === 'opening balance' || s.type === 'reconciliation') {
    const ownIsDest = !isBookkeepingAccount(s.destination_type);
    return {
      groupId,
      journalId: Number(s.transaction_journal_id),
      date: s.date.slice(0, 10),
      type: s.type,
      description: s.description,
      account: ownIsDest ? s.destination_name : s.source_name,
      accountId: ownIsDest ? s.destination_id : s.source_id,
      toAccount: null,
      toAccountId: null,
      counterparty: s.type === 'opening balance' ? 'Beginsaldo' : 'Correctie',
      counterpartyIban: null,
      cents: ownIsDest ? Math.abs(amount) : -Math.abs(amount),
      category: s.category_name || null,
      budget: s.budget_name || null,
      tags: s.tags ?? [],
      notes: s.notes || null,
    };
  }
  const isDeposit = s.type === 'deposit';
  const isTransfer = s.type === 'transfer';
  return {
    groupId,
    journalId: Number(s.transaction_journal_id),
    date: s.date.slice(0, 10),
    type: s.type,
    description: s.description,
    account: isDeposit ? s.destination_name : s.source_name,
    accountId: isDeposit ? s.destination_id : s.source_id,
    toAccount: isTransfer ? s.destination_name : null,
    toAccountId: isTransfer ? s.destination_id : null,
    counterparty: counterparty(s),
    counterpartyIban: (isDeposit ? s.source_iban : s.destination_iban) || null,
    // Transfers between own accounts: absolute amount; the UI shows them neutral.
    cents: s.type === 'withdrawal' ? -Math.abs(amount) : isDeposit || isTransfer ? Math.abs(amount) : amount,
    category: s.category_name || null,
    budget: s.budget_name || null,
    tags: s.tags ?? [],
    notes: s.notes || null,
  };
}

export function flatten(groups: { id: string; attributes: FfTransactionGroup }[]): FlatTx[] {
  const out: FlatTx[] = [];
  for (const g of groups) for (const s of g.attributes.transactions) out.push(flattenSplit(Number(g.id), s));
  return out.sort((a, b) => b.date.localeCompare(a.date) || b.journalId - a.journalId);
}

/** Firefly's own counter accounts for opening balances and reconciliations. */
function isBookkeepingAccount(type: string | null): boolean {
  return /initial|reconciliation/i.test(type ?? '');
}
