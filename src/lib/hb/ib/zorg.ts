import { nameKey } from '../suggest/keys';
import type { TaggedItem } from './collect';
import type { DocProposals } from './extract/proposals';
import { isInsurer, type ZorgRegel } from './extract/recognize';

/**
 * Zorgkosten without double counting (Marc, 21-10):
 * 1. The declaratieoverzicht of the insurer leads for everything that was claimed: per line only the
 *    part that is not reimbursed and is not eigen risico or eigen bijdrage counts.
 * 2. Payments to the insurer (premium, eigen risico) never count.
 * 3. A bank payment to a care provider that matches a declaratie line (amount, date) is covered by
 *    that line and does not count itself.
 * 4. Any other bank payment counts only with an invoice (uploaded for that payment), or when Marc
 *    explicitly marks it as counting (e.g. reiskosten with a calculation).
 */

export type ZorgBankStatus = 'verzekeraar' | 'declaratie' | 'factuur' | 'factuur-nodig';

export interface ZorgBank {
  status: ZorgBankStatus;
  /** Key of the matched declaratie line (status 'declaratie'). */
  regel?: string;
  factuur?: { documentId: number; filename: string; totaalCents: number | null; klopt: boolean | null };
}

export interface ZorgDeclaratie {
  key: string;
  documentId: number;
  filename: string;
  verzekeraar: string | null;
  regel: ZorgRegel;
  /** Item key of the bank payment it covers, if any. */
  gekoppeld: string | null;
}

export interface ZorgAnalyse {
  declaraties: ZorgDeclaratie[];
  bank: Record<string, ZorgBank>;
  /** Bank payments that still need an invoice (and were not explicitly marked). */
  factuurNodig: number;
  /** Bank payments marked as counting without an invoice or declaratie. */
  zonderBewijs: number;
}

const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

function similar(a: string | null, b: string | null): boolean {
  const x = nameKey(a ?? '') ?? '';
  const y = nameKey(b ?? '') ?? '';
  if (!x || !y) return false;
  return x.includes(y) || y.includes(x) || x.split(' ').some((w) => w.length >= 4 && y.includes(w));
}

/**
 * Pure: the status of every bank payment tagged ib-zorgkosten and the declaratie lines.
 * `explicit` holds the keys Marc reviewed himself (his "telt mee" wins, except over a declaratie match).
 */
export function analyseZorg(items: TaggedItem[], docs: Pick<DocProposals, 'zorg' | 'facturen'>, itemKeyOf: (it: TaggedItem) => string, explicit: Set<string>): ZorgAnalyse {
  const declaraties: ZorgDeclaratie[] = docs.zorg.flatMap((d) =>
    d.regels.map((regel, i) => ({ key: `d${d.documentId}.${i}`, documentId: d.documentId, filename: d.filename, verzekeraar: d.verzekeraar, regel, gekoppeld: null as string | null })),
  );
  const bank: Record<string, ZorgBank> = {};
  let factuurNodig = 0;
  let zonderBewijs = 0;
  const payments = items.filter((it) => it.source !== 'declaratie' && it.cents > 0).sort((a, b) => a.date.localeCompare(b.date));
  for (const it of payments) {
    const key = itemKeyOf(it);
    if (isInsurer(it.counterparty) || isInsurer(it.description)) {
      bank[key] = { status: 'verzekeraar' };
      continue;
    }
    // Same amount as claimed (or as left to pay), paid from a month before to eight months after the treatment.
    const cands = declaraties.filter(
      (d) =>
        !d.gekoppeld &&
        [d.regel.gedeclareerd, d.regel.nietVergoed, d.regel.vergoed].some((c) => c !== null && Math.abs(c - it.cents) <= 1) &&
        (!d.regel.datum || (days(d.regel.datum, it.date) >= -31 && days(d.regel.datum, it.date) <= 240)),
    );
    cands.sort((a, b) => Number(similar(b.regel.zorgverlener, it.counterparty)) - Number(similar(a.regel.zorgverlener, it.counterparty)) || Math.abs(days(a.regel.datum ?? it.date, it.date)) - Math.abs(days(b.regel.datum ?? it.date, it.date)));
    const match = cands[0];
    if (match) {
      match.gekoppeld = key;
      bank[key] = { status: 'declaratie', regel: match.key };
      continue;
    }
    const f = docs.facturen.find((x) => x.itemKey === key);
    if (f) {
      const totaal = f.totaal?.cents ?? null;
      bank[key] = { status: 'factuur', factuur: { documentId: f.documentId, filename: f.filename, totaalCents: totaal, klopt: totaal === null ? null : Math.abs(Math.abs(totaal) - it.cents) <= 1 } };
      continue;
    }
    bank[key] = { status: 'factuur-nodig' };
    if (explicit.has(key) && it.counts !== false) zonderBewijs++;
    else if (!explicit.has(key)) factuurNodig++;
  }
  return { declaraties, bank, factuurNodig, zonderBewijs };
}

/**
 * Applies the analysis to the tagged items: payments covered by a declaratie, to the insurer, or
 * without an invoice stop counting (unless Marc said otherwise, see above), and the declaratie lines
 * with a possibly deductible part are added as items of their own (source 'declaratie').
 */
export function applyZorg(items: TaggedItem[], a: ZorgAnalyse, itemKeyOf: (it: TaggedItem) => string, explicit: Map<string, { counts: boolean; note: string | null }>): TaggedItem[] {
  for (const it of items) {
    const st = a.bank[itemKeyOf(it)];
    if (!st) continue;
    const own = explicit.get(itemKeyOf(it));
    if (st.status === 'declaratie') {
      it.counts = false;
      it.note = `Staat in het declaratieoverzicht; telt daar${own?.note ? ` — ${own.note}` : ''}`;
    } else if (!own && st.status === 'verzekeraar') {
      it.counts = false;
      it.note = 'Betaling aan de zorgverzekeraar (premie of eigen risico): niet aftrekbaar';
    } else if (!own && st.status === 'factuur-nodig') {
      it.counts = false;
      it.note = 'Factuur nodig: upload de factuur, of zet hem op "telt mee" met een toelichting';
    }
  }
  // A refund only lowers payments that count; on its own it would make the total negative.
  const anyCounting = items.some((it) => it.cents > 0 && it.counts !== false);
  for (const it of items) {
    if (it.cents >= 0 || explicit.has(itemKeyOf(it))) continue;
    if (!anyCounting) {
      it.counts = false;
      it.note = 'Terugbetaling: telt alleen mee tegen een betaling die meetelt';
    } else if (isInsurer(it.counterparty) && a.declaraties.length) {
      it.counts = false;
      it.note = 'Vergoeding van de zorgverzekeraar: staat al in het declaratieoverzicht';
    }
  }
  const extra: TaggedItem[] = a.declaraties
    .filter((d) => d.regel.voorstel > 0)
    .map((d) => {
      const own = explicit.get(d.key);
      return {
        journalId: null,
        declaratieKey: d.key,
        source: 'declaratie' as const,
        date: d.regel.datum ?? '',
        type: 'withdrawal',
        description: [d.regel.zorgverlener, d.regel.omschrijving].filter(Boolean).join(' — ') || 'Declaratie',
        counterparty: d.regel.zorgverlener,
        cents: d.regel.voorstel,
        counts: own ? own.counts : true,
        note: own?.note ?? `Niet vergoed volgens ${d.verzekeraar ?? 'het declaratieoverzicht'} (${d.filename})`,
      };
    });
  return [...items, ...extra].sort((x, y) => x.date.localeCompare(y.date));
}
