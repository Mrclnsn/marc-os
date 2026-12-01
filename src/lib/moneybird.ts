import "server-only";
import { and, asc, eq, gte, inArray, lte } from "drizzle-orm";
import { db } from "@/db";
import { moneybirdMonths, settings, type MoneybirdLine, type MoneybirdMonth } from "@/db/schema";
import { today } from "./dates";
import { FIN_GROUPS, monthsOf, periodOf, shiftPeriod, type FinPeriod, type FinView } from "./moneybird-shared";

export * from "./moneybird-shared";

/*
 * Moneybird (1 december): omzet, kosten en winst van MLC, alleen lezen.
 * - Sleutel: MONEYBIRD_TOKEN in .env (persoonlijke API-sleutel, alleen leesrechten nodig).
 *   Heeft de sleutel toegang tot meer administraties, dan MONEYBIRD_ADMINISTRATION_ID op die van MLC.
 * - Per maand de winst-en-verliesrekening (reports/profit_loss), bewaard in moneybird_months.
 * - Bijwerken: lopende en vorige maand na 3 uur, de rest van dit en vorig jaar na 7 dagen, oudere maanden één keer.
 * - Moneybird staat 50 rapportverzoeken per 5 minuten toe; één ronde doet er hooguit MAX_PER_RUN.
 * Logica overgenomen uit het Huishoudboekje (backend/src/ib/moneybird.ts).
 */

const API = () => (process.env.MONEYBIRD_API || "https://moneybird.com/api/v2").replace(/\/$/, "");
const token = () => process.env.MONEYBIRD_TOKEN?.trim() || null;
const MAX_PER_RUN = 30;
const HOUR = 3600_000;

export function moneybirdConfigured(): boolean {
  return token() !== null;
}

export class MoneybirdError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function call<T>(path: string, query: Record<string, string> = {}): Promise<T> {
  const t = token();
  if (!t) throw new MoneybirdError(409, "Moneybird is niet ingesteld: zet MONEYBIRD_TOKEN in .env.");
  const qs = new URLSearchParams(query).toString();
  const res = await fetch(`${API()}${path}${qs ? `?${qs}` : ""}`, {
    headers: { Authorization: `Bearer ${t}`, Accept: "application/json" },
    signal: AbortSignal.timeout(30_000),
    cache: "no-store",
  });
  if (res.status === 401) throw new MoneybirdError(401, "Moneybird weigert de sleutel (verlopen of ingetrokken?).");
  if (res.status === 403) throw new MoneybirdError(403, "De Moneybird-sleutel mist de rechten voor rapportages.");
  if (res.status === 429) throw new MoneybirdError(429, "Moneybird: te veel verzoeken, het gaat over een paar minuten verder.");
  if (res.status === 404) throw new MoneybirdError(404, "Moneybird: niet gevonden.");
  if (!res.ok) throw new MoneybirdError(502, `Moneybird gaf ${res.status}.`);
  return (await res.json()) as T;
}

/** Bedrag uit Moneybird ("1234.5", "-12.345") naar centen, afgerond. */
export function toCents(v: string | number | null | undefined): number {
  if (v == null || v === "") return 0;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

/* ---------------- Status ---------------- */

export type MoneybirdState = {
  administration: { id: string; name: string } | null;
  lastSync: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
};

const STATE_KEY = "moneybird";

export async function moneybirdState(): Promise<MoneybirdState> {
  const [row] = await db.select().from(settings).where(eq(settings.key, STATE_KEY));
  return { administration: null, lastSync: null, lastError: null, lastErrorAt: null, ...((row?.value as Partial<MoneybirdState>) ?? {}) };
}

async function saveState(patch: Partial<MoneybirdState>) {
  const value = { ...(await moneybirdState()), ...patch };
  await db.insert(settings).values({ key: STATE_KEY, value }).onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: new Date() } });
}

async function administration(): Promise<{ id: string; name: string }> {
  const list = await call<{ id: string | number; name: string }[]>("/administrations.json");
  const want = process.env.MONEYBIRD_ADMINISTRATION_ID?.trim();
  if (!want && list.length > 1) {
    // Meer administraties (bijv. van klanten): nooit gokken welke van MLC is
    throw new MoneybirdError(409, `De sleutel geeft toegang tot ${list.length} administraties: ${list.map((a) => `${a.name} (${a.id})`).join(", ")}. Zet MONEYBIRD_ADMINISTRATION_ID in .env op die van MLC.`);
  }
  const adm = want ? list.find((a) => String(a.id) === want) : list[0];
  if (!adm) throw new MoneybirdError(404, want ? `Administratie ${want} niet gevonden in Moneybird.` : "Geen administratie gevonden in Moneybird.");
  return { id: String(adm.id), name: adm.name };
}

/* ---------------- Ophalen ---------------- */

type Pl = Record<string, unknown> & { total_revenue?: string; total_expenses?: string; net_profit?: string };

