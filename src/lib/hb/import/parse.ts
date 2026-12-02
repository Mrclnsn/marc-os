/**
 * Bank export files → transactions, for people (or periods) without an automatic bank link.
 * Supported: CAMT.053 (XML; every Dutch bank, includes balances), and the CSV/TXT exports of
 * Rabobank, ING, ABN AMRO (TAB) and Knab, plus a generic CSV with recognizable column headers.
 * Pure functions; nothing is stored here.
 */

export interface BankTx {
  date: string;
  /** Signed from the account's point of view: + money in, − money out. */
  cents: number;
  counterparty: string | null;
  counterpartyIban: string | null;
  description: string;
  /** Balance after this transaction, when the file says. */
  balanceAfter: number | null;
}

export interface BankStatement {
  iban: string | null;
  /** Account number without IBAN (ABN AMRO TAB export: 9 digits). */
  rekeningnummer: string | null;
  txs: BankTx[];
  /** Balance at the start of the first day in the file, when known. */
  opening: { date: string; cents: number } | null;
  /** Balance at the end of the last day, when known. */
  closing: { date: string; cents: number } | null;
}

export type BankFormat = 'camt053' | 'rabobank' | 'ing' | 'abnamro' | 'knab' | 'csv';

export interface ParsedBankFile {
  format: BankFormat;
  statements: BankStatement[];
  warnings: string[];
}

export class BankFileError extends Error {}

const IBAN = /^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/;
const normIban = (s: string | null | undefined) => {
  const v = (s ?? '').replace(/\s+/g, '').toUpperCase();
  return IBAN.test(v) ? v : null;
};
const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

/** "1.234,56" / "-12,50" / "+12,50" / "12.50" (dot decimal when there is no comma) → cents. */
export function parseAmount(raw: string): number | null {
  let s = raw.trim().replace(/[€\s]|EUR/g, '');
  if (!s) return null;
  let sign = 1;
  if (/^[+-]/.test(s)) {
    if (s[0] === '-') sign = -1;
    s = s.slice(1);
  }
  if (s.endsWith('-')) {
    sign = -1;
    s = s.slice(0, -1);
  }
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const [w, f = ''] = s.split('.');
  return sign * (Number(w) * 100 + Number(f.padEnd(2, '0')));
}

/** YYYY-MM-DD, YYYYMMDD, DD-MM-YYYY or DD/MM/YYYY → YYYY-MM-DD. */
export function parseDate(raw: string): string | null {
  const s = raw.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(s);
  if (m) return `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`;
  return null;
}

/** Text of a file: UTF-8, or Windows-1252/Latin-1 when it is not valid UTF-8 (older bank exports). */
export function decodeText(body: Buffer): string {
  const utf8 = body.toString('utf8');
  return (utf8.includes('�') ? body.toString('latin1') : utf8).replace(/^﻿/, '');
}

/** RFC 4180-ish CSV with a given separator: quotes, doubled quotes, newlines inside quotes. */
export function parseCsv(text: string, sep: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === sep) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

function sniffSeparator(text: string): string {
  const head = text.split(/\r?\n/).slice(0, 5).join('\n');
  return [';', ',', '\t'].map((s) => ({ s, n: head.split(s).length })).sort((a, b) => b.n - a.n)[0]!.s;
}

// --- CAMT.053 -------------------------------------------------------------------------------------

const decodeXml = (s: string) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, '&');

/** Blocks of a tag (namespace prefixes ignored), not nested in themselves. */
function blocks(xml: string, tag: string): string[] {
  const re = new RegExp(`<(?:\\w+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${tag}>`, 'g');
  return [...xml.matchAll(re)].map((m) => m[1]!);
}
const first = (xml: string | undefined, ...path: string[]): string | null => {
  let cur: string | undefined = xml;
  for (const t of path) {
    cur = cur === undefined ? undefined : blocks(cur, t)[0];
    if (cur === undefined) return null;
  }
  return cur === undefined ? null : decodeXml(cur.trim());
};

function camtAmount(block: string): number | null {
  const amt = first(block, 'Amt');
  const ind = first(block, 'CdtDbtInd');
  if (amt === null) return null;
  const cents = parseAmount(amt.replace(/<[^>]+>/g, ''));
  if (cents === null) return null;
  return ind === 'DBIT' ? -Math.abs(cents) : Math.abs(cents);
}

