import ExcelJS from 'exceljs';
import type { AppContext } from '../../context';
import { documentContent, getDocument, listDocuments, type DocumentRow } from '../documents';
import { recognize, type Extraction } from './recognize';
import { csvText, ExtractError, type Line, pdfText, type PdfText } from './text';

/**
 * Reads uploaded documents (PDF with a text layer, CSV, Excel) and keeps what was recognized in
 * document_extract. Runs right after an upload and on request ("Opnieuw uitlezen", cli ib-extract).
 * Photos and scans have no text layer: those stay manual.
 */

export type ExtractStatus = 'ok' | 'geen-tekst' | 'fout' | 'niet-ondersteund';

export interface DocumentExtract {
  documentId: number;
  status: ExtractStatus;
  result: Extraction | null;
  pages: number | null;
  error: string | null;
  extractedAt: string;
}

async function xlsxText(body: Buffer): Promise<PdfText> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(body as unknown as ArrayBuffer);
  const lines: Line[] = [];
  let y = 0;
  wb.eachSheet((ws) => {
    ws.eachRow((row) => {
      const cells: Line['cells'] = [];
      row.eachCell({ includeEmpty: false }, (cell, col) => {
        const v = cell.value;
        let text: string;
        if (typeof v === 'number') text = v.toFixed(2).replace('.', ',');
        else if (v instanceof Date) text = `${String(v.getUTCDate()).padStart(2, '0')}-${String(v.getUTCMonth() + 1).padStart(2, '0')}-${v.getUTCFullYear()}`;
        else text = cell.text ?? '';
        if (text.trim()) cells.push({ x: col * 100, x2: col * 100 + 90, text: text.trim() });
      });
      if (cells.length) lines.push({ page: 1, y: --y, cells, text: cells.map((c) => c.text).join('  ') });
    });
  });
  return { pages: 1, lines, chars: lines.reduce((s, l) => s + l.text.length, 0) };
}

async function textOf(row: DocumentRow, body: Buffer): Promise<PdfText | null> {
  if (row.mime === 'application/pdf') return pdfText(body);
  if (row.mime.startsWith('text/')) return csvText(body);
  if (row.mime.includes('spreadsheetml')) return xlsxText(body);
  return null;
}

async function store(ctx: AppContext, id: number, status: ExtractStatus, result: Extraction | null, pages: number | null, chars: number | null, error: string | null) {
  await ctx.db
    .prepare(
      `INSERT INTO document_extract (document_id, status, result, pages, chars, error) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(document_id) DO UPDATE SET status = excluded.status, result = excluded.result, pages = excluded.pages,
         chars = excluded.chars, error = excluded.error, extracted_at = datetime('now')`,
    )
    .run(id, status, result ? JSON.stringify(result) : null, pages, chars, error);
}

export async function extractDocument(ctx: AppContext, id: number): Promise<DocumentExtract | null> {
  const row = await getDocument(ctx, id);
  if (!row) return null;
  try {
    const body = await documentContent(ctx, id);
    if (!body) throw new Error('Bestand niet gevonden.');
    const t = await textOf(row, body);
    if (!t) await store(ctx, id, 'niet-ondersteund', null, null, null, 'Foto of scan: de app leest alleen PDF met tekst, CSV en Excel. Vul de bedragen zelf in.');
    else if (t.chars < 20) await store(ctx, id, 'geen-tekst', null, t.pages, t.chars, 'Geen tekst in het bestand (waarschijnlijk een scan). Vul de bedragen zelf in.');
    else {
      const result = recognize(row.kind, t.lines, row.year, { factuur: row.slot?.startsWith('zorgfactuur:') ?? false });
      await store(ctx, id, 'ok', result, t.pages, t.chars, null);
      // An overview of the vooraf ingevulde gegevens belongs to its own slot.
      if (result.recognized.type === 'via' && !row.slot) await ctx.db.prepare(`UPDATE tax_document SET slot = 'belastingdienst:via' WHERE id = ?`).run(id);
    }
  } catch (err) {
    await store(ctx, id, 'fout', null, null, null, err instanceof ExtractError ? err.message : 'Uitlezen mislukt.');
  }
  return await getExtract(ctx, id);
}

export async function getExtract(ctx: AppContext, id: number): Promise<DocumentExtract | null> {
  const r = await ctx.db.prepare('SELECT * FROM document_extract WHERE document_id = ?').get(id) as
    | { document_id: number; status: ExtractStatus; result: string | null; pages: number | null; error: string | null; extracted_at: string }
    | undefined;
  return r ? { documentId: r.document_id, status: r.status, result: r.result ? (JSON.parse(r.result) as Extraction) : null, pages: r.pages, error: r.error, extractedAt: r.extracted_at } : null;
}

/** Extractions of all documents of a year, by document id. */
export async function extractsForYear(ctx: AppContext, year: number): Promise<Map<number, DocumentExtract>> {
  const rows = await ctx.db.prepare('SELECT e.document_id AS id FROM document_extract e JOIN tax_document d ON d.id = e.document_id WHERE d.year = ?').all(year) as { id: number }[];
  const out = new Map<number, DocumentExtract>();
  for (const r of rows) out.set(r.id, (await getExtract(ctx, r.id))!);
  return out;
}

/** Reads every document of the year (or only those not read yet). */
export async function extractYear(ctx: AppContext, year: number, force = false): Promise<{ read: number; ok: number }> {
  const done = await extractsForYear(ctx, year);
  let read = 0;
  let ok = 0;
  for (const d of await listDocuments(ctx, year)) {
    if (!force && done.has(d.id)) continue;
    const e = await extractDocument(ctx, d.id);
    read++;
    if (e?.status === 'ok') ok++;
  }
  return { read, ok };
}
