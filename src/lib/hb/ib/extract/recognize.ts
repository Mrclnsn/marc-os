import type { DocumentKind } from '../documents';
import { amountsIn, cellAmount, dateIn, found, type Found, IBAN_RE, labelAmount, nearestColumn, normIban, pairs, startsWithDate, yearsIn } from './parse';
import type { Line } from './text';

/**
 * Recognizers per kind of document. They work on the text lines only, with fixed patterns (no
 * language model). Every value carries the line it came from, so Marc can check it. A value that is
 * not found stays empty: the app never guesses.
 */

export interface BankAccountFound extends Bankrekening {
  iban: string | null;
  saldoBegin: Found | null;
  saldoEind: Found | null;
  rente: Found | null;
}

export interface ZorgRegel {
  datum: string | null;
  zorgverlener: string | null;
  omschrijving: string | null;
  gedeclareerd: number | null;
  vergoed: number | null;
  eigenRisico: number | null;
  eigenBijdrage: number | null;
  nietVergoed: number | null;
  /** "Afgewezen" or "Geen vergoeding" as the overview says it, when it does. */
  status?: string | null;
  /** Not reimbursed and not eigen risico or eigen bijdrage: possibly deductible. */
  voorstel: number;
  page: number;
  text: string;
}

export interface Bankrekening {
  iban: string | null;
  /** Account number without IBAN (e.g. a Knab savings account). */
  rekeningnummer?: string | null;
  /** Kind or name of the account on the statement ("Betaalrekening", "Rabo SpaarRekening"). */
  naam?: string | null;
}

export type ViaKey = 'loon' | 'loonheffing' | 'bank' | 'woz' | 'hypotheekrente' | 'dividendbelasting' | 'overig';

export type Recognized =
  | { type: 'bank'; accounts: BankAccountFound[] }
  | { type: 'loon'; werkgever: string | null; loon: Found | null; loonheffing: Found | null; loonZvw: Found | null; bijdrageZvw: Found | null; arbeidskorting: Found | null }
  | { type: 'belegging'; waardeBegin: Found | null; waardeEind: Found | null; dividend: Found | null; dividendbelasting: Found | null; bronbelasting: Found | null }
  | { type: 'zorg'; verzekeraar: string | null; kolommen: boolean; regels: ZorgRegel[]; eigenRisicoTotaal: Found | null; eigenBijdrageTotaal?: Found | null; uitbetaaldTotaal?: Found | null }
  | { type: 'factuur'; totaal: Found | null; datum: string | null }
  | { type: 'via'; posten: { key: ViaKey; label: string; section: string | null; cents: number; page: number; text: string }[] }
  | { type: 'onbekend' };

export interface Extraction {
  recognized: Recognized;
  /** Years mentioned in the document, most frequent first (warning when it is not the tax year). */
  years: number[];
  pairs: { label: string; cents: number; page: number }[];
  warnings: string[];
}

// --- helpers ----------------------------------------------------------------------------------------

const BEGIN = /(1|01)[\s\-/.]*(januari|jan\b|01[\s\-/.])/i;
const END = /31[\s\-/.]*(december|dec\b|12[\s\-/.])/i;

/**
 * Two-column tables: a header line naming 1 January and 31 December (in any order), and below it a
 * row whose label matches `row`. Returns the amounts under each header.
 */
function columns(lines: Line[], row: RegExp): { begin: Found | null; end: Found | null } {
  for (let i = 0; i < lines.length; i++) {
    const h = lines[i]!;
    const b = h.cells.find((c) => BEGIN.test(c.text));
    const e = h.cells.find((c) => END.test(c.text));
    if (!b || !e || b === e) continue;
    for (const l of lines.slice(i + 1, i + 40)) {
      if (l.page !== h.page || !row.test(l.cells[0]?.text ?? '')) continue;
      const amountCells = l.cells.filter((c) => cellAmount(c.text) !== null);
      if (amountCells.length < 2) continue;
      const cols = [b, e];
      let begin: Found | null = null;
      let end: Found | null = null;
      for (const c of amountCells) {
        const k = nearestColumn(c, cols);
        if (k === 0 && !begin) begin = found(l, cellAmount(c.text)!);
        if (k === 1 && !end) end = found(l, cellAmount(c.text)!);
      }
      if (begin || end) return { begin, end };
    }
  }
  return { begin: null, end: null };
}