function parseCamt(xml: string): ParsedBankFile {
  const byAccount = new Map<string, BankStatement>();
  const warnings: string[] = [];
  for (const st of blocks(xml, 'Stmt')) {
    const iban = normIban(first(st, 'Acct', 'Id', 'IBAN'));
    const other = first(st, 'Acct', 'Id', 'Othr', 'Id');
    const key = iban ?? other ?? '?';
    const s = byAccount.get(key) ?? { iban, rekeningnummer: iban ? null : other, txs: [], opening: null, closing: null };
    byAccount.set(key, s);
    for (const bal of blocks(st, 'Bal')) {
      const code = first(bal, 'Tp', 'CdOrPrtry', 'Cd');
      const cents = camtAmount(bal);
      // <Dt><Dt>2025-01-01</Dt></Dt> (or <DtTm>): the same tag nested, so read the date directly.
      const date = /<(?:\w+:)?Dt>\s*<(?:\w+:)?Dt(?:Tm)?>\s*(\d{4}-\d{2}-\d{2})/.exec(bal)?.[1] ?? null;
      if (cents === null || !date) continue;
      if ((code === 'OPBD' || code === 'PRCD') && (!s.opening || date < s.opening.date)) s.opening = { date, cents };
      if (code === 'CLBD' && (!s.closing || date >= s.closing.date)) s.closing = { date, cents };
    }
    for (const e of blocks(st, 'Ntry')) {
      const cents = camtAmount(e.replace(/<(?:\w+:)?NtryDtls[\s\S]*$/, ''));
      const date = parseDate(first(e, 'BookgDt', 'Dt') ?? first(e, 'BookgDt', 'DtTm') ?? first(e, 'ValDt', 'Dt') ?? '');
      if (cents === null || !date) {
        warnings.push('Een boeking zonder bedrag of datum is overgeslagen.');
        continue;
      }
      const tx = first(e, 'NtryDtls', 'TxDtls') ?? '';
      const party = cents < 0 ? 'Cdtr' : 'Dbtr';
      const name = first(tx, 'RltdPties', party, 'Nm') ?? first(tx, 'RltdPties', party, 'Pty', 'Nm');
      const cpIban = normIban(first(tx, 'RltdPties', `${party}Acct`, 'Id', 'IBAN'));
      const ustrd = blocks(first(tx, 'RmtInf') ?? '', 'Ustrd').map((u) => decodeXml(u)).join(' ');
      const info = first(e, 'AddtlNtryInf') ?? '';
      s.txs.push({ date, cents, counterparty: clean(name) || null, counterpartyIban: cpIban, description: clean(ustrd || info) || clean(name) || '(geen omschrijving)', balanceAfter: null });
    }
  }
  if (byAccount.size === 0) throw new BankFileError('Geen rekeningafschrift (Stmt) gevonden in het CAMT-bestand.');
  return { format: 'camt053', statements: [...byAccount.values()], warnings: [...new Set(warnings)] };
}

// --- CSV profiles ---------------------------------------------------------------------------------

type Row = Record<string, string>;
const norm = (h: string) => h.trim().toLowerCase().replace(/\s+/g, ' ');

function toObjects(rows: string[][], headerIndex: number): Row[] {
  const header = rows[headerIndex]!.map(norm);
  return rows.slice(headerIndex + 1).map((r) => Object.fromEntries(header.map((h, i) => [h, (r[i] ?? '').trim()])));
}

function group(rows: { account: string; tx: BankTx }[]): BankStatement[] {
  const map = new Map<string, BankStatement>();
  for (const { account, tx } of rows) {
    const iban = normIban(account);
    const key = iban ?? account;
    const s = map.get(key) ?? { iban, rekeningnummer: iban ? null : account || null, txs: [], opening: null, closing: null };
    map.set(key, s);
    s.txs.push(tx);
  }
  // Balances from "saldo na transactie": the first transaction in the file's own order.
  for (const s of map.values()) {
    const withBal = s.txs.filter((t) => t.balanceAfter !== null);
    if (!withBal.length) continue;
    const ascending = s.txs[0]!.date <= s.txs[s.txs.length - 1]!.date;
    const firstTx = ascending ? withBal[0]! : withBal[withBal.length - 1]!;
    const lastTx = ascending ? withBal[withBal.length - 1]! : withBal[0]!;
    s.opening = { date: firstTx.date, cents: firstTx.balanceAfter! - firstTx.cents };
    s.closing = { date: lastTx.date, cents: lastTx.balanceAfter! };
  }
  return [...map.values()];
}

const pick = (r: Row, ...names: string[]) => {
  for (const n of names) if (r[n] !== undefined && r[n] !== '') return r[n]!;
  return '';
};

