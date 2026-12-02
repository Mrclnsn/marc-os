/**
 * Builds small text PDFs (demo documents and the extraction tests): each line is [x, y, text] on an A4 page
 * (origin bottom-left), Helvetica 10 pt. Only what pdf.js needs to give back the text with positions.
 */
/** Text at (x, y); `rotated`: printed sideways (90°), like landscape tables. */
export type PdfLine = [x: number, y: number, text: string, rotated?: boolean];

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)').replace(/€/g, '\x80');

export function makePdf(pages: PdfLine[][]): Buffer {
  const objs: string[] = [];
  const add = (s: string) => objs.push(s) - 1 + 1; // 1-based object number
  const catalog = add('');
  const pagesObj = add('');
  const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const kids: number[] = [];
  for (const lines of pages) {
    const body = lines.map(([x, y, t, rot]) => (rot ? `BT /F1 10 Tf 0 1 -1 0 ${x} ${y} Tm (${esc(t)}) Tj ET` : `BT /F1 10 Tf ${x} ${y} Td (${esc(t)}) Tj ET`)).join('\n');
    const content = add(`<< /Length ${Buffer.byteLength(body, 'latin1')} >>\nstream\n${body}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${content} 0 R >>`));
  }
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
  objs[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

/** Lines top-down: [text] or [x, text], 14 pt apart from the top of the page. */
export function simplePdf(...pages: (string | [number, string])[][]): Buffer {
  return makePdf(pages.map((lines) => lines.map((l, i) => (typeof l === 'string' ? [50, 800 - i * 14, l] : [l[0], 800 - i * 14, l[1]]) as PdfLine)));
}
