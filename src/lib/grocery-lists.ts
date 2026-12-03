import { z } from "zod";
import { norm, type Shop } from "./grocery-match";

/*
 * Meerdere boodschappenlijsten (3 december): regels zonder database, ook te testen in
 * src/lib/test/grocery-lists.test.ts. Weekboodschappen is de vaste lijst; extra lijsten hebben
 * een naam, een datum en een herinnering de dag ervoor om 17:00.
 */

export const DEFAULT_LIST_NAME = "Weekboodschappen";
/** Herinnering de dag ervoor om 17:00 (minuten na middernacht). */
export const REMIND_AT_MIN = 17 * 60;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Datum als JJJJ-MM-DD.");

export const listInput = z.object({
  name: z.string().trim().min(1, "Geef de lijst een naam.").max(80),
  forDate: isoDate.nullable().optional(),
  remind: z.boolean().optional(),
});
export type ListInput = z.infer<typeof listInput>;

export type ListLike = { id: string; name: string; isDefault: boolean; closedAt: Date | null; forDate: string | null };

/**
 * Lijst op id of naam ("verjaardag" vindt "Verjaardag Marc"); zonder verwijzing de vaste lijst.
 * Alleen open lijsten, tenzij er geen open lijst past.
 */
export function matchList<T extends ListLike>(lists: T[], ref?: string | null): T | null {
  const fallback = lists.find((l) => l.isDefault) ?? null;
  const r = ref?.trim();
  if (!r) return fallback;
  const byId = lists.find((l) => l.id === r);
  if (byId) return byId;
  // "de verjaardagslijst", "lijst voor de verjaardag": alleen het onderscheidende woord telt
  const q = norm(r.replace(/\b(de|het|lijst(je)?|voor)\b/gi, " ").trim().replace(/s?lijst(je)?$/i, ""));
  if (!q) return fallback;
  const pools = [lists.filter((l) => !l.closedAt), lists];
  for (const pool of pools) {
    const exact = pool.find((l) => norm(l.name) === q);
    if (exact) return exact;
    const starts = pool.find((l) => norm(l.name).startsWith(q));
    if (starts) return starts;
    const has = pool.find((l) => norm(l.name).split(" ").some((w) => w.startsWith(q)) || norm(l.name).includes(q));
    if (has) return has;
  }
  return null;
}

/** Herinnering versturen: lijst open, met datum morgen, herinnering aan, nog niet verstuurd, 17:00 voorbij en nog iets open. */
export function reminderDue(
  list: { forDate: string | null; remind: boolean; remindedAt: Date | null; closedAt: Date | null },
  tomorrow: string,
  nowMin: number,
  openCount: number,
): boolean {
  return !!list.forDate && list.remind && !list.remindedAt && !list.closedAt && list.forDate === tomorrow && nowMin >= REMIND_AT_MIN && openCount > 0;
}

const shortFmt = new Intl.DateTimeFormat("nl-NL", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const longFmt = new Intl.DateTimeFormat("nl-NL", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

/** "za 13 dec" */
export function shortDate(iso: string): string {
  return shortFmt.format(new Date(`${iso}T12:00:00Z`)).replace(/\./g, "");
}

/** "zaterdag 13 december" */
export function longDate(iso: string): string {
  return longFmt.format(new Date(`${iso}T12:00:00Z`));
}

/** Volgorde in de kiezer: vaste lijst eerst, dan op datum (zonder datum achteraan), dan op naam. */
export function sortLists<T extends ListLike>(lists: T[]): T[] {
  return [...lists].sort(
    (a, b) =>
      Number(b.isDefault) - Number(a.isDefault) ||
      (a.forDate ?? "9999").localeCompare(b.forDate ?? "9999") ||
      a.name.localeCompare(b.name, "nl"),
  );
}

/** Naam voor een kopie: "Verjaardag 2025" wordt "Verjaardag 2026" als het jaar erin staat, anders "... (kopie)". */
export function copyName(name: string, year: number): string {
  const m = /\b(20\d\d)\b/.exec(name);
  if (m && Number(m[1]) < year) return name.replace(m[1]!, String(year));
  return `${name} (kopie)`;
}

/** "melk, 2x brood; chips x3" → regels met aantal. */
export function splitItems(text: string): { name: string; qty?: number }[] {
  return text
    .split(/\n|,|;/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((p) => {
      const m = /^(\d{1,2})\s*x\s+(.+)$/i.exec(p) ?? /^(.+?)\s+x\s*(\d{1,2})$/i.exec(p);
      if (!m) return { name: p };
      return /^\d/.test(m[1]!) ? { name: m[2]!, qty: Number(m[1]) } : { name: m[1]!, qty: Number(m[2]) };
    });
}

/* ---------------- Winkelkeuze per regel (3 december) ---------------- */

const SHOP_NAMES: [Shop, RegExp][] = [
  ["ah", /^(ah|albert\s*heijn|appie)$/],
  ["jumbo", /^jumbo$/],
  ["lidl", /^lidl$/],
];

/**
 * Winkel uit wat Marc zegt: "AH", "Albert Heijn", "bij de Jumbo", "lidl". null is automatisch (de goedkoopste);
 * undefined betekent dat de tekst geen winkel is.
 */
export function shopFromText(text: string): Shop | null | undefined {
  const t = norm(text).replace(/^(bij|de|het)\s+/g, "").replace(/^(de|het)\s+/, "").trim();
  if (/^(automatisch|auto|goedkoopst(e)?|maakt niet uit|geen)$/.test(t)) return null;
  return SHOP_NAMES.find(([, re]) => re.test(t))?.[0];
}

/**
 * Totaal volgens Marc's eigen keuzes: per regel de winkel die hij koos, anders de goedkoopste. Geeft per winkel het
 * aantal regels en het bedrag, en hoeveel regels zijn keuze volgen.
 */
export function planTotals(
  lines: { shop: Shop | null; cheapest: Shop | null; cost: Partial<Record<Shop, number>> }[],
): { byShop: Partial<Record<Shop, { count: number; cents: number }>>; cents: number; chosen: number; missing: number } {
  const byShop: Partial<Record<Shop, { count: number; cents: number }>> = {};
  let cents = 0;
  let chosen = 0;
  let missing = 0;
  for (const l of lines) {
    const at = l.shop ?? l.cheapest;
    const c = at ? l.cost[at] : undefined;
    if (l.shop) chosen++;
    if (!at || c == null) {
      missing++;
      continue;
    }
    const t = (byShop[at] ??= { count: 0, cents: 0 });
    t.count++;
    t.cents += c;
    cents += c;
  }
  return { byShop, cents, chosen, missing };
}

/* ---------------- Zoeklijst bij het toevoegen (3 december) ---------------- */

/** Zoveel producten per winkel staan meteen in de zoeklijst; "Meer" toont de rest. */
export const PICK_STEP = 5;

/** Welke producten van een winkel in beeld zijn, en hoeveel er achter "Meer" zitten. */
export function pickerView<T>(items: T[], expanded: boolean, step = PICK_STEP): { shown: T[]; hidden: number } {
  const shown = expanded ? items : items.slice(0, step);
  return { shown, hidden: items.length - shown.length };
}
