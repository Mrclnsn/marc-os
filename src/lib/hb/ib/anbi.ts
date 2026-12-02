import ExcelJS from 'exceljs';
import type { AppContext } from '../context';
import { getSetting, setSetting, tx } from '../db/index';
import { decodeText, parseCsv } from '../import/parse';

/**
 * The ANBI register (Belastingdienst open data: every institution with ANBI status). Read in from the
 * downloaded file (CSV or Excel) with "ANBI-register inlezen" or `cli anbi-import <file>`; nothing is
 * looked up online per transaction. Used to recognize gifts and to warn about a gift to an
 * institution that is not an ANBI (not deductible).
 */

export class AnbiError extends Error {}

const LEGAL = /\b(stichting|stg|st|vereniging|ver|kerkgenootschap|genootschap|cooperatie|coöperatie|ua|u a|nv|bv|b v|n v|de|het)\b/g;

/** Lowercase, no accents or punctuation, without legal forms ("Stichting", "Vereniging") and articles. */
export function anbiKey(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(LEGAL, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

interface Row {
  name: string;
  rsin: string | null;
  place: string | null;
  start: string | null;
  end: string | null;
}

const toIso = (v: unknown): string | null => {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const s = String(v ?? '').trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/.exec(s);
  if (m) return `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`;
  m = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
};

/** Rows from a table with a header line: name, RSIN/fiscal number, place, start and end date. */
function rowsFrom(table: unknown[][]): Row[] {
  const headerIndex = table.findIndex((r) => r.some((c) => /naam/i.test(String(c ?? ''))));
  if (headerIndex < 0) throw new AnbiError('Geen kolom met de naam van de instelling gevonden. Gebruik het open-databestand van de Belastingdienst.');
  const h = table[headerIndex]!.map((c) => String(c ?? '').trim().toLowerCase());
  const col = (...res: RegExp[]) => {
    for (const re of res) {
      const i = h.findIndex((x) => re.test(x));
      if (i >= 0) return i;
    }
    return -1;
  };
  const cName = col(/^(statutaire )?naam$/, /statutaire naam/, /naam/);
  const cRsin = col(/rsin/, /fiscaal/, /^fi.?nr/);
  const cPlace = col(/plaats/, /vestiging/);
  const cStart = col(/ingang/, /begin/, /start/, /vanaf/);
  const cEnd = col(/eind/, /intrek/, /tot/);
  const out: Row[] = [];
  for (const r of table.slice(headerIndex + 1)) {
    const name = String(r[cName] ?? '').trim();
    if (!name) continue;
    out.push({
      name,
      rsin: cRsin >= 0 ? String(r[cRsin] ?? '').replace(/\D/g, '') || null : null,
      place: cPlace >= 0 ? String(r[cPlace] ?? '').trim() || null : null,
      start: cStart >= 0 ? toIso(r[cStart]) : null,
      end: cEnd >= 0 ? toIso(r[cEnd]) : null,
    });
  }
  return out;
}

export async function readAnbiFile(filename: string, body: Buffer): Promise<Row[]> {
  if (/\.xlsx$/i.test(filename) || (body[0] === 0x50 && body[1] === 0x4b)) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(body as unknown as ArrayBuffer);
    const ws = wb.worksheets[0];
    if (!ws) throw new AnbiError('Leeg Excel-bestand.');
    const table: unknown[][] = [];
    ws.eachRow((row) => table.push((row.values as unknown[]).slice(1).map((v) => (v && typeof v === 'object' && 'text' in (v as object) ? (v as { text: string }).text : v))));
    return rowsFrom(table);
  }
  const text = decodeText(body);
  const sep = [';', ',', '\t', '|'].map((s) => ({ s, n: text.split('\n', 3).join('\n').split(s).length })).sort((a, b) => b.n - a.n)[0]!.s;
  return rowsFrom(parseCsv(text, sep));
}

export async function importAnbi(ctx: AppContext, filename: string, body: Buffer): Promise<{ count: number }> {
  const rows = await readAnbiFile(filename, body);
  if (rows.length < 10) throw new AnbiError(`Maar ${rows.length} instellingen gevonden; dit lijkt niet het ANBI-register.`);
  await tx(ctx.db, async () => {
    await ctx.db.prepare('DELETE FROM anbi').run();
    const ins = await ctx.db.prepare('INSERT INTO anbi (name, name_key, rsin, place, start_date, end_date) VALUES (?, ?, ?, ?, ?, ?)');
    for (const r of rows) {
      const key = anbiKey(r.name);
      if (key) await ins.run(r.name, key, r.rsin, r.place, r.start, r.end);
    }
    await setSetting(ctx.db, 'anbi_imported', JSON.stringify({ at: ctx.now().toISOString(), filename, count: rows.length }));
  });
  cache = null;
  return { count: rows.length };
}

export async function anbiStatus(ctx: AppContext): Promise<{ count: number; at: string | null; filename: string | null }> {
  const raw = await getSetting(ctx.db, 'anbi_imported');
  const v = raw ? (JSON.parse(raw) as { at: string; filename: string; count: number }) : null;
  return { count: v?.count ?? 0, at: v?.at ?? null, filename: v?.filename ?? null };
}

export interface AnbiHit {
  name: string;
  rsin: string | null;
  place: string | null;
  /** The status covered (part of) the year asked for. */
  active: boolean;
}

interface Entry {
  name: string;
  key: string;
  rsin: string | null;
  place: string | null;
  start: string | null;
  end: string | null;
}

let cache: { entries: Map<string, Entry[]>; byToken: Map<string, Entry[]> } | null = null;

export type AnbiIndex = { entries: Map<string, Entry[]>; byToken: Map<string, Entry[]> };

export async function anbiIndex(ctx: AppContext): Promise<AnbiIndex> {
  return load(ctx);
}

async function load(ctx: AppContext) {
  if (cache) return cache;
  const entries = new Map<string, Entry[]>();
  const byToken = new Map<string, Entry[]>();
  for (const r of await ctx.db.prepare('SELECT name, name_key AS key, rsin, place, start_date AS start, end_date AS end FROM anbi').all() as unknown as Entry[]) {
    entries.set(r.key, [...(entries.get(r.key) ?? []), r]);
    const t = r.key.split(' ')[0]!;
    byToken.set(t, [...(byToken.get(t) ?? []), r]);
  }
  cache = { entries, byToken };
  return cache;
}

/** For tests (the cache is per process). */
export const resetAnbiCache = () => {
  cache = null;
};

/**
 * The ANBI a counterparty name belongs to: the same normalized name, or a register name of at least
 * two words (or ten letters) inside the counterparty ("Stichting KWF Kankerbestrijding Amsterdam").
 */
export async function findAnbi(ctx: AppContext, counterparty: string | null | undefined, year: number): Promise<AnbiHit | null> {
  return findAnbiIn(await load(ctx), counterparty, year);
}

/** Zelfde als findAnbi, op een al geladen register (synchroon, voor de herkenning per boeking). */
export function findAnbiIn(idx: AnbiIndex, counterparty: string | null | undefined, year: number): AnbiHit | null {
  if (!counterparty) return null;
  const { entries, byToken } = idx;
  if (!entries.size) return null;
  const key = anbiKey(counterparty);
  if (!key) return null;
  let hits = entries.get(key) ?? [];
  if (!hits.length) {
    const padded = ` ${key} `;
    for (const t of new Set(key.split(' '))) {
      for (const e of byToken.get(t) ?? []) {
        if ((e.key.includes(' ') || e.key.length >= 10) && padded.includes(` ${e.key} `)) hits = [...hits, e];
      }
    }
    // The longest register name wins (most specific).
    hits.sort((a, b) => b.key.length - a.key.length);
  }
  const e = hits[0];
  if (!e) return null;
  const yStart = `${year}-01-01`;
  const yEnd = `${year}-12-31`;
  const active = hits.some((h) => (!h.start || h.start <= yEnd) && (!h.end || h.end >= yStart));
  return { name: e.name, rsin: e.rsin, place: e.place, active };
}

export const anbiLoaded = async (ctx: AppContext) => (await load(ctx)).entries.size > 0;
