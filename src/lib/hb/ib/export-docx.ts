import { existsSync, readFileSync } from 'node:fs';
import {
  AlignmentType,
  BorderStyle,
  Document,
  ImageRun,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
} from 'docx';
import type { IbReport } from './calculate';
import { coverageText, fmt, longDate, sections } from './present';

/**
 * Word export in MLC house style (constants from the mlc-belasting-aangifte skill):
 * Calibri, Nacht headers, Parel alternating rows, Nacht total row.
 * This is a working overview for preparing the return, not a cover letter to a client.
 */
const NACHT = '16112B';
const GRAFIET = '2C2C2C';
const STEEN = 'AAAAAA';
const PAREL = 'F4F4F4';
const WIT = 'FFFFFF';

const MARGIN_TB = 851;
const MARGIN_LR = 1077;
const PAGE_W = 11906;
const PAGE_H = 16838;
const CW = PAGE_W - 2 * MARGIN_LR; // 9752
const C1 = 6976;
const C2 = CW - C1;

const bdr = (color = 'E0E0E0', size = 2) => ({ style: BorderStyle.SINGLE, size, color });
const noBdr = () => ({ style: BorderStyle.NIL, size: 0, color: WIT });
const allBdr = (c?: string, s?: number) => ({ top: bdr(c, s), bottom: bdr(c, s), left: bdr(c, s), right: bdr(c, s) });
const noBdrs = () => ({ top: noBdr(), bottom: noBdr(), left: noBdr(), right: noBdr() });

function run(text: string, o: { size?: number; bold?: boolean; color?: string; italic?: boolean } = {}) {
  return new TextRun({ text, font: 'Calibri', size: o.size ?? 20, bold: o.bold ?? false, color: o.color ?? GRAFIET, italics: o.italic ?? false });
}
function para(children: TextRun[], o: { align?: (typeof AlignmentType)[keyof typeof AlignmentType]; before?: number; after?: number } = {}) {
  return new Paragraph({ children, alignment: o.align ?? AlignmentType.LEFT, spacing: { before: o.before ?? 0, after: o.after ?? 80 } });
}

function cell(text: string, o: { width: number; fill: string; bold?: boolean; color?: string; align?: 'left' | 'right'; span?: number; size?: number; top?: number }) {
  return new TableCell({
    width: { size: o.width, type: WidthType.DXA },
    columnSpan: o.span,
    borders: o.fill === NACHT ? { top: bdr(NACHT, 6), bottom: bdr(NACHT, 6), left: noBdr(), right: noBdr() } : allBdr(),
    shading: { fill: o.fill, type: ShadingType.CLEAR, color: 'auto' },
    margins: { top: o.top ?? 70, bottom: o.top ?? 70, left: o.align === 'right' ? 80 : 60, right: o.align === 'right' ? 60 : 80 },
    children: [
      new Paragraph({
        alignment: o.align === 'right' ? AlignmentType.RIGHT : AlignmentType.LEFT,
        spacing: { before: 0, after: 0 },
        children: [run(text, { size: o.size ?? 19, bold: o.bold, color: o.color })],
      }),
    ],
  });
}

function sectionHeader(text: string) {
  return new TableRow({
    children: [
      new TableCell({
        columnSpan: 2,
        width: { size: CW, type: WidthType.DXA },
        borders: { top: noBdr(), bottom: bdr(NACHT, 6), left: noBdr(), right: noBdr() },
        shading: { fill: WIT, type: ShadingType.CLEAR, color: 'auto' },
        margins: { top: 200, bottom: 60, left: 0, right: 0 },
        children: [new Paragraph({ spacing: { before: 0, after: 0 }, children: [run(text, { size: 22, bold: true, color: NACHT })] })],
      }),
    ],
  });
}