// --- bank -----------------------------------------------------------------------------------------

const SALDO_BEGIN = [/begin\s*saldo|saldo\s*(begin|aanvang|start)/i, new RegExp(`(saldo|stand|tegoed)\\b[^\\n]{0,25}?${BEGIN.source}`, 'i')];
const SALDO_END = [/eind\s*saldo|saldo\s*(eind|einde)/i, new RegExp(`(saldo|stand|tegoed)\\b[^\\n]{0,25}?${END.source}`, 'i')];
const RENTE = /\b(ontvangen|uitgekeerde|bijgeschreven|vergoede|totaal|credit)?\s*rente\b(?!\s*(percentage|voet|%))/i;
const NOT_RENTE = /%|percentage|rentevoet|debetrente|rente\s*(op|per)\s*\d/i;

function first(lines: Line[], res: RegExp[], not?: RegExp): Found | null {
  for (const r of res) {
    const f = labelAmount(lines, r, not ? { not } : {});
    if (f) return f;
  }
  return null;
}

export function recognizeBank(lines: Line[]): Recognized {
  // Split the document per IBAN (a combined statement lists several accounts).
  const segments: { iban: string | null; nr?: string | null; lines: Line[] }[] = [];
  const seen = new Set<string>();
  for (const l of lines) {
    const ibans = [...l.text.matchAll(IBAN_RE)].map((m) => normIban(m[1]!));
    const nr = /rekeningnummer\s*:?\s+(\d{6,12})\b/i.exec(l.text)?.[1];
    const fresh = ibans.find((i) => !seen.has(i)) ?? (nr && !seen.has(nr) ? nr : undefined);
    if (fresh) {
      seen.add(fresh);
      segments.push({ iban: /^[A-Z]{2}\d{2}/.test(fresh) ? fresh : null, nr: /^\d+$/.test(fresh) ? fresh : null, lines: [l] } as (typeof segments)[number]);
    } else if (segments.length) segments[segments.length - 1]!.lines.push(l);
    else segments.push({ iban: null, lines: [l] });
  }
  const withIban = segments.filter((s) => s.iban || s.nr);
  // Text before the first IBAN belongs to the first account (heading, date).
  const head = segments[0] && !segments[0].iban && !segments[0].nr ? segments.shift()!.lines : [];
  const parts = withIban.length ? segments : [{ iban: null, lines: head }];
  if (withIban.length) parts[0]!.lines.unshift(...head);
  const accounts = parts.map((s) => {
    const cols = columns(s.lines, /saldo|stand|tegoed|^NL\d{2}/i);
    // Name of the account: after the IBAN on its line ("NL83 RABO ... EUR Rabo BasisRekening") or "Type rekening: ...".
    const firstLine = s.lines.find((l) => (s.iban && normIban(l.text).includes(s.iban)) || (s.nr && l.text.includes(s.nr)));
    const after = firstLine ? firstLine.text.replace(IBAN_RE, '').replace(/^.*rekeningnummer\s*:?\s*\d+/i, '').replace(/\bEUR\b/, '').replace(/^\W+/, '').trim() : '';
    const type = s.lines.map((l) => /type\s+rekening\s*:?\s*(.+)$/i.exec(l.text)?.[1]?.trim()).find(Boolean);
    return {
      iban: s.iban,
      rekeningnummer: s.nr ?? null,
      naam: type ?? (after && after.length <= 60 && !amountsIn(after).length ? after : null),
      saldoBegin: first(s.lines, SALDO_BEGIN) ?? cols.begin,
      saldoEind: first(s.lines, SALDO_END) ?? cols.end,
      rente: labelAmount(s.lines, RENTE, { not: NOT_RENTE }),
    };
  });
  return { type: 'bank', accounts: accounts.filter((a) => a.iban || a.rekeningnummer || a.saldoBegin || a.saldoEind || a.rente) };
}

// --- jaaropgave loon --------------------------------------------------------------------------------

