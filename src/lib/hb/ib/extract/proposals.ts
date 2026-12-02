import type { AppContext } from '../../context';
import { listDocuments } from '../documents';
import type { Found } from './parse';
import type { Recognized, ZorgRegel } from './recognize';
import { extractsForYear, type ExtractStatus } from './store';

/** What the uploaded documents of a year say, per part of the return (input for Voorinvullen). */
export interface DocProposals {
  bank: { documentId: number; sender: string; filename: string; iban: string | null; saldoBegin: Found | null; saldoEind: Found | null; rente: Found | null }[];
  loon: { documentId: number; sender: string; filename: string; werkgever: string | null; loon: Found | null; loonheffing: Found | null }[];
  belegging: { documentId: number; sender: string; filename: string; waardeBegin: Found | null; waardeEind: Found | null; dividend: Found | null; dividendbelasting: Found | null; bronbelasting: Found | null }[];
  zorg: { documentId: number; sender: string; filename: string; verzekeraar: string | null; kolommen: boolean; regels: ZorgRegel[] }[];
  via: { documentId: number; filename: string; posten: Extract<Recognized, { type: 'via' }>['posten'] }[];
  /** Invoices uploaded for one bank payment (slot zorgfactuur:<item key>). */
  facturen: { documentId: number; filename: string; itemKey: string; totaal: Found | null }[];
  /** Documents the app could not read (scan, photo, error), or read without recognizing anything. */
  unread: { documentId: number; filename: string; sender: string; status: ExtractStatus | 'niet-gelezen'; error: string | null; warnings: string[] }[];
}

export async function docProposals(ctx: AppContext, year: number): Promise<DocProposals> {
  const ex = await extractsForYear(ctx, year);
  const out: DocProposals = { bank: [], loon: [], belegging: [], zorg: [], via: [], facturen: [], unread: [] };
  for (const d of await listDocuments(ctx, year)) {
    const e = ex.get(d.id);
    const base = { documentId: d.id, sender: d.sender, filename: d.filename };
    if (d.slot?.startsWith('zorgfactuur:')) {
      const r = e?.result?.recognized;
      out.facturen.push({ documentId: d.id, filename: d.filename, itemKey: d.slot.slice('zorgfactuur:'.length), totaal: r?.type === 'factuur' ? r.totaal : null });
      continue;
    }
    if (!e || e.status !== 'ok' || !e.result) {
      if (['bank', 'loon', 'belegging', 'zorg', 'belastingdienst'].includes(d.kind)) {
        out.unread.push({ ...base, status: e?.status ?? 'niet-gelezen', error: e?.error ?? null, warnings: [] });
      }
      continue;
    }
    const r = e.result.recognized;
    if (e.result.warnings.length) out.unread.push({ ...base, status: 'ok', error: null, warnings: e.result.warnings });
    if (r.type === 'bank') for (const a of r.accounts) out.bank.push({ ...base, ...a });
    else if (r.type === 'loon') out.loon.push({ ...base, werkgever: r.werkgever, loon: r.loon, loonheffing: r.loonheffing });
    else if (r.type === 'belegging') out.belegging.push({ ...base, waardeBegin: r.waardeBegin, waardeEind: r.waardeEind, dividend: r.dividend, dividendbelasting: r.dividendbelasting, bronbelasting: r.bronbelasting });
    else if (r.type === 'zorg') out.zorg.push({ ...base, verzekeraar: r.verzekeraar, kolommen: r.kolommen, regels: r.regels });
    else if (r.type === 'via') out.via.push({ documentId: d.id, filename: d.filename, posten: r.posten });
  }
  return out;
}