function amountsTable(r: IbReport) {
  const rows: TableRow[] = [
    new TableRow({
      tableHeader: true,
      children: [
        cell('Post', { width: C1, fill: NACHT, bold: true, color: WIT, size: 18, top: 80 }),
        cell('Bedrag', { width: C2, fill: NACHT, bold: true, color: WIT, size: 18, align: 'right', top: 80 }),
      ],
    }),
  ];
  for (const s of sections(r)) {
    rows.push(sectionHeader(s.title));
    s.rows.forEach((row, i) => {
      const total = row.emphasis === 'total';
      const sub = row.emphasis === 'subtotal';
      const fill = total ? NACHT : i % 2 === 1 ? PAREL : WIT;
      const color = total ? WIT : sub ? NACHT : GRAFIET;
      const label = row.note ? `${row.label} (${row.note})` : row.label;
      rows.push(
        new TableRow({
          children: [
            cell(label, { width: C1, fill, bold: total || sub, color }),
            cell(fmt(row.value), { width: C2, fill, bold: total || sub, color, align: 'right' }),
          ],
        }),
      );
    });
  }
  if (r.totalen.persoonsgebondenAftrekEuro !== null) {
    rows.push(sectionHeader('Totaal'));
    rows.push(
      new TableRow({
        children: [
          cell('Persoonsgebonden aftrek (giften, zorgkosten, alimentatie)', { width: C1, fill: NACHT, bold: true, color: WIT, size: 20, top: 100 }),
          cell(fmt({ kind: 'euro', v: r.totalen.persoonsgebondenAftrekEuro }), { width: C2, fill: NACHT, bold: true, color: WIT, size: 20, align: 'right', top: 100 }),
        ],
      }),
    );
  }
  return new Table({ width: { size: CW, type: WidthType.DXA }, columnWidths: [C1, C2], rows });
}

function comparisonTable(r: IbReport) {
  const w = [4352, 1800, 1800, 1800];
  const head = ['Post', 'Berekend', 'Ingediend', 'Verschil'];
  const rows = [
    new TableRow({
      tableHeader: true,
      children: head.map((h, i) => cell(h, { width: w[i]!, fill: NACHT, bold: true, color: WIT, size: 18, align: i ? 'right' : 'left', top: 80 })),
    }),
    ...r.vergelijking.map(
      (v, i) =>
        new TableRow({
          children: [
            cell(v.post, { width: w[0]!, fill: i % 2 ? PAREL : WIT, bold: !v.ok }),
            cell(v.berekendEuro === null ? 'nog invullen' : fmt({ kind: 'euro', v: v.berekendEuro }), { width: w[1]!, fill: i % 2 ? PAREL : WIT, align: 'right' }),
            cell(fmt({ kind: 'euro', v: v.ingediendEuro }), { width: w[2]!, fill: i % 2 ? PAREL : WIT, align: 'right' }),
            cell(v.verschilEuro === null ? '—' : fmt({ kind: 'euro', v: v.verschilEuro }), { width: w[3]!, fill: i % 2 ? PAREL : WIT, align: 'right', bold: !v.ok }),
          ],
        }),
    ),
  ];
  return new Table({ width: { size: CW, type: WidthType.DXA }, columnWidths: w, rows });
}