export function recognizeLoon(lines: Line[]): Recognized {
  const loon = first(lines, [/fiscaal\s+loon/i, /loon\s+(voor\s+de\s+)?loon(belasting|heffing)(\s*\/\s*(premie\s+)?volksverzekeringen)?/i, /loon\s*lb\s*\/?\s*ph/i, /belastbaar\s+loon/i], /ingehouden|zvw|tabel/i);
  const loonheffing = first(lines, [/ingehouden\s+loon(heffing|belasting)/i, /^\s*loonheffing\b/i, /^\s*(ingehouden\s+)?loonbelasting\s*\/\s*premie/i, /^\s*ingehouden\s+(lb|loonbelasting)/i]);
  const loonZvw = labelAmount(lines, /loon\s+(voor\s+de\s+)?zvw/i);
  const bijdrageZvw = labelAmount(lines, /(ingehouden\s+)?(bijdrage|inhouding)\s+zvw/i);
  const arbeidskorting = labelAmount(lines, /(verrekende\s+)?arbeidskorting/i);
  let werkgever: string | null = null;
  for (const l of lines) {
    const m = /^\s*(naam\s+)?(werkgever|inhoudingsplichtige|uitkeringsinstantie)\s*:?\s*(.{2,80})$/i.exec(l.text);
    if (m && !amountsIn(m[3]!).length && !/nummer|adres/i.test(m[3]!)) {
      werkgever = m[3]!.replace(/\s{2,}.*/, '').trim();
      break;
    }
  }
  return { type: 'loon', werkgever, loon, loonheffing, loonZvw, bijdrageZvw, arbeidskorting };
}

// --- beleggingen ------------------------------------------------------------------------------------

export function recognizeBelegging(lines: Line[]): Recognized {
  const value = '(waarde|portefeuille|vermogen|totaal)';
  const cols = columns(lines, /totaal|portefeuille|waarde|vermogen/i);
  return {
    type: 'belegging',
    waardeBegin: first(lines, [/begin\s*waarde/i, new RegExp(`${value}[^\\n]{0,40}?${BEGIN.source}`, 'i')], /mutatie|resultaat/i) ?? cols.begin,
    waardeEind: first(lines, [/eind\s*waarde/i, new RegExp(`${value}[^\\n]{0,40}?${END.source}`, 'i')], /mutatie|resultaat/i) ?? cols.end,
    dividend: labelAmount(lines, /^\s*(totaal\s+)?(ontvangen\s+|bruto\s+)?dividend(en)?\b(?!\s*belasting)/i, { not: /dividendbelasting|bronbelasting/i }),
    dividendbelasting: labelAmount(lines, /(ingehouden\s+)?(nederlandse\s+)?dividendbelasting/i),
    bronbelasting: labelAmount(lines, /(buitenlandse\s+)?bronbelasting/i),
  };
}

// --- declaratieoverzicht zorgverzekeraar ------------------------------------------------------------

export const INSURERS = [
  'Zilveren Kruis', 'CZ', 'VGZ', 'Menzis', 'DSW', 'ONVZ', 'a.s.r.', 'Zorg en Zekerheid', 'ENO', 'Salland', 'FBTO', 'Interpolis', 'Ditzo', 'Univé', 'IZA', 'IZZ',
  'Stad Holland', 'Anderzorg', 'De Friesland', 'OHRA', 'Nationale-Nederlanden', 'inShared', 'Promovendum', 'ZEKUR', 'VvAA', 'Pro Life', 'National Academic',
];

type ZorgCol = 'datum' | 'zorgverlener' | 'omschrijving' | 'gedeclareerd' | 'vergoed' | 'eigenRisico' | 'eigenBijdrage' | 'nietVergoed' | 'status';
const COLS: [ZorgCol, RegExp][] = [
  ['status', /^status$/i],
  ['nietVergoed', /niet\s+vergoed|eigen\s+rekening|zelf\s+(te\s+)?betalen|door\s+u\s+te\s+betalen|eigen\s+kosten/i],
  ['eigenRisico', /eigen\s+risico/i],
  ['eigenBijdrage', /eigen\s+bijdrage/i],
  ['vergoed', /vergoed|uitbetaald|vergoeding|door\s+ons\s+betaald/i],
  ['gedeclareerd', /gedeclareerd|declaratiebedrag|ingediend\s+bedrag|notabedrag|bedrag\s+nota|totaal\s*bedrag|^bedrag$|kosten/i],
  ['datum', /datum/i],
  ['zorgverlener', /zorgverlener|behandelaar|zorgaanbieder|ingediend\s+door|apotheek|praktijk/i],
  ['omschrijving', /omschrijving|behandeling|zorgsoort|soort\s+zorg|prestatie/i],
];
const AMOUNT_COLS: ZorgCol[] = ['gedeclareerd', 'vergoed', 'eigenRisico', 'eigenBijdrage', 'nietVergoed'];

