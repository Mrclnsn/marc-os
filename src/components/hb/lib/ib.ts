/** Human names for the IB tags (the tag code stays in Firefly and in tooltips). */
export const IB_LABEL: Record<string, string> = {
  'ib-gift': 'Gift',
  'ib-zorgkosten': 'Zorgkosten',
  'ib-hypotheekrente': 'Hypotheekrente',
  'ib-lijfrente': 'Lijfrente',
  'ib-alimentatie': 'Alimentatie',
  'ib-box3-rente': 'Spaarrente',
  'ib-dividend': 'Dividend',
  'ib-dividendbelasting': 'Dividendbelasting',
  'ib-loon': 'Salaris',
};

export const ibLabel = (tag: string | null | undefined): string => (tag ? (IB_LABEL[tag] ?? tag) : '');

/** Deductions lower the tax; the other tags are income or a check. */
export const IB_AFTREK = new Set(['ib-gift', 'ib-zorgkosten', 'ib-hypotheekrente', 'ib-lijfrente', 'ib-alimentatie']);

/** One sentence for the review queue: what the tag means for the return. */
export function ibMeaning(tag: string | null | undefined): string {
  switch (tag) {
    case 'ib-loon':
      return 'Netto salaris: telt niet zelf mee, maar helpt de werkgevers te vinden voor de jaaropgaven.';
    case 'ib-box3-rente':
      return 'Ontvangen spaarrente: informatie voor box 3.';
    case 'ib-dividend':
    case 'ib-dividendbelasting':
      return 'Dividend of ingehouden dividendbelasting: voor box 3 en de voorheffing.';
    case 'ib-hypotheekrente':
      return 'Mogelijke aftrekpost: hypotheekrente van de eigen woning (de rente op de jaaropgave gaat voor).';
    case undefined:
    case null:
    case '':
      return 'Mogelijke post voor de aangifte.';
    default:
      return `Mogelijke aftrekpost: ${ibLabel(tag).toLowerCase()}.`;
  }
}