/** Winst-en-verlies van één maand uit het Moneybird-rapport. Kosten = omzet min winst (incl. directe kosten en overige lasten). */
export function parseProfitLoss(pl: Pl, names: Map<string, string>): Pick<MoneybirdMonth, "revenueCents" | "expensesCents" | "profitCents" | "lines"> {
  const lines: MoneybirdLine[] = [];
  for (const [key, val] of Object.entries(pl)) {
    const m = /^(.*)_by_ledger_account$/.exec(key);
    const list = (val as { ledger_accounts?: { ledger_account_id: string | number; value: string }[] } | null)?.ledger_accounts;
    if (!m || !Array.isArray(list)) continue;
    for (const l of list) {
      const cents = toCents(l.value);
      if (cents === 0) continue;
      const id = String(l.ledger_account_id);
      lines.push({ group: m[1]!, ledgerId: id, name: names.get(id) ?? `Grootboek ${id}`, cents });
    }
  }
  const revenue = toCents(pl.total_revenue);
  const profit = pl.net_profit !== undefined ? toCents(pl.net_profit) : revenue - toCents(pl.total_expenses);
  return { revenueCents: revenue, profitCents: profit, expensesCents: revenue - profit, lines };
}

const ym = (month: string) => month.replace("-", "");

let running: Promise<SyncResult> | null = null;
export type SyncResult = { fetched: number; remaining: number; error: string | null };

/** Haal maanden op uit Moneybird (hooguit MAX_PER_RUN, voorop eerst). Eén ronde tegelijk. */
export function syncMoneybird(months: string[]): Promise<SyncResult> {
  if (running) return running;
  running = (async () => {
    // In de volgorde van de aanroeper: wat voorop staat, gaat voor
    const todo = [...new Set(months)];
    const batch = todo.slice(0, MAX_PER_RUN);
    let fetched = 0;
    try {
      const adm = await administration();
      let names = new Map<string, string>();
      try {
        const accs = await call<{ id: string | number; name: string }[]>(`/${adm.id}/ledger_accounts.json`);
        names = new Map(accs.map((a) => [String(a.id), a.name]));
      } catch {
        // Namen zijn mooi meegenomen; de totalen werken ook zonder
      }
      for (const month of batch) {
        const pl = await call<Pl>(`/${adm.id}/reports/profit_loss.json`, { period: `${ym(month)}..${ym(month)}` });
        const row = { month, ...parseProfitLoss(pl, names), fetchedAt: new Date() };
        await db.insert(moneybirdMonths).values(row).onConflictDoUpdate({ target: moneybirdMonths.month, set: row });
        fetched++;
      }
      await saveState({ administration: adm, lastSync: new Date().toISOString(), lastError: null, lastErrorAt: null });
      return { fetched, remaining: todo.length - fetched, error: null };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await saveState({ lastError: msg, lastErrorAt: new Date().toISOString(), ...(fetched ? { lastSync: new Date().toISOString() } : {}) });
      return { fetched, remaining: todo.length - fetched, error: msg };
    } finally {
      running = null;
    }
  })();
  return running;
}

/** Welke van deze maanden opgehaald moeten worden (ontbreekt of verouderd). Toekomstige maanden nooit. */
export async function staleMonths(months: string[], now: Date = new Date()): Promise<string[]> {
  const cur = today().slice(0, 7);
  const want = [...new Set(months)].filter((m) => m <= cur);
  if (!want.length) return [];
  const rows = await db.select({ month: moneybirdMonths.month, fetchedAt: moneybirdMonths.fetchedAt }).from(moneybirdMonths).where(inArray(moneybirdMonths.month, want));
  const at = new Map(rows.map((r) => [r.month, r.fetchedAt.getTime()]));
  const prev = shiftMonth(cur, -1);
  const thisYear = Number(cur.slice(0, 4));
  return want.filter((m) => {
    const t = at.get(m);
    if (t == null) return true;
    const age = now.getTime() - t;
    if (m === cur || m === prev) return age > 3 * HOUR;
    if (Number(m.slice(0, 4)) >= thisYear - 1) return age > 7 * 24 * HOUR;
    return false;
  });
}

