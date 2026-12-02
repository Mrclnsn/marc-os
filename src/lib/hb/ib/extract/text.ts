/**
 * Text of a PDF, as lines with positions, read locally with pdf.js. Nothing leaves the backend and
 * nothing goes to a language model. Scans (images without a text layer) give no text: those stay
 * manual (no OCR).
 *
 * Limits: at most MAX_PAGES pages and TIMEOUT_MS per document; eval and font loading are off.
 */

export interface Cell {
  x: number;
  /** Right edge (x + width). */
  x2: number;
  text: string;
}

export interface Line {
  page: number;
  y: number;
  text: string;
  cells: Cell[];
}

export interface PdfText {
  pages: number;
  lines: Line[];
  chars: number;
}

export const MAX_PAGES = 60;
const TIMEOUT_MS = 20_000;

type PdfJs = typeof import('pdfjs-dist/legacy/build/pdf.mjs');
let pdfjs: Promise<PdfJs> | null = null;
const load = () => (pdfjs ??= import('pdfjs-dist/legacy/build/pdf.mjs'));

export class ExtractError extends Error {}

interface Item {
  str: string;
  x: number;
  y: number;
  w: number;
}

/** Groups text items into lines (same baseline within 2.5 pt), left to right. */
export function toLines(page: number, items: Item[]): Line[] {
  const sorted = items.filter((i) => i.str.trim() !== '').sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: Item[][] = [];
  for (const it of sorted) {
    const row = rows.find((r) => Math.abs(r[0]!.y - it.y) <= 2.5);
    if (row) row.push(it);
    else rows.push([it]);
  }
  return rows
    .map((r) => {
      r.sort((a, b) => a.x - b.x);
      // Neighbouring items without a gap belong to the same cell (pdf.js splits words at font changes).
      const cells: Cell[] = [];
      for (const it of r) {
        const last = cells[cells.length - 1];
        if (last && it.x - last.x2 < 1.5) {
          last.text += it.str;
          last.x2 = it.x + it.w;
        } else cells.push({ x: it.x, x2: it.x + it.w, text: it.str });
      }
      for (const c of cells) c.text = c.text.replace(/\s+/g, ' ').trim();
      return { page, y: r[0]!.y, cells, text: cells.map((c) => c.text).join('  ') };
    })
    .sort((a, b) => b.y - a.y);
}

export async function pdfText(body: Buffer): Promise<PdfText> {
  const lib = await load();
  const task = lib.getDocument({ data: new Uint8Array(body), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 });
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ExtractError('Uitlezen duurde te lang.')), TIMEOUT_MS);
  });
  try {
    return await Promise.race([
      (async () => {
        const doc = await task.promise;
        if (doc.numPages > MAX_PAGES) throw new ExtractError(`Te veel pagina's (${doc.numPages}, maximaal ${MAX_PAGES}).`);
        const lines: Line[] = [];
        for (let n = 1; n <= doc.numPages; n++) {
          const page = await doc.getPage(n);
          const content = await page.getTextContent();
          const items: Item[] = [];
          for (const it of content.items) {
            if (!('str' in it)) continue;
            const [a, b, , , tx, ty] = it.transform as number[];
            // Rotated text (landscape tables printed sideways): read it in its own direction.
            if (Math.abs(b!) > Math.abs(a!)) items.push(b! > 0 ? { str: it.str, x: ty!, y: -tx!, w: it.width } : { str: it.str, x: -ty!, y: tx!, w: it.width });
            else items.push({ str: it.str, x: tx!, y: ty!, w: it.width });
          }
          lines.push(...toLines(n, items));
          page.cleanup();
        }
        return { pages: doc.numPages, lines, chars: lines.reduce((s, l) => s + l.text.length, 0) };
      })(),
      timeout,
    ]);
  } catch (err) {
    if (err instanceof ExtractError) throw err;
    const name = (err as Error)?.name ?? '';
    if (name === 'PasswordException') throw new ExtractError('De PDF is beveiligd met een wachtwoord.');
    console.warn('PDF uitlezen mislukt:', err instanceof Error ? err.message : err);
    throw new ExtractError('De PDF is niet te lezen.');
  } finally {
    clearTimeout(timer);
    void task.destroy();
  }
}

/** Plain text of a CSV/TXT file as lines (cells split on ; , or tab). */
export function csvText(body: Buffer): PdfText {
  const text = body.toString('utf8').replace(/^﻿/, '');
  const raw = text.split(/\r?\n/).filter((l) => l.trim() !== '');
  const sep = [';', '\t', ','].map((s) => ({ s, n: raw.slice(0, 5).reduce((a, l) => a + l.split(s).length, 0) })).sort((a, b) => b.n - a.n)[0]!.s;
  const lines: Line[] = raw.map((l, i) => {
    const parts = l.split(sep).map((p) => p.replace(/^"|"$/g, '').trim());
    const cells = parts.map((p, j) => ({ x: j * 100, x2: j * 100 + 90, text: p }));
    return { page: 1, y: -i, cells, text: parts.filter(Boolean).join('  ') };
  });
  return { pages: 1, lines, chars: text.length };
}
