import ExcelJS from 'exceljs';
import { IB_TAGS } from '../constants';
import type { IbReport } from './calculate';
import { coverageText, longDate, sections, type Value } from './present';

// MLC house style
const NACHT = 'FF16112B';
const GRAFIET = 'FF2C2C2C';
const STEEN = 'FFAAAAAA';
const PAREL = 'FFF4F4F4';
const WIT = 'FFFFFFFF';
const FONT = 'Calibri';
const EUR = '€ #,##0.00;[Red]-€ #,##0.00';
const EUR0 = '€ #,##0;[Red]-€ #,##0';

function cellValue(v: Value | null): { value: ExcelJS.CellValue; numFmt?: string } {
  if (!v) return { value: null };
  if (v.kind === 'cents') return { value: v.v / 100, numFmt: EUR };
  if (v.kind === 'euro') return { value: v.v, numFmt: EUR0 };
  if (v.kind === 'pct') return { value: v.v / 100, numFmt: '0.00%' };
  return { value: v.v };
}

function header(ws: ExcelJS.Worksheet, labels: string[]) {
  const row = ws.addRow(labels);
  row.eachCell((cell) => {
    cell.font = { name: FONT, bold: true, color: { argb: WIT }, size: 10 };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: NACHT } };
  });
  return row;
}

function title(ws: ExcelJS.Worksheet, text: string, sub?: string) {
  ws.addRow([text]).getCell(1).font = { name: FONT, bold: true, size: 14, color: { argb: NACHT } };
  if (sub) ws.addRow([sub]).getCell(1).font = { name: FONT, size: 10, color: { argb: STEEN } };
  ws.addRow([]);
}