function headerBlock(subject: string, kenmerk: string, datum: string, logoPath?: string) {
  const left: Paragraph[] = [];
  if (logoPath && existsSync(logoPath)) {
    const logo = readFileSync(logoPath);
    left.push(
      new Paragraph({
        spacing: { before: 0, after: 0 },
        children: [
          new ImageRun({
            type: 'png',
            data: logo,
            // Breedte vast, hoogte volgens de verhouding van het bestand (PNG: breedte en hoogte in de IHDR-kop)
            transformation: { width: 180, height: Math.round((180 * logo.readUInt32BE(20)) / logo.readUInt32BE(16)) },
            altText: { title: 'Marc Lonsain Consultancy', description: 'Logo', name: 'Logo' },
          }),
        ],
      }),
    );
  } else {
    left.push(para([run('Marc Lonsain Consultancy', { size: 28, bold: true, color: NACHT })], { after: 0 }));
  }
  const c1 = 4200;
  const c2 = CW - c1;
  return new Table({
    width: { size: CW, type: WidthType.DXA },
    columnWidths: [c1, c2],
    rows: [
      new TableRow({
        children: [
          new TableCell({ width: { size: c1, type: WidthType.DXA }, borders: noBdrs(), verticalAlign: VerticalAlign.CENTER, children: left }),
          new TableCell({
            width: { size: c2, type: WidthType.DXA },
            borders: noBdrs(),
            verticalAlign: VerticalAlign.CENTER,
            children: [
              para([run('Marc Lonsain Consultancy', { size: 19, bold: true, color: NACHT })], { align: AlignmentType.RIGHT, after: 40 }),
              para([run(`Betreft: ${subject}`, { size: 17, color: STEEN })], { align: AlignmentType.RIGHT, after: 40 }),
              para([run(`Kenmerk: ${kenmerk}`, { size: 17, color: STEEN })], { align: AlignmentType.RIGHT, after: 40 }),
              para([run(`Datum: ${datum}`, { size: 17, color: STEEN })], { align: AlignmentType.RIGHT, after: 0 }),
            ],
          }),
        ],
      }),
    ],
  });
}

export async function exportDocx(r: IbReport, o: { subject: string; kenmerk: string; logoPath?: string }): Promise<Buffer> {
  const datum = longDate(new Date(r.generatedAt));
  const marks: Record<string, string> = { todo: 'Te doen', 'let-op': 'Let op', ok: 'In orde' };

  const children: (Paragraph | Table)[] = [
    headerBlock(o.subject, o.kenmerk, datum, o.logoPath),
    new Paragraph({
      spacing: { before: 160, after: 0 },
      border: { bottom: { style: BorderStyle.SINGLE, size: 14, color: NACHT, space: 1 } },
      children: [run('')],
    }),
    para([run(`Voorbereiding aangifte inkomstenbelasting ${r.year}`, { size: 28, bold: true, color: NACHT })], { before: 240, after: 80 }),
    para([run(`${o.subject}${r.fiscalPartner ? ' — met fiscale partner' : ''}`, { size: 20, color: GRAFIET })], { after: 60 }),
    para([run(coverageText(r), { size: 18, color: STEEN })], { after: 200 }),
    amountsTable(r),
  ];

  if (r.vergelijking.length) {
    children.push(para([run('Vergelijking met de ingediende aangifte', { size: 22, bold: true, color: NACHT })], { before: 320, after: 120 }));
    children.push(comparisonTable(r));
  }

  children.push(para([run('Checklist', { size: 22, bold: true, color: NACHT })], { before: 320, after: 120 }));
  for (const c of r.checklist) {
    children.push(
      new Paragraph({
        spacing: { before: 0, after: 60 },
        children: [run(`${marks[c.status]}: `, { size: 19, bold: true, color: c.status === 'ok' ? STEEN : NACHT }), run(c.tekst, { size: 19 })],
      }),
    );
  }

  children.push(
    para(
      [
        run(
          'Dit overzicht is een voorbereiding op de aangifte, gemaakt uit het huishoudboekje en de handmatige invoer. Het vervangt de berekening van de Belastingdienst niet: belastingschijven, heffingskortingen en box 2 zijn niet meegenomen. Controleer de bedragen met de jaaropgaven voordat u de aangifte indient.',
          { size: 16, italic: true, color: STEEN },
        ),
      ],
      { before: 320, after: 0 },
    ),
  );

  const doc = new Document({
    creator: 'Marc Lonsain Consultancy',
    title: `IB-voorbereiding ${r.year}`,
    styles: { default: { document: { run: { font: 'Calibri', size: 20, color: GRAFIET } } } },
    sections: [
      {
        properties: {
          page: { size: { width: PAGE_W, height: PAGE_H }, margin: { top: MARGIN_TB, right: MARGIN_LR, bottom: MARGIN_TB, left: MARGIN_LR } },
        },
        children,
      },
    ],
  });
  return Packer.toBuffer(doc);
}
