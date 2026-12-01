/**
 * Vaste lasten en documenten (1 december): labels en rekenwerk die ook in de browser gelden (zonder database).
 * Bedragen in centen, inclusief btw (zoals op de afschrijving). Datums als YYYY-MM-DD.
 */

export const CONTRACT_KINDS = {
  subscription: "Abonnement",
  insurance: "Verzekering",
  utility: "Energie, water en internet",
  housing: "Wonen",
  loan: "Lening",
  other: "Overig",
} as const;
export type ContractKind = keyof typeof CONTRACT_KINDS;

export const CONTRACT_PERIODS = {
  week: "per week",
  month: "per maand",
  quarter: "per kwartaal",
  year: "per jaar",
} as const;
export type ContractPeriod = keyof typeof CONTRACT_PERIODS;

export const CONTRACT_STATUS = { active: "Loopt", cancelled: "Opgezegd", ended: "Gestopt" } as const;
export type ContractStatus = keyof typeof CONTRACT_STATUS;

export const DOC_KINDS = {
  warranty: "Aankoop met garantie",
  receipt: "Bon of factuur",
  policy: "Polis",
  manual: "Handleiding",
  identity: "Paspoort, ID of rijbewijs",
  contract: "Contract",
  other: "Overig",
} as const;
export type DocKind = keyof typeof DOC_KINDS;

const MONTHS_IN: Record<ContractPeriod, number> = { week: 12 / 52, month: 1, quarter: 3, year: 12 };

/** Bedrag omgerekend naar per maand (centen, afgerond). */
export function monthlyCents(amountCents: number, period: string): number {
  return Math.round(amountCents / (MONTHS_IN[period as ContractPeriod] ?? 1));
}

const fromIso = (s: string) => new Date(`${s}T00:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);

export function addDays(s: string, n: number): string {
  const d = fromIso(s);
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
}

/** Maanden erbij; 31 januari + 1 maand = 28 (of 29) februari. */
export function addMonths(s: string, n: number): string {
  const [y, m, d] = s.split("-").map(Number) as [number, number, number];
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

export function daysUntil(from: string, to: string): number {
  return Math.round((fromIso(to).getTime() - fromIso(from).getTime()) / 86400000);
}

/** Eerstvolgende afschrijving vanaf vandaag (vandaag telt mee), door de datum met de periode op te schuiven. */
export function nextPayment(nextDate: string | null, period: string, today: string): string | null {
  if (!nextDate) return null;
  let d = nextDate;
  for (let i = 0; d < today && i < 2000; i++) d = period === "week" ? addDays(d, 7) : addMonths(d, period === "year" ? 12 : period === "quarter" ? 3 : 1);
  return d;
}

export type TermInput = { endDate: string | null; noticeDays: number; autoRenew: boolean; renewMonths: number; status: string };

/**
 * Wanneer moet Marc uiterlijk opzeggen, en tot wanneer loopt het dan?
 * - Geen einddatum: altijd opzegbaar met de opzegtermijn (cancelBy = null, flexible = true).
 * - Verlengt stilzwijgend: de looptijd schuift per renewMonths op tot de opzegdatum niet voorbij is.
 * - Stopt vanzelf: geen opzegging nodig (cancelBy = null).
 */
export function cancelInfo(c: TermInput, today: string): { termEnd: string | null; cancelBy: string | null; flexible: boolean; endsItself: boolean } {
  if (c.status !== "active") return { termEnd: c.endDate, cancelBy: null, flexible: false, endsItself: false };
  if (!c.endDate) return { termEnd: null, cancelBy: null, flexible: true, endsItself: false };
  if (!c.autoRenew) return { termEnd: c.endDate, cancelBy: null, flexible: false, endsItself: true };
  const step = Math.max(1, c.renewMonths || 12);
  let end = c.endDate;
  for (let i = 0; addDays(end, -c.noticeDays) < today && i < 600; i++) end = addMonths(end, step);
  // Maandelijks opzegbaar na de eerste looptijd: geen harde datum meer
  if (step === 1 && end > c.endDate) return { termEnd: null, cancelBy: null, flexible: true, endsItself: false };
  return { termEnd: end, cancelBy: addDays(end, -c.noticeDays), flexible: false, endsItself: false };
}

/** Vanaf welke dag een herinnering komt (pushmelding om 09:00). */
export const CANCEL_REMIND_DAYS = [30, 14, 7, 1, 0];
export const WARRANTY_REMIND_DAYS = [30, 0];
export const EXPIRY_REMIND_DAYS = [90, 30, 7];

/** "over 12 dagen", "morgen", "vandaag", "3 dagen geleden" */
export function relDays(n: number): string {
  if (n === 0) return "vandaag";
  if (n === 1) return "morgen";
  if (n === -1) return "gisteren";
  return n > 0 ? `over ${n} dagen` : `${-n} dagen geleden`;
}
