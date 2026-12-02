import type { Cell, Line } from './text';

/** Dutch amounts and dates in document text. */

export interface Found {
  cents: number;
  page: number;
  /** The line the amount came from: shown as evidence ("p. 1: Saldo per 1 januari 2025 € 1.234,56"). */
  text: string;
}

const MONTHS: Record<string, number> = {
  januari: 1, jan: 1, februari: 2, feb: 2, maart: 3, mrt: 3, mar: 3, april: 4, apr: 4, mei: 5, juni: 6, jun: 6,
  juli: 7, jul: 7, augustus: 8, aug: 8, september: 9, sep: 9, sept: 9, oktober: 10, okt: 10, oct: 10, november: 11, nov: 11, december: 12, dec: 12,
};
const MONTH_RE = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join('|');

// 1.234,56 | 1234,56 | -12,30 | 12,30- | € 1.234 (whole euros only with a euro sign)
// A trailing "D" (debet, Rabobank) makes it negative, "C" (credit) positive.
const DEC = /(?<![\d.,])(?:(€|EUR)\s?)?(-\s?|−\s?)?(?:(€|EUR)\s?)?(\d{1,3}(?:\.\d{3})+|\d+),(\d{2})(?![\d%])(\s?-(?![\d]))?(?:\s+(D|C|Db|Cr)\b)?/g;
const WHOLE = /(?:€|EUR)\s?(-\s?|−\s?)?(\d{1,3}(?:\.\d{3})+|\d+)(?![\d,.]|\s?%)/g;
const CSV_DOT = /^(-)?(\d+)\.(\d{2})$/;

export interface AmountAt {
  cents: number;
  index: number;
  end: number;
}

export function amountsIn(text: string): AmountAt[] {
  const out: AmountAt[] = [];
  for (const m of text.matchAll(DEC)) {
    const neg = Boolean(m[2] || m[6]) !== (m[7] === 'D' || m[7] === 'Db');
    const cents = Number(m[4]!.replace(/\./g, '')) * 100 + Number(m[5]);
    out.push({ cents: neg ? -cents : cents, index: m.index!, end: m.index! + m[0].length });
  }
  for (const m of text.matchAll(WHOLE)) {
    if (out.some((o) => m.index! >= o.index && m.index! < o.end)) continue;
    const cents = Number(m[2]!.replace(/\./g, '')) * 100;
    out.push({ cents: m[1] ? -cents : cents, index: m.index!, end: m.index! + m[0].length });
  }
  return out.sort((a, b) => a.index - b.index);
}

/** One amount in a single cell (CSV cells may use a dot as decimal separator). */
export function cellAmount(text: string): number | null {
  const t = text.trim();
  const dot = CSV_DOT.exec(t);
  if (dot) return (dot[1] ? -1 : 1) * (Number(dot[2]) * 100 + Number(dot[3]));
  const a = amountsIn(t);
  if (a.length !== 1) return null;
  // The amount must be most of the cell (not "2 x 12,50 per stuk").
  return t.replace(/[€\s]|EUR/g, '').length <= a[0]!.end - a[0]!.index + 2 ? a[0]!.cents : null;
}

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) => (m >= 1 && m <= 12 && d >= 1 && d <= 31 ? `${y}-${pad(m)}-${pad(d)}` : null);

/** First date in the text, as YYYY-MM-DD. */
export function dateIn(text: string): string | null {
  let m = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(text);
  if (m) return iso(+m[1]!, +m[2]!, +m[3]!);
  m = /\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})\b/.exec(text);
  if (m) return iso(m[3]!.length === 2 ? 2000 + +m[3]! : +m[3]!, +m[2]!, +m[1]!);
  m = new RegExp(`\\b(\\d{1,2})\\s+(${MONTH_RE})\\.?\\s+(\\d{4})\\b`, 'i').exec(text);
  if (m) return iso(+m[3]!, MONTHS[m[2]!.toLowerCase()]!, +m[1]!);
  return null;
}

export const startsWithDate = (text: string) => /^\s*(\d{1,2}[-/.]\d{1,2}[-/.](\d{4}|\d{2})|\d{4}-\d{2}-\d{2}|\d{1,2}\s+[a-z]{3,9}\.?\s+\d{4})\b/i.test(text);

/** Years mentioned, most frequent first. */
export function yearsIn(lines: Line[]): number[] {
  const n = new Map<number, number>();
  for (const l of lines) for (const m of l.text.matchAll(/\b(20[1-4]\d)\b/g)) n.set(+m[1]!, (n.get(+m[1]!) ?? 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1]).map(([y]) => y);
}

const evidence = (l: Line) => l.text.slice(0, 160);
export const found = (l: Line, cents: number): Found => ({ cents, page: l.page, text: evidence(l) });

/**
 * The amount belonging to a label: the first amount after the label on the same line, or else the
 * first amount on the next line of the same page. `not` excludes lines (e.g. "rentepercentage").
 */
export function labelAmount(lines: Line[], label: RegExp, opts: { not?: RegExp; last?: boolean } = {}): Found | null {
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    const m = label.exec(l.text);
    if (!m || (opts.not && opts.not.test(l.text))) continue;
    // A date in the label ("Saldo per 31-12-2025") is not an amount; skip amounts inside the match.
    const after = amountsIn(l.text).filter((a) => a.index >= m.index + m[0].length);
    if (after.length) return found(l, opts.last ? after[after.length - 1]!.cents : after[0]!.cents);
    const next = lines[i + 1];
    if (next && next.page === l.page && !label.test(next.text)) {
      const a = amountsIn(next.text);
      if (a.length && next.text.replace(/[^A-Za-z]/g, '').length < 12) return found(next, a[0]!.cents);
    }
  }
  return null;
}

/** All lines that look like "label ... amount": for showing what the app saw in a document. */
export function pairs(lines: Line[], max = 100): { label: string; cents: number; page: number }[] {
  const out: { label: string; cents: number; page: number }[] = [];
  for (const l of lines) {
    const a = amountsIn(l.text);
    if (!a.length) continue;
    const label = l.text.slice(0, a[0]!.index).replace(/[€:]|EUR/g, '').replace(/\s+/g, ' ').trim();
    if (label.length < 3 || !/[a-z]/i.test(label)) continue;
    out.push({ label: label.slice(0, 100), cents: a[a.length - 1]!.cents, page: l.page });
    if (out.length >= max) break;
  }
  return out;
}

export const center = (c: Cell) => (c.x + c.x2) / 2;

/** Index of the column whose header is closest (by horizontal overlap or distance) to the cell. */
export function nearestColumn(cell: Cell, columns: { x: number; x2: number }[]): number {
  let best = -1;
  let bestD = Infinity;
  columns.forEach((c, i) => {
    const overlap = Math.min(cell.x2, c.x2) - Math.max(cell.x, c.x);
    const d = overlap > 0 ? -overlap : Math.min(Math.abs(cell.x - c.x2), Math.abs(cell.x2 - c.x), Math.abs(center(cell) - (c.x + c.x2) / 2));
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

export const IBAN_RE = /\b([A-Z]{2}\d{2}\s?[A-Z]{4}(?:\s?\d{4}){2}\s?\d{2})\b/g;
export const normIban = (s: string) => s.replace(/\s+/g, '').toUpperCase();
