import "server-only";
import { and, desc, eq, gte, lte } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { journalEntries } from "@/db/schema";
import { addDaysIso, today } from "./dates";
import { healthDays } from "./health";

/*
 * Dagboek en stemming (1 december). Eén notitie per dag; opslaan werkt de notitie van die dag bij.
 * Verbanden: gemiddelde stemming op dagen met en zonder training, en na een goede of korte nacht.
 */

export const journalInput = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  mood: z.number().int().min(1).max(5).nullable().optional(),
  energy: z.number().int().min(1).max(5).nullable().optional(),
  body: z.string().max(20000).nullable().optional(),
  gratitude: z.string().max(2000).nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(30)).max(12).optional(),
  /** Tekst toevoegen onder wat er al staat, in plaats van vervangen (voor Hermes en WhatsApp) */
  append: z.boolean().optional(),
});
export type JournalInput = z.infer<typeof journalInput>;
export type JournalEntry = typeof journalEntries.$inferSelect;

export async function getEntry(date: string): Promise<JournalEntry | null> {
  const [row] = await db.select().from(journalEntries).where(eq(journalEntries.date, date));
  return row ?? null;
}

export async function listEntries(from: string, to: string = today()): Promise<JournalEntry[]> {
  return db.select().from(journalEntries).where(and(gte(journalEntries.date, from), lte(journalEntries.date, to))).orderBy(desc(journalEntries.date));
}

export async function saveEntry(input: JournalInput): Promise<JournalEntry> {
  const { append, date: d, ...rest } = journalInput.parse(input);
  const date = d ?? today();
  const cur = await getEntry(date);
  const values: Partial<JournalEntry> = {};
  for (const [k, v] of Object.entries(rest)) if (v !== undefined) (values as Record<string, unknown>)[k] = typeof v === "string" ? v.trim() || null : v;
  if (append && cur) {
    if (values.body) values.body = [cur.body, values.body].filter(Boolean).join("\n\n");
    if (values.gratitude) values.gratitude = [cur.gratitude, values.gratitude].filter(Boolean).join("\n");
    if (values.tags) values.tags = [...new Set([...cur.tags, ...values.tags])];
  }
  if (values.tags) values.tags = [...new Set(values.tags.map((t) => t.toLowerCase().replace(/^#/, "")))];
  if (cur) {
    const [row] = await db.update(journalEntries).set({ ...values, updatedAt: new Date() }).where(eq(journalEntries.id, cur.id)).returning();
    return row!;
  }
  const [row] = await db.insert(journalEntries).values({ date, ...values }).returning();
  return row!;
}

export async function deleteEntry(date: string) {
  await db.delete(journalEntries).where(eq(journalEntries.date, date));
}

const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null);

export type JournalStats = {
  days: number;
  avgMood: number | null;
  avgEnergy: number | null;
  streak: number;
  /** Verbanden met Apple Health (alleen als er genoeg dagen zijn) */
  links: { label: string; withValue: number; without: number; n: number }[];
  topTags: { tag: string; n: number; avgMood: number | null }[];
};

/** Cijfers over de laatste `days` dagen. */
export async function journalStats(days = 90): Promise<JournalStats> {
  const t = today();
  const from = addDaysIso(t, -(days - 1));
  const [entries, health] = await Promise.all([listEntries(from, t), healthDays(from, t).catch(() => [])]);
  const withMood = entries.filter((e) => e.mood != null);
  // Reeks: aaneengesloten dagen met een notitie, tot vandaag of gisteren
  const dates = new Set(entries.map((e) => e.date));
  let streak = 0;
  let d = dates.has(t) ? t : addDaysIso(t, -1);
  while (dates.has(d)) {
    streak++;
    d = addDaysIso(d, -1);
  }
  const byDate = new Map(health.map((h) => [h.date, h]));
  const links: JournalStats["links"] = [];
  const split = (label: string, test: (date: string) => boolean | null) => {
    const yes: number[] = [];
    const no: number[] = [];
    for (const e of withMood) {
      const r = test(e.date);
      if (r === null) continue;
      (r ? yes : no).push(e.mood!);
    }
    if (yes.length >= 3 && no.length >= 3) links.push({ label, withValue: avg(yes)!, without: avg(no)!, n: yes.length + no.length });
  };
  split("Dagen met een training", (date) => {
    const h = byDate.get(date);
    return h?.hasData ? h.sessions > 0 : null;
  });
  split("Na minstens 7 uur slaap", (date) => {
    const min = byDate.get(date)?.sleep?.totalMin;
    return min ? min >= 420 : null;
  });
  split("Dagen met 8.000 stappen of meer", (date) => {
    const steps = byDate.get(date)?.values.steps;
    return steps != null ? steps >= 8000 : null;
  });
  const tagMap = new Map<string, number[]>();
  for (const e of entries) for (const tag of e.tags) tagMap.set(tag, [...(tagMap.get(tag) ?? []), ...(e.mood ? [e.mood] : [])]);
  const topTags = [...tagMap.entries()]
    .map(([tag, moods]) => ({ tag, n: entries.filter((e) => e.tags.includes(tag)).length, avgMood: avg(moods) }))
    .sort((a, b) => b.n - a.n)
    .slice(0, 8);
  return { days: entries.length, avgMood: avg(withMood.map((e) => e.mood!)), avgEnergy: avg(entries.filter((e) => e.energy != null).map((e) => e.energy!)), streak, links, topTags };
}
