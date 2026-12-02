import type { FlatTx } from '../ledger/flatten';
import { ibanKey, nameKey } from './keys';

export interface HistoryHit {
  category: string;
  /** How often this counterparty got this category, out of `total` categorised bookings. */
  count: number;
  total: number;
  /** Other categories it got, for the explanation. */
  others: { category: string; count: number }[];
  via: 'iban' | 'naam';
}

type Counts = Map<string, number>;

/** Index of earlier categorised bookings per counterparty (by IBAN and by normalised name). */
export class HistoryIndex {
  private byIban = new Map<string, Counts>();
  private byName = new Map<string, Counts>();

  constructor(txs: FlatTx[], exclude?: number) {
    for (const t of txs) {
      if (!t.category || t.journalId === exclude) continue;
      if (t.type !== 'withdrawal' && t.type !== 'deposit') continue;
      const ik = ibanKey(t.counterpartyIban);
      const nk = nameKey(t.counterparty);
      if (ik) add(this.byIban, ik, t.category);
      if (nk) add(this.byName, nk, t.category);
    }
  }

  lookup(t: Pick<FlatTx, 'counterparty' | 'counterpartyIban'>): HistoryHit | null {
    const ik = ibanKey(t.counterpartyIban);
    const nk = nameKey(t.counterparty);
    // The name wins: payment providers (Tikkie, Mollie, Adyen…) share one IBAN for many shops.
    // The IBAN alone only counts when its bookings mostly agree (at least two thirds).
    const byIban = ik ? this.byIban.get(ik) : undefined;
    const byName = nk ? this.byName.get(nk) : undefined;
    const ibanAgrees = byIban !== undefined && Math.max(...byIban.values()) * 3 >= sumOf(byIban) * 2;
    const pick = byName ?? (ibanAgrees ? byIban : undefined);
    if (!pick) return null;
    const sorted = [...pick.entries()].sort((a, b) => b[1] - a[1]);
    const [category, count] = sorted[0]!;
    return {
      category,
      count,
      total: sumOf(pick),
      others: sorted.slice(1).map(([c, n]) => ({ category: c, count: n })),
      via: pick === byName ? 'naam' : 'iban',
    };
  }
}

function add(m: Map<string, Counts>, key: string, cat: string) {
  const c = m.get(key) ?? new Map<string, number>();
  c.set(cat, (c.get(cat) ?? 0) + 1);
  m.set(key, c);
}
const sumOf = (c: Counts) => [...c.values()].reduce((a, b) => a + b, 0);