function rabobank(rows: Row[]): BankStatement[] {
  return group(
    rows.map((r) => {
      const desc = [pick(r, 'omschrijving-1'), pick(r, 'omschrijving-2'), pick(r, 'omschrijving-3')].filter(Boolean).join(' ');
      return {
        account: pick(r, 'iban/bban'),
        tx: {
          date: parseDate(pick(r, 'datum', 'rentedatum')) ?? '',
          cents: parseAmount(pick(r, 'bedrag')) ?? NaN,
          counterparty: clean(pick(r, 'naam tegenpartij', 'naam uiteindelijke partij')) || null,
          counterpartyIban: normIban(pick(r, 'tegenrekening iban/bban')),
          description: clean(desc) || clean(pick(r, 'naam tegenpartij')) || '(geen omschrijving)',
          balanceAfter: parseAmount(pick(r, 'saldo na trn')),
        },
      };
    }),
  );
}

function ing(rows: Row[]): BankStatement[] {
  return group(
    rows.map((r) => {
      const amount = parseAmount(pick(r, 'bedrag (eur)', 'bedrag'));
      const af = /^af$/i.test(pick(r, 'af bij'));
      return {
        account: pick(r, 'rekening'),
        tx: {
          date: parseDate(pick(r, 'datum')) ?? '',
          cents: amount === null ? NaN : af ? -Math.abs(amount) : Math.abs(amount),
          counterparty: clean(pick(r, 'naam / omschrijving')) || null,
          counterpartyIban: normIban(pick(r, 'tegenrekening')),
          description: clean(pick(r, 'mededelingen')) || clean(pick(r, 'naam / omschrijving')) || '(geen omschrijving)',
          balanceAfter: parseAmount(pick(r, 'saldo na mutatie')),
        },
      };
    }),
  );
}

function knab(rows: Row[]): BankStatement[] {
  return group(
    rows.map((r) => {
      const amount = parseAmount(pick(r, 'bedrag'));
      const debit = /^d/i.test(pick(r, 'creditdebet'));
      return {
        account: pick(r, 'rekeningnummer'),
        tx: {
          date: parseDate(pick(r, 'transactiedatum', 'boekdatum')) ?? '',
          cents: amount === null ? NaN : debit ? -Math.abs(amount) : Math.abs(amount),
          counterparty: clean(pick(r, 'tegenrekeninghouder')) || null,
          counterpartyIban: normIban(pick(r, 'tegenrekeningnummer')),
          description: clean(pick(r, 'omschrijving')) || clean(pick(r, 'tegenrekeninghouder')) || '(geen omschrijving)',
          balanceAfter: null,
        },
      };
    }),
  );
}

/** ABN AMRO TAB export: account, currency, date, start balance, end balance, value date, amount, description. */
function abnTab(rows: string[][]): BankStatement[] {
  const out = group(
    rows.map((c) => {
      const desc = c.slice(7).join(' ');
      const field = (k: string) => new RegExp(`/${k}/([^/]*)`).exec(desc)?.[1]?.trim() ?? null;
      const sepa = desc.includes('/TRTP/');
      const name = sepa ? field('NAME') : /^(BEA|GEA)/.test(desc) ? (/\d{2}[.:]\d{2}\s+(.+?),PAS/.exec(desc)?.[1] ?? null) : null;
      return {
        account: c[0]!.trim(),
        tx: {
          date: parseDate(c[2]!) ?? '',
          cents: parseAmount(c[6] ?? '') ?? NaN,
          counterparty: clean(name) || null,
          counterpartyIban: sepa ? normIban(field('IBAN')) : null,
          description: clean(sepa ? (field('REMI') ?? field('NAME') ?? desc) : desc) || '(geen omschrijving)',
          balanceAfter: parseAmount(c[4] ?? ''),
        },
      };
    }),
  );
  return out;
}

