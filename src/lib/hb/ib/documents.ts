import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { AppContext } from '../context';
import { tx } from '../db/index';

/**
 * Document store per tax year (architecture, data flow 15): annual statements and other proof,
 * linked to the input fields they support. Amounts are read out of the files locally with fixed
 * patterns (src/ib/extract), never via the language model.
 *
 * Files live in DATA_DIR/tax/<year>/ (backed up with the rest of data/app). The database keeps
 * metadata only; the BSN or salary details on a statement stay inside the file.
 */

export const DOCUMENT_KINDS = ['loon', 'onderneming', 'bank', 'belegging', 'zorg', 'hypotheek', 'woz', 'lijfrente', 'pensioen', 'gift', 'schuld', 'belastingdienst', 'overig'] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

export const KIND_LABEL: Record<DocumentKind, string> = {
  loon: 'Jaaropgave loon of uitkering',
  onderneming: 'Jaarcijfers of urenregistratie onderneming',
  bank: 'Jaaroverzicht bankrekening (saldo, rente)',
  hypotheek: 'Jaaropgave hypotheek',
  woz: 'WOZ-beschikking',
  lijfrente: 'Jaaropgave lijfrente',
  pensioen: 'Pensioenoverzicht (UPO)',
  zorg: 'Declaratie- of jaaroverzicht zorgverzekeraar',
  belegging: 'Jaaroverzicht beleggingsportefeuille',
  gift: 'Bewijs van een gift',
  schuld: 'Overzicht schuld (bijv. DUO, lening)',
  belastingdienst: 'Belastingdienst (voorlopige aanslag, eerdere aangifte)',
  overig: 'Overig',
};

/** Input fields a document can support. Keys are stable (stored in tax_document_link). */
export const DOCUMENT_FIELDS = {
  'algemeen.drempelinkomen': 'Drempelinkomen',
  'inkomen.loon': 'Loon en uitkeringen',
  'inkomen.winst': 'Winst uit onderneming',
  'inkomen.overig': 'Overig inkomen box 1',
  'inkomen.uren': 'Urenregistratie',
  'woning.woz': 'WOZ-waarde',
  'woning.rente': 'Hypotheekrente',
  'woning.overig': 'Overige kosten eigen woning',
  'box3.bank': 'Banktegoeden op 1 januari',
  'box3.overig': 'Beleggingen en overige bezittingen op 1 januari',
  'box3.schuld': 'Schulden op 1 januari',
  'box3.rente': 'Ontvangen rente',
  giften: 'Giften',
  zorgkosten: 'Zorgkosten',
  'lijfrente.premie': 'Lijfrentepremie',
  'lijfrente.factorA': 'Factor A (UPO)',
  'lijfrente.ruimte': 'Jaarruimte en reserveringsruimte',
  dividend: 'Dividend en dividendbelasting',
  alimentatie: 'Partneralimentatie',
  'algemeen.aanslag': 'Voorlopige aanslag',
  'algemeen.vorigeAangifte': 'Aangifte vorig jaar',
  'algemeen.via': 'Vooraf ingevulde gegevens (ter controle)',
} as const;
export type DocumentField = keyof typeof DOCUMENT_FIELDS;
export const FIELD_KEYS = Object.keys(DOCUMENT_FIELDS) as DocumentField[];

/** Fields a new document of a kind is linked to unless Marc picks others. */
export const DEFAULT_FIELDS: Record<DocumentKind, DocumentField[]> = {
  loon: ['inkomen.loon'],
  onderneming: ['inkomen.winst'],
  bank: ['box3.bank', 'box3.rente'],
  hypotheek: ['woning.rente'],
  woz: ['woning.woz'],
  lijfrente: ['lijfrente.premie'],
  pensioen: ['lijfrente.factorA'],
  zorg: ['zorgkosten'],
  belegging: ['box3.overig', 'dividend'],
  gift: ['giften'],
  schuld: ['box3.schuld'],
  belastingdienst: ['algemeen.aanslag'],
  overig: [],
};

export const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;

