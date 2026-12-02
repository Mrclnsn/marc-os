import { existsSync, readFileSync } from 'node:fs';
import type { AppContext } from '../context';
import { toCents } from '../money';
import { addDocument, deleteDocument } from './documents';
import { getInputs, saveInputs } from './service';

/**
 * Moneybird (the business administration of the own company): the profit-and-loss report and the
 * hours of a year, for the winst uit onderneming and the urencriterium. Read only, with a personal API
 * token in secrets/moneybird.token. The figures are a proposal: Marc takes them over on the input page.
 * The report is also stored as a document of the tax year (onderbouwing).
 *
 * API: https://moneybird.com/api/v2/{administration_id}/… (Bearer token). Reports: 50 requests per
 * 5 minutes; everything else 150 per 5 minutes. Periods cover whole months (YYYYMM..YYYYMM).
 */

export class MoneybirdError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

function token(ctx: AppContext): string | null {
  // Marc OS: hetzelfde token als de module Geld zakelijk (MONEYBIRD_TOKEN in .env)
  const env = process.env.MONEYBIRD_TOKEN?.trim();
  if (env) return env;
  const f = ctx.config.MONEYBIRD_TOKEN_FILE;
  if (!existsSync(f)) return null;
  const t = readFileSync(f, 'utf8').trim();
  return t || null;
}

export function moneybirdConfigured(ctx: AppContext): boolean {
  return !ctx.demo && token(ctx) !== null;
}