/** Any CSV with recognizable headers: date, amount (signed, or with a debit/credit column), name, IBAN, description. */
function generic(rows: Row[], headers: string[]): BankStatement[] {
  const find = (...res: RegExp[]) => headers.find((h) => res.some((re) => re.test(h)));
  const hDate = find(/^(transactie|boek|rente|valuta)?datum$/, /^date$/, /datum/);
  const hAmount = find(/^bedrag/, /^amount/, /bedrag/);
  const hSign = find(/af\s*\/?\s*bij|credit\s*\/?\s*debet|debet\s*\/?\s*credit|^d\/c$/);
  const hName = find(/naam tegen|tegenpartij|tegenrekeninghouder|^naam|counterparty|^name/);
  const hIban = find(/tegenrekening|iban tegen|counterparty iban/);
  const hDesc = find(/omschrijving|mededeling|description|^memo/);
  const hAccount = find(/^(eigen )?(rekening|iban)(nummer)?$/, /^iban\/bban$/, /^account/);
  const hBal = find(/saldo na|balance after|^saldo$/);
  if (!hDate || !hAmount) throw new BankFileError('Onbekend CSV-formaat: geen kolom met datum en bedrag gevonden.');
  return group(
    rows.map((r) => {
      let cents = parseAmount(r[hAmount] ?? '');
      if (cents !== null && hSign) {
        const sv = (r[hSign] ?? '').trim().toLowerCase();
        if (/^(af|d|debet|debit)/.test(sv)) cents = -Math.abs(cents);
        else if (/^(bij|c|credit)/.test(sv)) cents = Math.abs(cents);
      }
      return {
        account: hAccount ? (r[hAccount] ?? '') : '',
        tx: {
          date: parseDate(r[hDate] ?? '') ?? '',
          cents: cents ?? NaN,
          counterparty: hName ? clean(r[hName]) || null : null,
          counterpartyIban: hIban ? normIban(r[hIban]) : null,
          description: (hDesc ? clean(r[hDesc]) : '') || (hName ? clean(r[hName]) : '') || '(geen omschrijving)',
          balanceAfter: hBal ? parseAmount(r[hBal] ?? '') : null,
        },
      };
    }),
  );
}

function dropInvalid(statements: BankStatement[], warnings: string[]): BankStatement[] {
  let bad = 0;
  for (const s of statements) {
    const before = s.txs.length;
    s.txs = s.txs.filter((t) => t.date && Number.isFinite(t.cents));
    bad += before - s.txs.length;
  }
  if (bad) warnings.push(`${bad} regel(s) zonder geldige datum of bedrag overgeslagen.`);
  return statements.filter((s) => s.txs.length > 0 || s.opening);
}

export function parseBankFile(filename: string, body: Buffer): ParsedBankFile {
  const text = decodeText(body);
  const warnings: string[] = [];
  if (/^\s*<\?xml|<(\w+:)?Document[\s>]/.test(text.slice(0, 2000))) {
    if (!/camt\.05[23]/.test(text.slice(0, 4000)) && !/<(\w+:)?BkToCstmrStmt/.test(text)) throw new BankFileError('Dit XML-bestand is geen CAMT.053-rekeningafschrift.');
    const p = parseCamt(text);
    p.statements = dropInvalid(p.statements, p.warnings);
    return p;
  }
  const sep = sniffSeparator(text);
  const rows = parseCsv(text, sep);
  if (!rows.length) throw new BankFileError('Het bestand is leeg.');

  // ABN AMRO TAB: no header; currency in column 2 and a YYYYMMDD date in column 3.
  if (sep === '\t' && rows[0]!.length >= 8 && /^[A-Z]{3}$/.test(rows[0]![1]!.trim()) && /^\d{8}$/.test(rows[0]![2]!.trim())) {
    return { format: 'abnamro', statements: dropInvalid(abnTab(rows), warnings), warnings };
  }
  // Header row: the first row with a date-like and an amount-like column name (Knab has a title line first).
  const headerIndex = rows.findIndex((r) => r.some((c) => /datum|date/i.test(c)) && r.some((c) => /bedrag|amount/i.test(c)));
  if (headerIndex < 0) throw new BankFileError('Geen kopregel met datum en bedrag gevonden. Download een CSV (of CAMT.053) met kolomnamen.');
  const headers = rows[headerIndex]!.map(norm);
  const objs = toObjects(rows, headerIndex);
  let format: BankFormat;
  let statements: BankStatement[];
  if (headers.includes('iban/bban') && headers.includes('volgnr')) [format, statements] = ['rabobank', rabobank(objs)];
  else if (headers.includes('naam / omschrijving') && headers.includes('af bij')) [format, statements] = ['ing', ing(objs)];
  else if (headers.includes('creditdebet') && headers.includes('tegenrekeninghouder')) [format, statements] = ['knab', knab(objs)];
  else [format, statements] = ['csv', generic(objs, headers)];
  if (filename && !/\.(csv|txt|tab|xml)$/i.test(filename)) warnings.push('Onverwachte bestandsextensie; gelezen als tekstbestand.');
  return { format, statements: dropInvalid(statements, warnings), warnings };
}

export const FORMAT_LABEL: Record<BankFormat, string> = {
  camt053: 'CAMT.053',
  rabobank: 'Rabobank CSV',
  ing: 'ING CSV',
  abnamro: 'ABN AMRO TAB',
  knab: 'Knab CSV',
  csv: 'CSV',
};