const TYPES: { ext: RegExp; mime: string; magic: (b: Buffer) => boolean }[] = [
  { ext: /\.pdf$/i, mime: 'application/pdf', magic: (b) => b.subarray(0, 5).toString('latin1') === '%PDF-' },
  { ext: /\.png$/i, mime: 'image/png', magic: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { ext: /\.jpe?g$/i, mime: 'image/jpeg', magic: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: /\.(heic|heif)$/i, mime: 'image/heic', magic: (b) => /^ftyp(heic|heix|mif1|msf1|hevc)$/.test(b.subarray(4, 12).toString('latin1')) },
  { ext: /\.xlsx$/i, mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', magic: (b) => b[0] === 0x50 && b[1] === 0x4b },
  { ext: /\.(csv|txt)$/i, mime: 'text/plain; charset=utf-8', magic: (b) => !b.includes(0) },
];

export class DocumentError extends Error {
  constructor(
    public status: number,
    message: string,
    public existingId?: number,
  ) {
    super(message);
  }
}

export const DocumentMeta = z.object({
  kind: z.enum(DOCUMENT_KINDS),
  sender: z.string().trim().min(1).max(120),
  title: z.string().trim().max(200).nullable().default(null),
  note: z.string().max(1000).nullable().default(null),
  fields: z.array(z.enum(FIELD_KEYS as [DocumentField, ...DocumentField[]])).max(FIELD_KEYS.length).optional(),
  /** Required-document slot this file was uploaded for (see slots.ts), or null. */
  slot: z.string().trim().min(1).max(120).nullable().optional(),
});
export type DocumentMeta = z.infer<typeof DocumentMeta>;

export interface DocumentRow {
  id: number;
  year: number;
  kind: DocumentKind;
  sender: string;
  title: string | null;
  filename: string;
  stored: string;
  mime: string;
  size: number;
  sha256: string;
  note: string | null;
  uploaded_at: string;
  slot: string | null;
}

export interface DocumentView extends Omit<DocumentRow, 'stored' | 'sha256'> {
  fields: DocumentField[];
}

/** Keeps letters, digits, dot, dash and underscore; never a path. */
export function safeName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? 'document';
  const clean = base.normalize('NFKD').replace(/[^\w.-]+/g, '_').replace(/^\.+/, '').slice(-100);
  return clean || 'document';
}

export function detectType(filename: string, body: Buffer): string | null {
  const t = TYPES.find((x) => x.ext.test(filename));
  if (!t || body.length < 4 || !t.magic(body)) return null;
  return t.mime;
}

async function fieldsOf(ctx: AppContext, id: number): Promise<DocumentField[]> {
  return (await ctx.db.prepare('SELECT field FROM tax_document_link WHERE document_id = ? ORDER BY field').all(id) as { field: DocumentField }[]).map((r) => r.field);
}

async function setFields(ctx: AppContext, id: number, fields: DocumentField[]) {
  await ctx.db.prepare('DELETE FROM tax_document_link WHERE document_id = ?').run(id);
  for (const f of new Set(fields)) await ctx.db.prepare('INSERT INTO tax_document_link (document_id, field) VALUES (?, ?)').run(id, f);
}

const view = async (ctx: AppContext, r: DocumentRow): Promise<DocumentView> => {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { stored: _s, sha256: _h, ...rest } = r;
  return { ...rest, fields: await fieldsOf(ctx, r.id) };
};

export async function listDocuments(ctx: AppContext, year: number): Promise<DocumentView[]> {
  const rows = await ctx.db.prepare(`SELECT ${DOC_COLS} FROM tax_document WHERE year = ? ORDER BY kind, sender, id`).all(year) as unknown as DocumentRow[];
  return Promise.all(rows.map((r) => view(ctx, r)));
}

/** Alle kolommen behalve de inhoud zelf. */
const DOC_COLS = 'id, year, kind, sender, title, filename, stored, mime, size, sha256, note, uploaded_at, slot';

export async function getDocument(ctx: AppContext, id: number): Promise<DocumentRow | undefined> {
  return await ctx.db.prepare(`SELECT ${DOC_COLS} FROM tax_document WHERE id = ?`).get(id) as unknown as DocumentRow | undefined;
}

/** De inhoud van een opgeslagen document (in de database, kolom content). */
export async function documentContent(ctx: AppContext, id: number): Promise<Buffer | null> {
  const r = (await ctx.db.prepare('SELECT content FROM tax_document WHERE id = ?').get(id)) as { content: Buffer | Uint8Array | null } | undefined;
  return r?.content ? Buffer.from(r.content) : null;
}

export async function addDocument(ctx: AppContext, year: number, filename: string, body: Buffer, rawMeta: unknown): Promise<DocumentView> {
  const meta = DocumentMeta.parse(rawMeta);
  if (body.length === 0) throw new DocumentError(400, 'Leeg bestand.');
  if (body.length > MAX_DOCUMENT_BYTES) throw new DocumentError(413, 'Bestand is groter dan 20 MB.');
  const mime = detectType(filename, body);
  if (!mime) throw new DocumentError(400, 'Alleen PDF, JPG, PNG, HEIC, Excel (.xlsx) of CSV, en de inhoud moet bij de extensie passen.');
  const sha256 = createHash('sha256').update(body).digest('hex');
  const dup = await ctx.db.prepare('SELECT id FROM tax_document WHERE year = ? AND sha256 = ?').get(year, sha256) as { id: number } | undefined;
  if (dup) throw new DocumentError(409, 'Dit document staat al bij dit belastingjaar.', dup.id);

  const name = `${sha256.slice(0, 12)}-${safeName(filename)}`;

  const id = await tx(ctx.db, async () => {
    const res = await ctx.db
      .prepare('INSERT INTO tax_document (year, kind, sender, title, filename, stored, mime, size, sha256, note, slot, content) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(year, meta.kind, meta.sender, meta.title, safeName(filename), `tax/${year}/${name}`, mime, body.length, sha256, meta.note, meta.slot ?? null, body);
    const newId = Number(res.lastInsertRowid);
    await setFields(ctx, newId, meta.fields ?? DEFAULT_FIELDS[meta.kind]);
    return newId;
  });
  return await view(ctx, (await getDocument(ctx, id))!);
}

export async function updateDocument(ctx: AppContext, id: number, raw: unknown): Promise<DocumentView | null> {
  const row = await getDocument(ctx, id);
  if (!row) return null;
  const meta = DocumentMeta.parse({ ...{ kind: row.kind, sender: row.sender, title: row.title, note: row.note, slot: row.slot }, ...(raw as object) });
  await tx(ctx.db, async () => {
    await ctx.db.prepare('UPDATE tax_document SET kind = ?, sender = ?, title = ?, note = ?, slot = ? WHERE id = ?').run(meta.kind, meta.sender, meta.title, meta.note, meta.slot ?? null, id);
    if (meta.fields) await setFields(ctx, id, meta.fields);
  });
  return await view(ctx, (await getDocument(ctx, id))!);
}

export async function deleteDocument(ctx: AppContext, id: number): Promise<boolean> {
  const row = await getDocument(ctx, id);
  if (!row) return false;
  await ctx.db.prepare('DELETE FROM tax_document WHERE id = ?').run(id);
  return true;
}

export interface DocumentSummary {
  total: number;
  /** Number of documents per linked field. */
  perField: Partial<Record<DocumentField, number>>;
  /** File names per field, for the report. */
  namesPerField: Partial<Record<DocumentField, string[]>>;
  /** Senders that had a document last year but none this year (a statement may be missing). */
  missingFromLastYear: { sender: string; kind: DocumentKind }[];
}

export async function summarizeDocuments(ctx: AppContext, year: number): Promise<DocumentSummary> {
  const docs = await listDocuments(ctx, year);
  const perField: DocumentSummary['perField'] = {};
  const namesPerField: DocumentSummary['namesPerField'] = {};
  for (const d of docs) {
    for (const f of d.fields) {
      perField[f] = (perField[f] ?? 0) + 1;
      (namesPerField[f] ??= []).push(`${d.sender}${d.title ? ` — ${d.title}` : ''}`);
    }
  }
  const norm = (s: string) => s.trim().toLowerCase();
  const now = new Set(docs.map((d) => `${d.kind}|${norm(d.sender)}`));
  const last = await ctx.db.prepare('SELECT DISTINCT kind, sender FROM tax_document WHERE year = ? ORDER BY sender').all(year - 1) as { kind: DocumentKind; sender: string }[];
  const missingFromLastYear = last.filter((l) => !now.has(`${l.kind}|${norm(l.sender)}`));
  return { total: docs.length, perField, namesPerField, missingFromLastYear };
}
