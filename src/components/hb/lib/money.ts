/**
 * Euro formatting and parsing for Dutch input.
 * The backend works in euros (input) and cents (report lines); the screen shows "€ 1.234,56".
 */

const fmt2 = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' });
const fmt0 = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR', minimumFractionDigits: 0, maximumFractionDigits: 0 });

/**
 * "Bedragen verbergen" (the eye in the menu): every formatted amount becomes "€ •••••", so the
 * screen can be shown to someone without giving away balances. Input fields are blurred by CSS
 * (html.amounts-hidden) and show their value only while focused. Set by lib/privacy.ts.
 */
let amountsHidden = false;
export const MASK = '€ •••••';
export function setAmountsHidden(v: boolean): void {
  amountsHidden = v;
}
export function areAmountsHidden(): boolean {
  return amountsHidden;
}

/** "€ 1.234" for whole euros, "€ 1.234,56" when there are cents. `|| 0` avoids "€ -0". */
export function formatEuro(euros: number, opts: { cents?: boolean } = {}): string {
  if (amountsHidden) return MASK;
  const v = euros || 0;
  const withCents = opts.cents ?? !Number.isInteger(Math.round(v * 100) / 100);
  return (withCents ? fmt2 : fmt0).format(v).replace(/ /g, ' ');
}

export function formatCents(cents: number): string {
  return formatEuro(cents / 100, { cents: true });
}

/** Signed difference, e.g. "+ € 62" or "− € 6". */
export function formatDiff(euros: number): string {
  if (amountsHidden) return MASK;
  if (Math.abs(euros) < 0.005) return '—';
  return `${euros > 0 ? '+' : '−'} ${formatEuro(Math.abs(euros))}`;
}

/** For an input field: "62400" → "62.400", "12,5" → "12,50". Empty for null. */
export function euroInputText(euros: number | null | undefined): string {
  if (euros === null || euros === undefined) return '';
  return (euros < 0 ? '-' : '') + formatEuro(Math.abs(euros)).replace(/^€\s?/, '');
}

/**
 * Parses what someone types: "€ 62.400", "62400", "62.400,50", "1234.5", "-8.372".
 * Returns null for an empty field and undefined when it is not an amount.
 * A dot followed by exactly three digits counts as a thousands separator ("62.400" = 62400).
 */
export function parseEuro(text: string): number | null | undefined {
  let s = text.replace(/[€\s ]/g, '').replace(/^\+/, '');
  if (s === '') return null;
  let neg = false;
  if (/^[-−]/.test(s)) {
    neg = true;
    s = s.slice(1);
  }
  if (s.includes(',')) {
    // Dutch: dots are thousands, comma is decimal.
    if (!/^\d{1,3}(\.\d{3})*(,\d{0,2})?$/.test(s) && !/^\d+(,\d{0,2})?$/.test(s)) return undefined;
    s = s.replace(/\./g, '').replace(',', '.');
  } else if (/^\d{1,3}(\.\d{3})+$/.test(s)) {
    s = s.replace(/\./g, '');
  } else if (!/^\d+(\.\d{1,2})?$/.test(s)) {
    return undefined;
  }
  const n = Number(s);
  if (!Number.isFinite(n)) return undefined;
  return neg ? -n : n;
}

/** "− € 42,18", "+ € 5.500,00"; transfers between own accounts without sign. */
export function formatSigned(cents: number, type?: string): string {
  const abs = formatCents(Math.abs(cents));
  if (type === 'transfer' || cents === 0 || amountsHidden) return abs;
  return `${cents < 0 ? '−' : '+'} ${abs}`;
}