/**
 * Header cells can be spread over two or three text lines ("Eigen" above "risico"): combine the
 * text-only lines around a line into one, joining cells that start at about the same x.
 */
function combinedHeader(lines: Line[], i: number): Line {
  const l = lines[i]!;
  const near = lines.filter((o) => o.page === l.page && Math.abs(o.y - l.y) <= 8 && o.cells.every((c) => !amountsIn(c.text).length));
  if (!near.includes(l)) return l;
  const cells: Line['cells'] = [];
  for (const o of [...near].sort((a, b) => b.y - a.y)) {
    for (const c of o.cells) {
      const hit = cells.find((x) => Math.abs(x.x - c.x) <= 12);
      if (hit) {
        hit.text = `${hit.text} ${c.text}`;
        hit.x = Math.min(hit.x, c.x);
        hit.x2 = Math.max(hit.x2, c.x2);
      } else cells.push({ ...c });
    }
  }
  cells.sort((a, b) => a.x - b.x);
  return { ...l, cells, text: cells.map((c) => c.text).join('  ') };
}

function headerOf(l: Line): { col: ZorgCol; x: number; x2: number }[] | null {
  const hs: { col: ZorgCol; x: number; x2: number }[] = [];
  for (const c of l.cells) {
    if (amountsIn(c.text).length) return null;
    const hit = COLS.find(([, re]) => re.test(c.text));
    // An amount column once; text columns may repeat (both "Soort zorg" and "Omschrijving" are descriptions).
    if (hit && !(AMOUNT_COLS.includes(hit[0]) && hs.some((h) => h.col === hit[0]))) hs.push({ col: hit[0], x: c.x, x2: c.x2 });
  }
  return hs.filter((h) => AMOUNT_COLS.includes(h.col)).length >= 2 ? hs : null;
}