async function call<T>(ctx: AppContext, path: string, query: Record<string, string> = {}): Promise<{ data: T; next: boolean }> {
  const t = token(ctx);
  if (!t) throw new MoneybirdError(409, 'Moneybird is niet ingesteld (secrets/moneybird.token ontbreekt).');
  const qs = new URLSearchParams(query).toString();
  const res = await fetch(`${ctx.config.MONEYBIRD_API}${path}${qs ? `?${qs}` : ''}`, {
    headers: { Authorization: `Bearer ${t}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(30_000),
  });
  if (res.status === 401) throw new MoneybirdError(401, 'Moneybird weigert het token (verlopen of ingetrokken?).');
  if (res.status === 403) throw new MoneybirdError(403, 'Het Moneybird-token mist de rechten hiervoor.');
  if (res.status === 429) throw new MoneybirdError(429, 'Moneybird: te veel verzoeken, probeer het over een paar minuten opnieuw.');
  if (res.status === 404) throw new MoneybirdError(404, 'Moneybird: niet gevonden.');
  if (!res.ok) throw new MoneybirdError(502, `Moneybird gaf ${res.status}.`);
  const next = /rel="next"/.test(res.headers.get('link') ?? '');
  return { data: (await res.json()) as T, next };
}

export async function administration(ctx: AppContext): Promise<{ id: string; name: string }> {
  const list = (await call<{ id: string; name: string }[]>(ctx, '/administrations.json')).data;
  const want = ctx.config.MONEYBIRD_ADMINISTRATION_ID;
  if (!want && list.length > 1) {
    // Several administrations (e.g. clients): never guess which one is the own company.
    throw new MoneybirdError(409, `Het token geeft toegang tot ${list.length} administraties: ${list.map((a) => `${a.name} (${a.id})`).join(', ')}. Zet MONEYBIRD_ADMINISTRATION_ID in .env op die van je eigen onderneming.`);
  }
  const adm = want ? list.find((a) => String(a.id) === want) : list[0];
  if (!adm) throw new MoneybirdError(404, want ? `Administratie ${want} niet gevonden in Moneybird.` : 'Geen administratie gevonden in Moneybird.');
  return { id: String(adm.id), name: adm.name };
}

export interface MoneybirdYear {
  year: number;
  administration: { id: string; name: string };
  profitLoss: {
    revenue: number;
    expenses: number;
    grossProfit: number | null;
    operatingProfit: number | null;
    netProfit: number;
    lines: PlLine[];
  };
  /** All ledger accounts with their type and RGS code (for the Belastingdienst field overview). */
  ledgers: LedgerInfo[];
  /** Balance per ledger account at the start and end of the year, or null without rights. */
  balanceLedgers: { begin: BalanceLedger[]; end: BalanceLedger[]; totals?: { begin: { debit: number | null; credit: number | null }; end: { debit: number | null; credit: number | null } }; reading?: { begin: string; end: string } } | null;
  /** Balance sheet at the start (end of the previous year) and the end of the year, or null without rights. */
  balance: { begin: Balance; end: Balance } | null;
  /** Hours from the time registration, or null when not available (no entries or no rights). */
  hours: { total: number; entries: number } | null;
  /** Fixed assets with movements in the year (assets report), or null without rights. */
  assets: AssetLine[] | null;
  /** Debit and credit of the privé ledger accounts over the year (general ledger), or null without rights. */
  priveMovements: PriveMovement[] | null;
}

/** Year totals of one privé ledger account (cents): debit = taken out, credit = put in. */
export interface PriveMovement {
  ledgerId: string;
  name: string;
  debit: number;
  credit: number;
}

export type PriveRichting = 'onttrekking' | 'storting' | 'beide';

/**
 * Privé ledger accounts within the equity, with their direction. RGS first (BEivKapPro… privé-opnamen,
 * incl. privé-belastingen; BEivKapPrs… privé-stortingen), then the name ("Onttrekkingen Marc Lonsain",
 * "Privé stortingen", a general "Privé"). Never the capital itself (BEivKapOnd, "kapitaal") and never
 * accounts outside the equity such as "Btw privé gebruik" (Marc's administration, 25-10).
 */
export function priveLedgers(ledgers: LedgerInfo[]): { ledger: LedgerInfo; richting: PriveRichting }[] {
  const out: { ledger: LedgerInfo; richting: PriveRichting }[] = [];
  for (const l of ledgers) {
    if (l.type && l.type !== 'equity') continue;
    const rgs = l.rgs ?? '';
    if (rgs.startsWith('BEivKapOnd') || /kapitaal|ondernemingsvermogen/i.test(l.name)) continue;
    let richting: PriveRichting | null = null;
    if (rgs.startsWith('BEivKapPrs') || /storting/i.test(l.name)) richting = 'storting';
    else if (rgs.startsWith('BEivKapPro') || /onttrek|opname/i.test(l.name)) richting = 'onttrekking';
    else if (/priv[ée]/i.test(l.name)) richting = 'beide';
    if (richting) out.push({ ledger: l, richting });
  }
  return out;
}

export interface PlLine {
  group: string;
  name: string;
  cents: number;
  /** Missing in fetches from before the field overview (fetch again). */
  ledgerId?: string;
}

export interface LedgerInfo {
  id: string;
  name: string;
  /** Moneybird account_type: revenue, direct_costs, expenses, other_income_expenses, current_assets, … */
  type: string | null;
  /** RGS code of the taxonomy item (e.g. WOmzNooNdo), when set in Moneybird. */
  rgs: string | null;
  rgsName: string | null;
}

export interface BalanceLedger {
  ledgerId: string;
  /** Only for a line without a ledger account. */
  name?: string;
  /** Moneybird section key: non_current_assets, current_assets, equity, provisions, …, open_years. */
  section: string;
  side: 'debit' | 'credit';
  cents: number;
}

type BsItem = { ledger_account_id?: string | number | null; name?: string; value?: string | number; amount?: string | number; balance?: string | number; children?: BsItem[]; items?: BsItem[]; ledger_accounts?: BsItem[] };

const nodeValue = (it: BsItem) => toCents(String(it.value ?? it.amount ?? it.balance ?? '0'));
const nodeKids = (it: BsItem): BsItem[] => (Array.isArray(it.children) ? it.children : Array.isArray(it.items) ? it.items : Array.isArray(it.ledger_accounts) ? it.ledger_accounts : []);
/** A section is a list of items, or an object holding one ({ total, items }). */
function sectionItems(val: unknown): BsItem[] | null {
  if (Array.isArray(val)) return val as BsItem[];
  if (val && typeof val === 'object') {
    const kids = nodeKids(val as BsItem);
    if (kids.length) return kids;
  }
  return null;
}

/**
 * How a parent's value relates to its children differs per report: either it includes them
 * ("inclusief") or it is only its own booking ("eigen"). The totals Moneybird gives per side tell
 * which one it is: the reading whose sum matches the total wins (fetched 21-10 for Marc's 2025 the
 * inclusive reading gave EV € 7.377 instead of € 930,82).
 */
export function balanceReading(b: Bs): 'inclusief' | 'eigen' {
  const sums = { inclusief: 0, eigen: 0 };
  let total = 0;
  let haveTotal = false;
  for (const side of ['debit', 'credit'] as const) {
    const part = b[side] ?? {};
    if (part.total !== undefined) {
      haveTotal = true;
      total += Math.abs(toCents(String(part.total)));
    }
    const all = (items: BsItem[]): number => items.reduce((t, it) => t + nodeValue(it) + all(nodeKids(it)), 0);
    for (const [key, val] of Object.entries(part)) {
      if (key === 'total') continue;
      const items = sectionItems(val);
      if (!items) continue;
      sums.inclusief += Math.abs(items.reduce((t, it) => t + nodeValue(it), 0));
      sums.eigen += Math.abs(all(items));
    }
  }
  if (!haveTotal) return 'inclusief';
  return Math.abs(sums.eigen - total) < Math.abs(sums.inclusief - total) ? 'eigen' : 'inclusief';
}

/** Per ledger account: leaves as they are, a parent only with what is not in its children. */
export function balanceLedgers(b: Bs): BalanceLedger[] {
  const out: BalanceLedger[] = [];
  const reading = balanceReading(b);
  const walk = (items: BsItem[], section: string, side: 'debit' | 'credit') => {
    for (const it of items) {
      const value = nodeValue(it);
      const kids = nodeKids(it);
      const inKids = kids.reduce((t, k) => t + nodeValue(k), 0);
      if (kids.length) walk(kids, section, side);
      const own = kids.length && reading === 'inclusief' ? value - inKids : value;
      if (own === 0) continue;
      // A line without a ledger account (e.g. "Resultaat open boekjaren") still counts.
      const id = it.ledger_account_id != null ? String(it.ledger_account_id) : `${section}:${it.name ?? 'regel'}`;
      out.push({ ledgerId: id, section, side, cents: own, ...(it.ledger_account_id == null ? { name: it.name ?? BALANCE_SECTIONS[section] ?? section } : {}) });
    }
  };
  for (const side of ['debit', 'credit'] as const) {
    for (const [key, val] of Object.entries(b[side] ?? {})) {
      if (key === 'total') continue;
      const items = sectionItems(val);
      if (items) walk(items, key, side);
    }
  }
  return out;
}

/** Totals per side as Moneybird reports them, to check the reading. */
export function balanceTotals(b: Bs): { debit: number | null; credit: number | null } {
  const t = (x: unknown) => (x === undefined ? null : toCents(String(x)));
  return { debit: t(b.debit?.total), credit: t(b.credit?.total) };
}

export interface AssetLine {
  name: string;
  purchaseDate: string;
  purchaseValue: number;
  /** Invested in this year (cents). */
  investment: number;
  /** Disposed of in this year (cents). */
  divestment: number;
}

export interface Balance {
  /** Section totals, debit (assets) first, then credit (equity and liabilities). */
  sections: { side: 'debit' | 'credit'; name: string; cents: number }[];
  totalDebit: number;
  totalCredit: number;
}

const BALANCE_SECTIONS: Record<string, string> = {
  non_current_assets: 'Vaste activa',
  current_assets: 'Vlottende activa',
  equity: 'Eigen vermogen',
  provisions: 'Voorzieningen',
  non_current_liabilities: 'Langlopende schulden',
  current_liabilities: 'Kortlopende schulden',
  open_years: 'Resultaat open boekjaren',
};

export type Bs = { debit?: Record<string, unknown> & { total?: string }; credit?: Record<string, unknown> & { total?: string } };

function parseBalance(b: Bs): Balance {
  const sections: Balance['sections'] = [];
  const per = balanceLedgers(b);
  for (const side of ['debit', 'credit'] as const) {
    for (const key of Object.keys(b[side] ?? {})) {
      if (key === 'total' || !sectionItems((b[side] as Record<string, unknown>)[key])) continue;
      const cents = per.filter((x) => x.side === side && x.section === key).reduce((t, x) => t + x.cents, 0);
      sections.push({ side, name: BALANCE_SECTIONS[key] ?? key, cents });
    }
  }
  return { sections, totalDebit: toCents(String(b.debit?.total ?? '0')), totalCredit: toCents(String(b.credit?.total ?? '0')) };
}

const GROUP: Record<string, string> = {
  revenue: 'Omzet',
  direct_costs: 'Directe kosten',
  expenses: 'Kosten',
  other_income_expenses: 'Overige baten en lasten',
};

type Pl = Record<string, unknown> & {
  net_profit?: string;
  total_revenue?: string;
  total_expenses?: string;
  gross_profit?: string;
  operating_profit?: string;
};

export async function fetchYear(ctx: AppContext, year: number): Promise<MoneybirdYear> {
  const adm = await administration(ctx);
  const period = `${year}01..${year}12`;
  const pl = (await call<Pl>(ctx, `/${adm.id}/reports/profit_loss.json`, { period })).data;
  let names = new Map<string, string>();
  let ledgers: LedgerInfo[] = [];
  try {
    type Acc = { id: string | number; name: string; account_type?: string | null; taxonomy_item?: { code?: string | null; name?: string | null } | null };
    const accs = (await call<Acc[]>(ctx, `/${adm.id}/ledger_accounts.json`)).data;
    names = new Map(accs.map((a) => [String(a.id), a.name]));
    ledgers = accs.map((a) => ({ id: String(a.id), name: a.name, type: a.account_type ?? null, rgs: a.taxonomy_item?.code ?? null, rgsName: a.taxonomy_item?.name ?? null }));
  } catch {
    // Names are a nicety; the totals still work without them.
  }
  const lines: MoneybirdYear['profitLoss']['lines'] = [];
  for (const [key, val] of Object.entries(pl)) {
    const m = /^(.*)_by_ledger_account$/.exec(key);
    const list = (val as { ledger_accounts?: { ledger_account_id: string; value: string }[] } | null)?.ledger_accounts;
    if (!m || !Array.isArray(list)) continue;
    for (const l of list) lines.push({ group: GROUP[m[1]!] ?? m[1]!, name: names.get(String(l.ledger_account_id)) ?? `Grootboek ${l.ledger_account_id}`, cents: toCents(String(l.value)), ledgerId: String(l.ledger_account_id) });
  }
  const c = (v: string | undefined) => (v === undefined ? null : toCents(v));

  // Balance sheet: a snapshot at the end of the given period (needs the 'bank' scope).
  let balance: MoneybirdYear['balance'] = null;
  let perLedger: MoneybirdYear['balanceLedgers'] = null;
  try {
    const end = (await call<Bs>(ctx, `/${adm.id}/reports/balance_sheet.json`, { period: `${year}12..${year}12` })).data;
    const begin = (await call<Bs>(ctx, `/${adm.id}/reports/balance_sheet.json`, { period: `${year - 1}12..${year - 1}12` })).data;
    balance = { begin: parseBalance(begin), end: parseBalance(end) };
    perLedger = {
      begin: balanceLedgers(begin),
      end: balanceLedgers(end),
      totals: { begin: balanceTotals(begin), end: balanceTotals(end) },
      reading: { begin: balanceReading(begin), end: balanceReading(end) },
    };
  } catch (err) {
    if (!(err instanceof MoneybirdError) || (err.status !== 403 && err.status !== 404)) throw err;
  }

  // A general privé account (both directions on one account): debit and credit over the year from the
  // general ledger report. Accounts for one direction need no extra requests: their change on the
  // balance is the amount. The report covers one month per request (reports allow 50 per 5 minutes).
  let priveMovements: MoneybirdYear['priveMovements'] = null;
  const beide = priveLedgers(ledgers).filter((p) => p.richting === 'beide').map((p) => p.ledger);
  if (ledgers.length) {
    try {
      const sums = new Map(beide.map((l) => [l.id, { ledgerId: l.id, name: l.name, debit: 0, credit: 0 }]));
      type Sums = { ledger_accounts?: { ledger_account_id: string | number; value: string | number }[] } | null;
      type Gl = { debit_sums?: Sums; credit_sums?: Sums };
      for (let m = 1; m <= 12 && sums.size; m++) {
        const mm = `${year}${String(m).padStart(2, '0')}`;
        const gl = (await call<Gl>(ctx, `/${adm.id}/reports/general_ledger.json`, { period: `${mm}..${mm}` })).data;
        for (const [side, list] of [['debit', gl.debit_sums?.ledger_accounts], ['credit', gl.credit_sums?.ledger_accounts]] as const) {
          for (const l of list ?? []) {
            const s = sums.get(String(l.ledger_account_id));
            if (s) s[side] += Math.abs(toCents(String(l.value)));
          }
        }
      }
      priveMovements = [...sums.values()];
    } catch (err) {
      if (!(err instanceof MoneybirdError) || (err.status !== 403 && err.status !== 404)) throw err;
    }
  }

  // Fixed assets: purchases (KIA) and disposals in the year.
  let assets: MoneybirdYear['assets'] = null;
  try {
    const list = (await call<Record<string, string | null>[]>(ctx, `/${adm.id}/reports/assets.json`, { period })).data;
    assets = (Array.isArray(list) ? list : [])
      .map((a) => ({
        name: String(a.name ?? 'Activum'),
        purchaseDate: String(a.purchase_date ?? '').slice(0, 10),
        purchaseValue: toCents(String(a.purchase_value ?? '0')),
        investment: toCents(String(a.investment ?? '0')),
        divestment: toCents(String(a.divestment ?? '0')),
      }))
      .filter((a) => a.investment !== 0 || a.divestment !== 0 || a.purchaseDate.startsWith(String(year)));
  } catch (err) {
    if (!(err instanceof MoneybirdError) || (err.status !== 403 && err.status !== 404)) throw err;
  }

  let hours: MoneybirdYear['hours'] = null;
  try {
    let seconds = 0;
    let entries = 0;
    for (let page = 1; page <= 100; page++) {
      const r = await call<{ started_at: string; ended_at: string | null; paused_duration: number | null }[]>(ctx, `/${adm.id}/time_entries.json`, {
        filter: `period:${year}0101..${year}1231,state:all`,
        per_page: '100',
        page: String(page),
      });
      for (const t of r.data) {
        if (!t.ended_at) continue;
        const s = (new Date(t.ended_at).getTime() - new Date(t.started_at).getTime()) / 1000 - (t.paused_duration ?? 0);
        if (s > 0) seconds += s;
        entries++;
      }
      if (!r.next || r.data.length === 0) break;
    }
    if (entries > 0) hours = { total: Math.round(seconds / 360) / 10, entries };
  } catch (err) {
    if (!(err instanceof MoneybirdError) || (err.status !== 403 && err.status !== 404)) throw err;
  }

  return {
    year,
    administration: adm,
    profitLoss: {
      revenue: c(pl.total_revenue) ?? 0,
      expenses: c(pl.total_expenses) ?? 0,
      grossProfit: c(pl.gross_profit),
      operatingProfit: c(pl.operating_profit),
      netProfit: c(pl.net_profit) ?? 0,
      lines,
    },
    balance,
    balanceLedgers: perLedger,
    priveMovements,
    ledgers,
    hours,
    assets,
  };
}

const csvCell = (v: string) => (/[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const eur = (cents: number) => (cents / 100).toFixed(2).replace('.', ',');

/** The report as a CSV (semicolon, Dutch decimals) for the document store. */
export function profitLossCsv(y: MoneybirdYear, fetchedAt: Date): string {
  const rows = [
    ['Winst-en-verliesrekening', String(y.year), y.administration.name],
    ['Bron', 'Moneybird API', `opgehaald ${fetchedAt.toISOString().slice(0, 10)}`],
    [],
    ['Groep', 'Grootboekrekening', 'Bedrag'],
    ...y.profitLoss.lines.map((l) => [l.group, l.name, eur(l.cents)]),
    [],
    ['Totaal omzet', '', eur(y.profitLoss.revenue)],
    ['Totaal kosten', '', eur(y.profitLoss.expenses)],
    ['Nettowinst', '', eur(y.profitLoss.netProfit)],
  ];
  if (y.balance) {
    rows.push([], ['Balans', `1-1-${y.year}`, `31-12-${y.year}`]);
    const names = [...new Set([...y.balance.begin.sections, ...y.balance.end.sections].map((x) => `${x.side}|${x.name}`))];
    const val = (b: Balance, key: string) => b.sections.find((x) => `${x.side}|${x.name}` === key)?.cents ?? 0;
    for (const k of names) rows.push([k.split('|')[1]!, eur(val(y.balance.begin, k)), eur(val(y.balance.end, k))]);
    rows.push(['Totaal activa', eur(y.balance.begin.totalDebit), eur(y.balance.end.totalDebit)], ['Totaal passiva', eur(y.balance.begin.totalCredit), eur(y.balance.end.totalCredit)]);
  }
  return rows.map((r) => r.map((c) => csvCell(c)).join(';')).join('\n') + '\n';
}

/**
 * Fetches the year and stores the report (and the hours) as documents for the slots
 * onderneming:jaarcijfers and onderneming:uren. Returns the figures for the proposal.
 */
export async function importYearFromMoneybird(ctx: AppContext, year: number) {
  const y = await fetchYear(ctx, year);
  const now = ctx.now();
  const stored: string[] = [];
  // A new fetch replaces the previous Moneybird document of that slot (the figures may have changed).
  const store = async (filename: string, body: string, title: string, slot: string, fields: string[]) => {
    const old = await ctx.db.prepare(`SELECT id FROM tax_document WHERE year = ? AND slot = ? AND sender = 'Moneybird'`).all(year, slot) as { id: number }[];
    for (const o of old) await deleteDocument(ctx, o.id);
    await addDocument(ctx, year, filename, Buffer.from(body, 'utf8'), { kind: 'onderneming', sender: 'Moneybird', title, slot, fields });
    stored.push(filename);
  };
  await store(`moneybird-winst-verlies-${year}.csv`, profitLossCsv(y, now), `Winst-en-verliesrekening${y.balance ? ' en balans' : ''} ${year} (${y.administration.name})`, 'onderneming:jaarcijfers', ['inkomen.winst']);
  if (y.hours) {
    const csv = `Urenoverzicht;${year};${y.administration.name}\nBron;Moneybird API;opgehaald ${now.toISOString().slice(0, 10)}\nRegistraties;${y.hours.entries}\nUren;${String(y.hours.total).replace('.', ',')}\n`;
    await store(`moneybird-uren-${year}.csv`, csv, `Uren ${year} uit de urenregistratie`, 'onderneming:uren', ['inkomen.uren']);
  }
  await ctx.db
    .prepare(
      `INSERT INTO moneybird_year (year, fetched_at, administration, net_profit, hours, lines, assets, ledgers, balance_ledgers, prive_movements) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(year) DO UPDATE SET fetched_at = excluded.fetched_at, administration = excluded.administration,
         net_profit = excluded.net_profit, hours = excluded.hours, lines = excluded.lines, assets = excluded.assets,
         ledgers = excluded.ledgers, balance_ledgers = excluded.balance_ledgers, prive_movements = excluded.prive_movements`,
    )
    .run(year, now.toISOString(), y.administration.name, y.profitLoss.netProfit, y.hours?.total ?? null, JSON.stringify(y.profitLoss.lines), JSON.stringify(y.assets), JSON.stringify(y.ledgers), JSON.stringify(y.balanceLedgers), y.priveMovements ? JSON.stringify(y.priveMovements) : null);
  // Fill the input straight away (Marc can still change everything on Aanvullen).
  const message = await applyMoneybird(ctx, year);
  return { ...y, stored, voorstel: fiscalProposal(y.profitLoss.lines, y.assets ?? []), message };
}

/** Ledger accounts that look like gemengde kosten (80%-regeling) or non-deductible costs (boetes). */
const GEMENGD = /(representatie|relatiegeschenk|eten|drinken|lunch|diner|horeca|consumptie|borrel|congres|seminar|symposium|studiereis|beurs|kerstpakket|personeelsfeest|bedrijfsuitje)/i;
const BOETE = /(boete|bekeuring|naheffing)/i;
const COST_GROUPS = new Set(['Kosten', 'Directe kosten', 'Overige baten en lasten']);

const AUTO = /(auto|brandstof|benzine|diesel|laadkosten|lease|wegenbelasting|motorrijtuig|parkeer|tolkosten)/i;
const TELEFOON = /(telefoon|mobiel|internet|gsm)/i;
const THUIS = /(werkruimte|thuiskantoor|kantoor aan huis|werkkamer)/i;
/** Minimum per business asset for the KIA (excl. VAT). */
const KIA_MIN_ASSET = 45_000;

export interface FiscalProposal {
  gemengd: { cents: number; lines: { name: string; cents: number }[] };
  boetes: { name: string; cents: number }[];
  /** Investments that count for the KIA (≥ € 450 per asset), and the ones below that. */
  investeringen: { cents: number; items: { name: string; date: string; cents: number }[]; teKlein: { name: string; cents: number }[] };
  desinvesteringen: { name: string; cents: number }[];
  /** What the app cannot decide by itself: points to check, in Dutch. */
  signalen: string[];
}

const eu = (cents: number) => `€ ${(cents / 100).toLocaleString('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function fiscalProposal(lines: MoneybirdYear['profitLoss']['lines'], assets: AssetLine[] = []): FiscalProposal {
  const costs = lines.filter((l) => COST_GROUPS.has(l.group));
  // Costs are positive in "Kosten"/"Directe kosten" and negative in "Overige baten en lasten".
  const amount = (l: { group: string; cents: number }) => (l.group === 'Overige baten en lasten' ? -l.cents : l.cents);
  const gem = costs.filter((l) => GEMENGD.test(l.name) && amount(l) > 0).map((l) => ({ name: l.name, cents: amount(l) }));
  const boetes = costs.filter((l) => BOETE.test(l.name) && amount(l) > 0).map((l) => ({ name: l.name, cents: amount(l) }));
  const invested = assets.filter((a) => a.investment > 0);
  const kiaItems = invested.filter((a) => a.purchaseValue >= KIA_MIN_ASSET).map((a) => ({ name: a.name, date: a.purchaseDate, cents: a.investment }));
  const teKlein = invested.filter((a) => a.purchaseValue < KIA_MIN_ASSET).map((a) => ({ name: a.name, cents: a.investment }));
  const desinvesteringen = assets.filter((a) => a.divestment > 0).map((a) => ({ name: a.name, cents: a.divestment }));

  const signalen: string[] = [];
  const auto = costs.filter((l) => AUTO.test(l.name) && amount(l) > 0);
  const autoAssets = assets.filter((a) => /(auto|car|bestelbus|tesla|lease)/i.test(a.name));
  if (auto.length || autoAssets.length) {
    const what = [...auto.map((l) => `${l.name} ${eu(amount(l))}`), ...autoAssets.map((a) => `activum ${a.name}`)].join(', ');
    signalen.push(`Autokosten in de boekhouding (${what}). Is het een auto van de zaak met meer dan 500 privékilometers, vul dan de bijtelling in. Rijd je privé en declareer je kilometers, dan hoort er alleen € 0,23 per zakelijke km in.`);
  }
  const tel = costs.filter((l) => TELEFOON.test(l.name) && amount(l) > 0);
  if (tel.length) signalen.push(`Telefoon en internet (${tel.map((l) => `${l.name} ${eu(amount(l))}`).join(', ')}): gebruik je ze ook privé, tel dan het privédeel bij als correctie.`);
  const thuis = costs.filter((l) => THUIS.test(l.name) && amount(l) > 0);
  if (thuis.length) signalen.push(`Werkruimte thuis (${thuis.map((l) => l.name).join(', ')}): meestal niet aftrekbaar, behalve bij een zelfstandige werkruimte waar je het grootste deel van je inkomen verdient.`);
  if (desinvesteringen.length) {
    signalen.push(`Desinvestering (${desinvesteringen.map((d) => `${d.name} ${eu(d.cents)}`).join(', ')}): verkocht binnen 5 jaar na een investering met KIA? Dan volgt een desinvesteringsbijtelling (als correctie invullen).`);
  }
  if (teKlein.length) signalen.push(`Niet voor de KIA (minder dan € 450 per bedrijfsmiddel): ${teKlein.map((a) => a.name).join(', ')}.`);
  return { gemengd: { cents: gem.reduce((t, l) => t + l.cents, 0), lines: gem }, boetes, investeringen: { cents: kiaItems.reduce((t, a) => t + a.cents, 0), items: kiaItems, teKlein }, desinvesteringen, signalen };
}

const MB_PREFIX = 'Moneybird: ';

/**
 * Puts the last Moneybird fetch into the input: commercial profit, gemengde kosten, fines (as
 * corrections), KIA investments and hours. Leaves Marc's own corrections and the car alone.
 */
export async function applyMoneybird(ctx: AppContext, year: number): Promise<string> {
  const mb = await storedMoneybirdYear(ctx, year);
  if (!mb) return 'Haal eerst de cijfers op uit Moneybird.';
  const { inputs } = await getInputs(ctx, year);
  const o = inputs.onderneming;
  const v = mb.voorstel;
  const overige = [
    ...o.correcties.overige.filter((l) => !l.omschrijving.startsWith(MB_PREFIX)),
    ...v.boetes.map((b) => ({ omschrijving: `${MB_PREFIX}${b.name} (niet aftrekbaar)`, bedrag: b.cents / 100 })),
  ];
  await saveInputs(ctx, year, {
        ...inputs,
        onderneming: {
          ...o,
          uren: mb.hours !== null ? Math.round(mb.hours) : o.uren,
          correcties: {
            ...o.correcties,
            commercieleWinst: mb.netProfit / 100,
            gemengdeKosten: v.gemengd.cents / 100,
            investeringen: mb.assets === null ? o.correcties.investeringen : v.investeringen.cents / 100,
            overige,
          },
        },
      });
  const parts = ['nettowinst'];
  if (v.gemengd.cents) parts.push(`gemengde kosten (${v.gemengd.lines.length} grootboekrekening${v.gemengd.lines.length === 1 ? '' : 'en'})`);
  if (v.boetes.length) parts.push('boetes');
  if (v.investeringen.cents) parts.push(`investeringen (${v.investeringen.items.length})`);
  if (mb.hours !== null) parts.push('uren');
  return `Ingevuld uit Moneybird: ${parts.join(', ')}.${v.signalen.length ? ` ${v.signalen.length} punt${v.signalen.length === 1 ? '' : 'en'} om na te kijken.` : ''}`;
}

export interface StoredMoneybirdYear {
  fetchedAt: string;
  administration: string;
  netProfit: number;
  hours: number | null;
  lines: MoneybirdYear['profitLoss']['lines'];
  /** null when the token could not read the assets report. */
  assets: AssetLine[] | null;
  ledgers: LedgerInfo[];
  balanceLedgers: MoneybirdYear['balanceLedgers'];
  /** null: fetched without rights, or before the split was fetched (fetch again). */
  priveMovements: PriveMovement[] | null;
  voorstel: FiscalProposal;
}

export async function storedMoneybirdYear(ctx: AppContext, year: number): Promise<StoredMoneybirdYear | null> {
  const r = await ctx.db.prepare('SELECT * FROM moneybird_year WHERE year = ?').get(year) as
    | { fetched_at: string; administration: string; net_profit: number; hours: number | null; lines: string; assets: string; ledgers: string; balance_ledgers: string | null; prive_movements?: string | null }
    | undefined;
  if (!r) return null;
  const lines = JSON.parse(r.lines) as MoneybirdYear['profitLoss']['lines'];
  const assets = JSON.parse(r.assets || 'null') as AssetLine[] | null;
  const ledgers = JSON.parse(r.ledgers || '[]') as LedgerInfo[];
  const balanceLedgersStored = JSON.parse(r.balance_ledgers || 'null') as MoneybirdYear['balanceLedgers'];
  return { fetchedAt: r.fetched_at, administration: r.administration, netProfit: r.net_profit, hours: r.hours, lines, assets, ledgers, balanceLedgers: balanceLedgersStored, priveMovements: JSON.parse(r.prive_movements || 'null') as PriveMovement[] | null, voorstel: fiscalProposal(lines, assets ?? []) };
}