export function shiftMonth(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y!, m! - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/* ---------------- Lezen ---------------- */

export type FinTotals = { revenue: number; expenses: number; profit: number; months: number; missing: number };
export type FinOverview = {
  view: FinView;
  period: FinPeriod;
  prev: FinPeriod;
  lastYear: FinPeriod;
  totals: FinTotals;
  prevTotals: FinTotals;
  lastYearTotals: FinTotals;
  /** Loopt de periode nog? Dan is lastYearToDate dezelfde maanden vorig jaar (eerlijker dan de hele periode). */
  running: boolean;
  lastYearToDate: FinTotals;
  /** Reeks voor de grafiek: dezelfde soort periode, oudste eerst, de gekozen periode laatst */
  series: { period: FinPeriod; totals: FinTotals }[];
  /** Per maand binnen de periode */
  months: { month: string; revenue: number; expenses: number; profit: number; known: boolean }[];
  revenueLines: { name: string; cents: number }[];
  costLines: { name: string; group: string; cents: number }[];
  state: MoneybirdState;
  configured: boolean;
};

function totalsOf(rows: Map<string, MoneybirdMonth>, months: string[]): FinTotals {
  const cur = today().slice(0, 7);
  const out: FinTotals = { revenue: 0, expenses: 0, profit: 0, months: 0, missing: 0 };
  for (const m of months) {
    if (m > cur) continue;
    const r = rows.get(m);
    if (!r) {
      out.missing++;
      continue;
    }
    out.revenue += r.revenueCents;
    out.expenses += r.expensesCents;
    out.profit += r.profitCents;
    out.months++;
  }
  return out;
}

const SERIES_LEN: Record<FinView, number> = { maand: 12, kwartaal: 8, jaar: 3 };

/** Alle maanden die een overzicht nodig heeft (voor het bijwerken). */
export function monthsNeeded(view: FinView, period: FinPeriod): string[] {
  const series = Array.from({ length: SERIES_LEN[view] }, (_, i) => shiftPeriod(period, i - SERIES_LEN[view] + 1));
  return [...series.flatMap(monthsOf), ...monthsOf(shiftPeriod(period, view === "maand" ? -12 : view === "kwartaal" ? -4 : -1))];
}

export async function finOverview(view: FinView, anchor: string = today()): Promise<FinOverview> {
  const period = periodOf(view, anchor);
  const prev = shiftPeriod(period, -1);
  const lastYear = shiftPeriod(period, view === "maand" ? -12 : view === "kwartaal" ? -4 : -1);
  const needed = monthsNeeded(view, period);
  const sorted = [...needed].sort();
  const [rows, state] = await Promise.all([
    db
      .select()
      .from(moneybirdMonths)
      .where(and(gte(moneybirdMonths.month, sorted[0]!), lte(moneybirdMonths.month, sorted.at(-1)!)))
      .orderBy(asc(moneybirdMonths.month)),
    moneybirdState(),
  ]);
  const byMonth = new Map(rows.map((r) => [r.month, r]));
  const series = Array.from({ length: SERIES_LEN[view] }, (_, i) => {
    const p = shiftPeriod(period, i - SERIES_LEN[view] + 1);
    return { period: p, totals: totalsOf(byMonth, monthsOf(p)) };
  });
  const cur = today().slice(0, 7);
  const running = monthsOf(period).at(-1)! >= cur;
  const months = monthsOf(period).map((m) => {
    const r = byMonth.get(m);
    return { month: m, revenue: r?.revenueCents ?? 0, expenses: r?.expensesCents ?? 0, profit: r?.profitCents ?? 0, known: !!r && m <= cur };
  });
  // Grootboekregels van de periode opgeteld
  const rev = new Map<string, number>();
  const cost = new Map<string, { group: string; cents: number }>();
  for (const m of monthsOf(period)) {
    for (const l of byMonth.get(m)?.lines ?? []) {
      if (l.group === "revenue") rev.set(l.name, (rev.get(l.name) ?? 0) + l.cents);
      else {
        const c = cost.get(l.name) ?? { group: l.group, cents: 0 };
        c.cents += l.cents;
        cost.set(l.name, c);
      }
    }
  }
  return {
    view,
    period,
    prev,
    lastYear,
    totals: totalsOf(byMonth, monthsOf(period)),
    prevTotals: totalsOf(byMonth, monthsOf(prev)),
    lastYearTotals: totalsOf(byMonth, monthsOf(lastYear)),
    running,
    lastYearToDate: totalsOf(byMonth, monthsOf(lastYear).slice(0, Math.max(1, monthsOf(period).filter((m) => m <= cur).length))),
    series,
    months,
    revenueLines: [...rev].map(([name, cents]) => ({ name, cents })).filter((x) => x.cents !== 0).sort((a, b) => b.cents - a.cents),
    costLines: [...cost]
      .map(([name, c]) => ({ name, group: FIN_GROUPS[c.group] ?? c.group, cents: c.cents }))
      .filter((x) => x.cents !== 0)
      .sort((a, b) => Math.abs(b.cents) - Math.abs(a.cents)),
    state,
    configured: moneybirdConfigured(),
  };
}

/** Som van omzet of winst (euro) over maanden die [from, to] raken. Voor doelen. */
export async function moneybirdSum(kind: "revenue" | "profit", from: string, to: string): Promise<number> {
  const rows = await db
    .select()
    .from(moneybirdMonths)
    .where(and(gte(moneybirdMonths.month, from.slice(0, 7)), lte(moneybirdMonths.month, to.slice(0, 7))));
  return rows.reduce((s, r) => s + (kind === "revenue" ? r.revenueCents : r.profitCents), 0) / 100;
}

/** Maanden die voor dit overzicht opgehaald moeten worden, belangrijkste eerst: de periode zelf, dan nieuw naar oud. */
export async function monthsToSync(view: FinView, anchor: string = today()): Promise<string[]> {
  if (!moneybirdConfigured()) return [];
  const period = periodOf(view, anchor);
  const stale = await staleMonths(monthsNeeded(view, period));
  const own = new Set(monthsOf(period));
  return [...stale.filter((m) => own.has(m)).sort().reverse(), ...stale.filter((m) => !own.has(m)).sort().reverse()];
}