export function recognizeZorg(lines: Line[]): Recognized {
  const all = lines.map((l) => l.text).join('\n');
  const verzekeraar = INSURERS.find((n) => new RegExp(`(^|[^\\w])${n.replace(/[.]/g, '\\.')}([^\\w]|$)`).test(all)) ?? null;
  const regels: ZorgRegel[] = [];
  let header: { col: ZorgCol; x: number; x2: number }[] | null = null;
  let anyHeader = false;
  // Some overviews group lines per claim under "Gedeclareerd door <provider>".
  let provider: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    const by = l.cells.find((c) => /^gedeclareerd\s+door$/i.test(c.text));
    if (by) {
      const next = lines[i + 1];
      const v = next?.page === l.page ? next.cells.find((c) => Math.abs(c.x - by.x) <= 12) : undefined;
      provider = v && !amountsIn(v.text).length ? v.text : null;
      continue;
    }
    const h = headerOf(l) ?? (l.cells.some((c) => /datum/i.test(c.text)) ? headerOf(combinedHeader(lines, i)) : null);
    if (h) {
      header = h;
      anyHeader = true;
      continue;
    }
    if (!startsWithDate(l.cells[0]?.text ?? l.text) || /totaal/i.test(l.text)) continue;
    const amountCells = l.cells.filter((c) => cellAmount(c.text) !== null);
    if (!amountCells.length) continue;
    const r: ZorgRegel = { datum: dateIn(l.cells[0]!.text), zorgverlener: null, omschrijving: null, gedeclareerd: null, vergoed: null, eigenRisico: null, eigenBijdrage: null, nietVergoed: null, status: null, voorstel: 0, page: l.page, text: l.text.slice(0, 160) };
    const textCells = l.cells.slice(1).filter((c) => cellAmount(c.text) === null && !dateIn(c.text));
    if (header) {
      const amountCols = header.filter((x) => AMOUNT_COLS.includes(x.col));
      for (const c of amountCells) {
        const k = amountCols[nearestColumn(c, amountCols)]!.col as 'gedeclareerd';
        if (r[k] === null) r[k] = cellAmount(c.text);
      }
      const textCols = header.filter((x) => x.col === 'zorgverlener' || x.col === 'omschrijving' || x.col === 'status');
      for (const c of textCells) {
        // Text is left-aligned: it belongs to the last column header that starts at or before it.
        const left = textCols.filter((x) => x.x <= c.x + 6).sort((a, b) => b.x - a.x)[0];
        const k = left ? left.col : textCols.length ? textCols[nearestColumn(c, textCols)]!.col : r.zorgverlener ? 'omschrijving' : 'zorgverlener';
        if (k === 'status') {
          r.status = r.status ? `${r.status} ${c.text}` : c.text;
          continue;
        }
        if (c.text.trim()) r[k as 'zorgverlener'] = r[k as 'zorgverlener'] ? `${r[k as 'zorgverlener']} ${c.text}` : c.text;
      }
    } else {
      // No column headers: first amount is the claimed amount, the second the reimbursement.
      if (amountCells.length < 2) continue;
      r.gedeclareerd = cellAmount(amountCells[0]!.text);
      r.vergoed = cellAmount(amountCells[1]!.text);
      r.zorgverlener = textCells[0]?.text ?? null;
      r.omschrijving = textCells[1]?.text ?? null;
    }
    const own = (r.eigenRisico ?? 0) + (r.eigenBijdrage ?? 0);
    r.zorgverlener ??= provider;
    // Eigen risico and eigen bijdragen are never deductible. "Niet vergoed" usually includes them.
    r.voorstel = Math.max(0, (r.nietVergoed ?? (r.gedeclareerd !== null ? r.gedeclareerd - (r.vergoed ?? 0) : 0)) - own);
    regels.push(r);
  }
  // Totals: "Eigen risico  Eigen bijdrage  Uitbetaald" with the amounts on the line below (summary), or labelled.
  const totals = { eigenRisico: null as Found | null, eigenBijdrage: null as Found | null, uitbetaald: null as Found | null };
  for (let i = 0; i < lines.length - 1 && !totals.eigenRisico; i++) {
    const h = lines[i]!;
    if (h.cells.length < 2 || !h.cells.every((c) => /^(eigen\s+risico|eigen\s+bijdrage|uitbetaald|vergoed)$/i.test(c.text))) continue;
    const v = lines[i + 1]!;
    if (v.page !== h.page) continue;
    for (const c of v.cells) {
      const cents = cellAmount(c.text);
      if (cents === null) continue;
      const head = h.cells[nearestColumn(c, h.cells)]!.text.toLowerCase();
      const key = head.includes('risico') ? 'eigenRisico' : head.includes('bijdrage') ? 'eigenBijdrage' : 'uitbetaald';
      totals[key] ??= found(v, cents);
    }
  }
  return {
    type: 'zorg',
    verzekeraar,
    kolommen: anyHeader,
    regels,
    eigenRisicoTotaal: totals.eigenRisico ?? labelAmount(lines, /(verbruikt|totaal|gebruikt)\s+eigen\s+risico|eigen\s+risico\s+(verbruikt|totaal)/i),
    eigenBijdrageTotaal: totals.eigenBijdrage,
    uitbetaaldTotaal: totals.uitbetaald,
  };
}

// --- overzicht vooraf ingevulde gegevens (Belastingdienst) --------------------------------------------

const VIA_KEYS: [ViaKey, RegExp][] = [
  ['overig', /zvw|heffingskorting|arbeidskorting/i],
  ['loonheffing', /loonheffing|loonbelasting/i],
  ['dividendbelasting', /dividendbelasting/i],
  ['hypotheekrente', /hypotheekrente|rente\s+(eigen\s+woning|hypotheek)|betaalde\s+rente/i],
  ['woz', /woz/i],
  ['loon', /\bloon\b|uitkering|pensioen/i],
  ['bank', /saldo|banktegoed|bankrekening|spaarrekening|betaalrekening|rekeningnummer|\bNL\d{2}[A-Z]{4}/i],
];

