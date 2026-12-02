import type { IbTag } from '../constants';
import type { FfSplit } from '../firefly/types';

/**
 * Heuristics that flag a transaction as a possible tax (IB) item. They only put
 * the transaction in the review queue with a suggested tag; Marc decides.
 * Dutch compounds ("Tandartspraktijk") are why the care patterns have no word boundaries.
 * Patterns are deliberately broad: a false positive costs one click, a miss costs a deduction.
 */
const HINTS: { tag: IbTag; types: string[]; pattern: RegExp; unless?: RegExp }[] = [
  {
    tag: 'ib-gift',
    types: ['withdrawal'],
    pattern:
      /\b(anbi|gift|donatie|collecte|kerk|parochie|moskee|kwf|unicef|rode\s?kruis|artsen zonder grenzen|greenpeace|natuurmonumenten|wnf|wereld natuur fonds|amnesty|leger des heils|kika|hartstichting|alzheimer|longfonds|dierenbescherming|giro\s?555|oxfam|novib|cordaid|war\s?child|plan international|staatsloterij goede doelen)\b/i,
    // A gift card or voucher is a purchase, not a gift (Marc, 21-10).
    unless: /(gift\s?cards?|gift\s?box|gift\s?shop|cadeau\s?(kaart|bon|card)|waardebon|vvv|bol\.com|amazon)/i,
  },
  {
    tag: 'ib-zorgkosten',
    types: ['withdrawal'],
    pattern:
      /(apotheek|tandarts|mondzorg|orthodont|fysio|ziekenhuis|kliniek|huisarts|hoortoestel|audicien|podotherap|dermatolo|psycholo|diëtist|dietist)/i,
  },
  { tag: 'ib-hypotheekrente', types: ['withdrawal'], pattern: /\bhypothe\w*/i },
  { tag: 'ib-lijfrente', types: ['withdrawal', 'transfer'], pattern: /\b(lijfrente|banksparen|bancaire lijfrente)\b/i },
  { tag: 'ib-alimentatie', types: ['withdrawal'], pattern: /\b(partner)?alimentatie\b/i },
  // Dutch dividend tax withheld (a credit against income tax). Foreign withholding tax is not dividendbelasting.
  { tag: 'ib-dividendbelasting', types: ['withdrawal', 'deposit'], pattern: /\bdividendbelasting\b/i },
  { tag: 'ib-dividend', types: ['deposit'], pattern: /\b(dividend|dividenduitkering)\b/i },
  { tag: 'ib-loon', types: ['deposit'], pattern: /\b(salaris|salary|loon|nettoloon|loonbetaling|vakantiegeld|vakantietoeslag|eindejaarsuitkering|13e maand)\b/i },
  { tag: 'ib-box3-rente', types: ['deposit'], pattern: /\b(rente|interest|creditrente)\b/i },
];

export function ibHint(split: Pick<FfSplit, 'type' | 'description' | 'source_name' | 'destination_name' | 'notes'>): IbTag | null {
  const text = [split.description, split.source_name, split.destination_name, split.notes].filter(Boolean).join(' ');
  for (const h of HINTS) {
    if (h.types.includes(split.type) && h.pattern.test(text) && !h.unless?.test(text)) return h.tag;
  }
  return null;
}

/** The counterparty of a split: who the money went to or came from. */
export function counterparty(split: Pick<FfSplit, 'type' | 'source_name' | 'destination_name'>): string | null {
  if (split.type === 'withdrawal') return split.destination_name;
  if (split.type === 'deposit') return split.source_name;
  return split.destination_name;
}
