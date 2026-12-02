/**
 * Normalising counterparties so "ALBERT HEIJN 1427 ASSEN" and "Albert Heijn 2210" count as one.
 * The key is only used to look up history and stored suggestions; it never leaves the app.
 */

const LEGAL = /\b(b\.?v\.?|n\.?v\.?|v\.?o\.?f\.?|stichting|vereniging|holding)\b/g;

export function nameKey(name: string | null | undefined): string | null {
  if (!name) return null;
  let s = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '');
  s = s.replace(/\b(via|by|door)\s+(tikkie|ideal|mollie|adyen|buckaroo|stripe|paypal|klarna|ccv|sumup|zettle)\b.*/g, ' $2');
  s = s.replace(LEGAL, ' ');
  s = s.replace(/[^a-z0-9 ]+/g, ' ');
  // Drop store numbers, terminal ids and long reference numbers.
  s = s.replace(/\b\d{3,}\b/g, ' ').replace(/\b[a-z]*\d+[a-z\d]*\b/g, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  return s.length >= 2 ? s : null;
}

export function ibanKey(iban: string | null | undefined): string | null {
  if (!iban) return null;
  const s = iban.replace(/\s+/g, '').toUpperCase();
  return /^[A-Z]{2}\d{2}[A-Z0-9]{8,30}$/.test(s) ? s : null;
}

/**
 * Does the counterparty look like a private person? Those never go to the language model.
 * Signals: payment requests (Tikkie, betaalverzoek), "J. de Vries", "J de Vries", "de Vries J",
 * "Hr/Mw/Dhr/Mevr", or two/three plain words with a Dutch surname particle.
 */
const COMPANY_WORD = /\b(bank|reizigers|groep|group|zorg|mobiel|energie|verzekering\w*|online|shop|nederland|holding|services?|retail|lease|parkeren|tankstation|apotheek)\b/i;

export function looksLikePerson(name: string | null | undefined, description = ''): boolean {
  const text = `${name ?? ''} ${description}`;
  if (/\b(tikkie|betaalverzoek|payment request|wero|bunq\.me)\b/i.test(text)) return true;
  const n = (name ?? '').trim();
  if (!n) return false;
  if (/^(hr|dhr|mw|mevr|mevrouw|meneer|de heer|fam|familie)\.?\s/i.test(n)) return true;
  if (/^([A-Z]\.\s?){1,4}\s*[A-Za-z]/.test(n)) return true; // J. de Vries, J.P. Jansen
  // J de Vries, JP Jansen. Not acronym companies such as "ING Bank" or "NS Reizigers".
  if (/^[A-Z]{1,2}\s+(van|de|der|den|ten|ter|te)?\s?[A-Z][a-z]+$/.test(n) && !COMPANY_WORD.test(n)) return true;
  if (/^[A-Z][a-z]+,?\s+([A-Z]\.?\s?){1,4}$/.test(n)) return true; // Jansen J.
  if (/^(van|de|der|den|ten|ter)\s/i.test(n) && n.split(/\s+/).length <= 4 && !/\b(bv|nv|b\.v\.)\b/i.test(n)) return true;
  return false;
}

/** Masks account numbers, IBANs and long digit runs before text leaves the app. */
export function maskText(text: string | null | undefined): string {
  if (!text) return '';
  return text
    .replace(/\b[A-Z]{2}\d{2}\s?(?:[A-Z0-9]{4}\s?){2,7}[A-Z0-9]{1,4}\b/gi, '[iban]')
    .replace(/\d[\d\s.-]{5,}\d/g, '[nummer]')
    .replace(/\b[\w.+-]+@[\w-]+\.[\w.]+\b/g, '[e-mail]')
    .slice(0, 160);
}

/** Rounded amount for the language model: to € 5 below € 100, € 10 up to € 1.000, else € 100. */
export function roundAmount(euros: number): number {
  const a = Math.abs(euros);
  const step = a < 100 ? 5 : a < 1000 ? 10 : 100;
  return Math.max(step, Math.round(a / step) * step);
}
