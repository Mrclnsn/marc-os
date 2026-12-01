/* Perioden en labels voor Geld (Moneybird). Bruikbaar in server- en clientcode. */

export type FinView = "maand" | "kwartaal" | "jaar";
export const FIN_VIEWS: { key: FinView; label: string }[] = [
  { key: "maand", label: "Maand" },
  { key: "kwartaal", label: "Kwartaal" },
  { key: "jaar", label: "Jaar" },
];

/** Een periode: jaar plus maand (1–12), kwartaal (1–4) of niets bij een jaar. */
export type FinPeriod = { view: FinView; year: number; n: number };

export const FIN_GROUPS: Record<string, string> = {
  revenue: "Omzet",
  direct_costs: "Directe kosten",
  expenses: "Kosten",
  operating_expenses: "Kosten",
  other_income_expenses: "Overige baten en lasten",
};

const MONTHS = ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"];
const MONTHS_SHORT = ["jan", "feb", "mrt", "apr", "mei", "jun", "jul", "aug", "sep", "okt", "nov", "dec"];

export function periodOf(view: FinView, isoDate: string): FinPeriod {
  const year = Number(isoDate.slice(0, 4));
  const month = Number(isoDate.slice(5, 7));
  return { view, year, n: view === "maand" ? month : view === "kwartaal" ? Math.ceil(month / 3) : 1 };
}

export function shiftPeriod(p: FinPeriod, by: number): FinPeriod {
  if (p.view === "jaar") return { ...p, year: p.year + by };
  const per = p.view === "maand" ? 12 : 4;
  const idx = p.year * per + (p.n - 1) + by;
  return { view: p.view, year: Math.floor(idx / per), n: (idx % per) + 1 };
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Maanden (YYYY-MM) van een periode. */
export function monthsOf(p: FinPeriod): string[] {
  if (p.view === "maand") return [`${p.year}-${pad(p.n)}`];
  const first = p.view === "kwartaal" ? (p.n - 1) * 3 + 1 : 1;
  const count = p.view === "kwartaal" ? 3 : 12;
  return Array.from({ length: count }, (_, i) => `${p.year}-${pad(first + i)}`);
}

/** Eerste dag van de periode (voor in de link). */
export function periodStart(p: FinPeriod): string {
  return `${monthsOf(p)[0]}-01`;
}

export function periodLabel(p: FinPeriod, short = false): string {
  if (p.view === "jaar") return String(p.year);
  if (p.view === "kwartaal") return short ? `K${p.n} '${String(p.year).slice(2)}` : `${p.n}e kwartaal ${p.year}`;
  return short ? `${MONTHS_SHORT[p.n - 1]} '${String(p.year).slice(2)}` : `${MONTHS[p.n - 1]} ${p.year}`;
}

export const monthLabel = (month: string) => MONTHS_SHORT[Number(month.slice(5, 7)) - 1] ?? month;

/** Verschil in procenten, of null als er niets te vergelijken is. */
export function pctChange(now: number, before: number): number | null {
  if (!before) return null;
  return Math.round(((now - before) / Math.abs(before)) * 100);
}