export async function exportXlsx(r: IbReport, subject: string): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Huishoudboekje — Marc Lonsain Consultancy';
  wb.created = new Date(r.generatedAt);

  // --- Overzicht --------------------------------------------------------------------
  const ws = wb.addWorksheet('Overzicht', { views: [{ showGridLines: false }] });
  ws.columns = [{ width: 62 }, { width: 18 }, { width: 44 }];
  title(ws, `IB-voorbereiding ${r.year} — ${subject}`, `${coverageText(r)} Gemaakt op ${longDate(new Date(r.generatedAt))}.`);

  for (const s of sections(r)) {
    const h = ws.addRow([s.title]);
    h.getCell(1).font = { name: FONT, bold: true, size: 11, color: { argb: NACHT } };
    h.getCell(1).border = { bottom: { style: 'medium', color: { argb: NACHT } } };
    h.getCell(2).border = { bottom: { style: 'medium', color: { argb: NACHT } } };
    h.getCell(3).border = { bottom: { style: 'medium', color: { argb: NACHT } } };
    s.rows.forEach((row, i) => {
      const cv = cellValue(row.value);
      const x = ws.addRow([row.label, cv.value, row.note ?? '']);
      const total = row.emphasis === 'total';
      const sub = row.emphasis === 'subtotal';
      x.eachCell({ includeEmpty: true }, (cell, col) => {
        cell.font = { name: FONT, size: 10, bold: total || sub, color: { argb: total ? WIT : sub ? NACHT : col === 3 ? STEEN : GRAFIET } };
        const fill = total ? NACHT : i % 2 === 1 ? PAREL : WIT;
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fill } };
      });
      if (cv.numFmt) x.getCell(2).numFmt = cv.numFmt;
      x.getCell(2).alignment = { horizontal: 'right' };
    });
    ws.addRow([]);
  }
  if (r.totalen.persoonsgebondenAftrekEuro !== null) {
    const x = ws.addRow(['Totaal persoonsgebonden aftrek (giften, zorgkosten, alimentatie)', r.totalen.persoonsgebondenAftrekEuro]);
    x.eachCell({ includeEmpty: true }, (cell) => {
      cell.font = { name: FONT, size: 10, bold: true, color: { argb: WIT } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: NACHT } };
    });
    x.getCell(2).numFmt = EUR0;
  }

  // --- Vergelijking -----------------------------------------------------------------
  if (r.vergelijking.length) {
    const wv = wb.addWorksheet('Vergelijking', { views: [{ showGridLines: false }] });
    wv.columns = [{ width: 44 }, { width: 16 }, { width: 16 }, { width: 14 }, { width: 8 }];
    title(wv, `Vergelijking met de ingediende aangifte ${r.year}`);
    header(wv, ['Post', 'Berekend', 'Ingediend', 'Verschil', 'Klopt']);
    r.vergelijking.forEach((v, i) => {
      const x = wv.addRow([v.post, v.berekendEuro, v.ingediendEuro, v.verschilEuro, v.ok ? 'ja' : 'nee']);
      x.eachCell({ includeEmpty: true }, (cell) => {
        cell.font = { name: FONT, size: 10, color: { argb: GRAFIET }, bold: !v.ok };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: i % 2 ? PAREL : WIT } };
      });
      [2, 3, 4].forEach((col) => (x.getCell(col).numFmt = EUR0));
    });
  }

  // --- Transacties ----------------------------------------------------------------
  const wt = wb.addWorksheet('Transacties');
  wt.columns = [{ width: 18 }, { width: 12 }, { width: 12 }, { width: 34 }, { width: 50 }, { width: 14 }, { width: 10 }, { width: 10 }];
  header(wt, ['Tag', 'Datum', 'Soort', 'Tegenpartij', 'Omschrijving', 'Bedrag', 'Journal', 'Bron']);
  for (const tag of IB_TAGS) {
    for (const it of r.transacties[tag]) {
      const x = wt.addRow([tag, it.date, it.type, it.counterparty ?? '', it.description, it.cents / 100, it.journalId ?? '', it.source]);
      x.getCell(6).numFmt = EUR;
      x.font = { name: FONT, size: 10 };
    }
  }
  wt.autoFilter = { from: 'A1', to: 'H1' };
  wt.views = [{ state: 'frozen', ySplit: 1 }];

  // --- Checklist -------------------------------------------------------------------
  const wc = wb.addWorksheet('Checklist', { views: [{ showGridLines: false }] });
  wc.columns = [{ width: 10 }, { width: 120 }];
  header(wc, ['Status', 'Punt']);
  for (const it of r.checklist) {
    const x = wc.addRow([it.status, it.tekst]);
    x.font = { name: FONT, size: 10, bold: it.status === 'todo' };
    x.getCell(2).alignment = { wrapText: true, vertical: 'top' };
  }

  // --- Parameters ------------------------------------------------------------------
  const wp = wb.addWorksheet('Parameters');
  wp.columns = [{ width: 50 }, { width: 18 }];
  header(wp, ['Parameter', 'Waarde']);
  const p = r.parameters;
  const rows: [string, Value][] = [
    ['Box 3: rendement banktegoeden', { kind: 'pct', v: p.box3.bankPct }],
    ['Box 3: rendement overige bezittingen', { kind: 'pct', v: p.box3.overigPct }],
    ['Box 3: rendement schulden', { kind: 'pct', v: p.box3.schuldPct }],
    ['Box 3: heffingsvrij vermogen per persoon', { kind: 'cents', v: p.box3.heffingsvrijPerPersoon }],
    ['Box 3: drempel schulden per persoon', { kind: 'cents', v: p.box3.schuldendrempelPerPersoon }],
    ['Box 3: tarief', { kind: 'pct', v: p.box3.tariefPct }],
    ['Hillen: aftrekpercentage', { kind: 'pct', v: p.eigenWoning.hillenPct }],
    ['Lijfrente: percentage van de premiegrondslag', { kind: 'pct', v: p.lijfrente.pct }],
    ['Lijfrente: franchise', { kind: 'cents', v: p.lijfrente.franchise }],
    ['Lijfrente: aftoppingsgrens inkomen', { kind: 'cents', v: p.lijfrente.aftoppingsgrens }],
    ['Lijfrente: maximale jaarruimte', { kind: 'cents', v: p.lijfrente.maxJaarruimte }],
    ['Lijfrente: maximale reserveringsruimte', { kind: 'cents', v: p.lijfrente.maxReserveringsruimte }],
  ];
  for (const [label, v] of rows) {
    const cv = cellValue(v);
    const x = wp.addRow([label, cv.value]);
    if (cv.numFmt) x.getCell(2).numFmt = cv.numFmt;
  }
  wp.addRow([]);
  for (const s of [...p.provisional.map((t) => `Voorlopig: ${t}`), ...p.sources.map((t) => `Bron: ${t}`)]) wp.addRow([s]);

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf as ArrayBuffer);
}