export function recognizeVia(lines: Line[]): Recognized {
  const posten: Extract<Recognized, { type: 'via' }>['posten'] = [];
  let section: string | null = null;
  for (const l of lines) {
    const a = amountsIn(l.text);
    if (!a.length) {
      const t = l.text.trim();
      if (t.length >= 3 && t.length <= 60 && /[a-z]/i.test(t)) section = t;
      continue;
    }
    const label = l.text.slice(0, a[0]!.index).replace(/[€:]|EUR/g, '').replace(/\s+/g, ' ').trim();
    if (label.length < 2) continue;
    const ctx = `${section ?? ''} ${label}`;
    const key = (VIA_KEYS.find(([, re]) => re.test(label)) ?? VIA_KEYS.find(([, re]) => re.test(ctx)))?.[0] ?? 'overig';
    posten.push({ key, label: label.slice(0, 100), section, cents: a[a.length - 1]!.cents, page: l.page, text: l.text.slice(0, 160) });
  }
  return { type: 'via', posten };
}

// --- dispatch -----------------------------------------------------------------------------------------

export const isVia = (lines: Line[]) => lines.slice(0, 60).some((l) => /vooraf\s+ingevul/i.test(l.text));

/** An invoice for one payment (zorgfactuur): the total to pay, to compare with the bank. */
export function recognizeFactuur(lines: Line[]): Recognized {
  const totaal =
    labelAmount(lines, /(totaal\s*(te\s+betalen|bedrag|factuur|nota)?|te\s+betalen|nota\s*bedrag|factuurbedrag)\b/i, { not: /btw\s*\d|subtotaal/i, last: true }) ??
    labelAmount(lines, /totaal/i, { last: true });
  const datum = lines.map((l) => (/(factuur|nota|behandel)\s*datum|datum/i.test(l.text) ? dateIn(l.text) : null)).find(Boolean) ?? null;
  return { type: 'factuur', totaal, datum };
}

/** A counterparty that is a health insurer (premium or eigen risico: never deductible). */
export function isInsurer(name: string | null | undefined): boolean {
  if (!name) return false;
  if (/zorgverzeker|zorgverzekering|ziektekosten/i.test(name)) return true;
  return INSURERS.some((n) => new RegExp(`(^|[^\\w])${n.replace(/[.]/g, '\\.')}([^\\w]|$)`, n.length <= 4 ? '' : 'i').test(name));
}

export function recognize(kind: DocumentKind, lines: Line[], year: number, opts: { factuur?: boolean } = {}): Extraction {
  let recognized: Recognized;
  if (opts.factuur) recognized = recognizeFactuur(lines);
  else if (isVia(lines)) recognized = recognizeVia(lines);
  else if (kind === 'bank') recognized = recognizeBank(lines);
  else if (kind === 'loon') recognized = recognizeLoon(lines);
  else if (kind === 'belegging') recognized = recognizeBelegging(lines);
  else if (kind === 'zorg') recognized = recognizeZorg(lines);
  else recognized = { type: 'onbekend' };
  const years = yearsIn(lines);
  const warnings: string[] = [];
  if (years.length && !years.slice(0, 2).includes(year) && !years.includes(year + 1)) warnings.push(`Dit document lijkt over ${years[0]} te gaan, niet over ${year}.`);
  const empty =
    (recognized.type === 'bank' && !recognized.accounts.some((a) => a.saldoBegin || a.saldoEind)) ||
    (recognized.type === 'loon' && !recognized.loon && !recognized.loonheffing) ||
    (recognized.type === 'belegging' && !recognized.waardeBegin && !recognized.waardeEind && !recognized.dividend) ||
    (recognized.type === 'zorg' && recognized.regels.length === 0) ||
    (recognized.type === 'via' && recognized.posten.length === 0) ||
    (recognized.type === 'factuur' && !recognized.totaal);
  if (empty) warnings.push('De app herkende de bedragen niet. Vul ze zelf in; de gevonden bedragen staan hieronder.');
  return { recognized, years, pairs: pairs(lines), warnings };
}

