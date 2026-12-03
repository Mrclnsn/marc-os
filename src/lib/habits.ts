import "server-only";
import { and, asc, eq, gte, inArray, isNull, lte } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { habitChecks, habitSkips, habits, rhythmBlocks, type Habit } from "@/db/schema";
import { addDaysIso, TIMEZONE, today } from "./dates";
import { habitCoreStats, periodPct, startAfterUnmark, weeklyExpected, type HabitCoreStats, type HabitDayChoice, type HabitMarks } from "./habit-stats";
import { frequencyLabel, habitMoment, habitWhenLabel, HABIT_MOMENT_KEYS, momentOfTime, type HabitMoment } from "./rhythm-shared";

/*
 * Gewoontes (gesprek 8): afvinken per dag, met reeks (streak) en percentage per week en maand.
 *
 * Frequenties:
 *   daily   elke dag
 *   days    vaste weekdagen (bijv. ma, wo, vr)
 *   weekly  x keer per week, op welke dag dan ook
 *
 * Reeks: daily en days tellen opeenvolgende dagen waarop de gewoonte moest en gedaan is;
 * weekly telt opeenvolgende weken waarin het weekdoel is gehaald.
 * Vandaag (of deze week) breekt de reeks nog niet zolang de dag (week) loopt.
 *
 * Percentage: gedaan / verwacht tot en met vandaag. Vandaag en de startdag tellen alleen mee als ze zijn afgevinkt,
 * zodat je 's ochtends niet op 0% staat. Bij weekly: aantal keer tegenover het weekdoel (naar rato in de maand).
 * Dagen die Marc op "hoefde niet" zet (habit_skips) tellen niet mee. Het rekenwerk staat in habit-stats.ts.
 */

export const habitInput = z.object({
  title: z.string().min(1),
  area: z.enum(["zakelijk", "prive"]).optional(),
  frequency: z.enum(["daily", "weekly", "days"]).optional(),
  timesPerWeek: z.number().int().min(1).max(7).nullable().optional(),
  weekdays: z.array(z.number().int().min(1).max(7)).optional(),
  blockId: z.string().uuid().nullable().optional(),
  /** Vast tijdstip HH:mm (optioneel) */
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Tijd als UU:MM").nullable().optional(),
  /** Dagdeel zonder vast tijdstip */
  moment: z.enum(["ochtend", "middag", "avond"]).nullable().optional(),
  /** Pushmelding op het tijdstip */
  remind: z.boolean().optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  sortOrder: z.number().int().optional(),
  notes: z.string().nullable().optional(),
  /** Automatisch afvinken uit Apple Health (gesprek 9); null = alleen met de hand */
  healthRule: z
    .object({
      metric: z.enum(["workout", "steps", "exercise", "active_energy", "sleep"]),
      min: z.number().min(0),
      kind: z.string().nullable().optional(),
      minMinutes: z.number().int().min(0).nullable().optional(),
    })
    .nullable()
    .optional(),
});
export type HabitInput = z.infer<typeof habitInput>;

/** Tijdstip en dagdeel netjes houden: met een tijd volgt het dagdeel daaruit; herinnering alleen met een tijd. */
function normalizeTime<T extends { time?: string | null; moment?: string | null; remind?: boolean }>(d: T, cur?: { time: string | null }): T {
  const time = d.time !== undefined ? d.time : (cur?.time ?? null);
  if (d.time !== undefined && d.time) d.moment = momentOfTime(d.time);
  if (!time && d.remind) d.remind = false;
  if (d.time === null && d.remind === undefined) d.remind = false;
  return d;
}

function validate(h: { frequency?: string; timesPerWeek?: number | null; weekdays?: number[] }) {
  if (h.frequency === "weekly" && !h.timesPerWeek) throw new Error("Hoe vaak per week? Vul een aantal in (1 tot 7).");
  if (h.frequency === "days" && !h.weekdays?.length) throw new Error("Kies op welke dagen.");
}

export async function createHabit(input: HabitInput) {
  const data = normalizeTime(habitInput.parse(input));
  const merged = { frequency: data.frequency ?? "daily", timesPerWeek: data.timesPerWeek ?? null, weekdays: data.weekdays ?? [] };
  validate(merged);
  const [row] = await db
    .insert(habits)
    .values({ ...data, ...merged, weekdays: [...new Set(merged.weekdays)].sort(), startDate: data.startDate ?? today() })
    .returning();
  if (row.healthRule) await reapplyHealth(row.id);
  return row;
}

export async function updateHabit(id: string, patch: Partial<HabitInput>) {
  const [cur] = await db.select().from(habits).where(eq(habits.id, id));
  if (!cur) throw new Error("Gewoonte niet gevonden");
  const data = normalizeTime(habitInput.partial().parse(patch), cur);
  validate({ frequency: data.frequency ?? cur.frequency, timesPerWeek: data.timesPerWeek !== undefined ? data.timesPerWeek : cur.timesPerWeek, weekdays: data.weekdays ?? cur.weekdays });
  if (data.weekdays) data.weekdays = [...new Set(data.weekdays)].sort();
  const [row] = await db.update(habits).set(data).where(eq(habits.id, id)).returning();
  if (data.healthRule !== undefined) await reapplyHealth(id);
  return row;
}

/**
 * Na het instellen of wijzigen van een gezondheidsregel de laatste 28 dagen opnieuw bekijken.
 * Zonder regel blijven eerdere automatische vinkjes staan (ze waren terecht).
 */
async function reapplyHealth(id: string) {
  const { applyHealthRules } = await import("./health");
  await applyHealthRules({ habitId: id });
}

/** Stoppen met een gewoonte: verdwijnt uit de cockpit, de historie blijft. */
export async function archiveHabit(id: string, archived = true) {
  await db.update(habits).set({ archivedAt: archived ? new Date() : null }).where(eq(habits.id, id));
}

export async function deleteHabit(id: string) {
  await db.delete(habits).where(eq(habits.id, id));
}

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Datum als JJJJ-MM-DD");
const dayChoice = z.enum(["done", "open", "skip"]);

/** Dag (YYYY-MM-DD) waarop een tijdstip valt, in de ingestelde tijdzone. */
const dayOf = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: TIMEZONE }).format(d);

/**
 * Een dag van een gewoonte zetten: gedaan, open (niet gedaan) of "hoefde niet".
 * Een vinkje vóór de startdatum schuift de start mee; haal je dat weer weg, dan gaat de start terug.
 */
export async function setHabitDay(id: string, date: string, choice: HabitDayChoice, source = "app") {
  isoDate.parse(date);
  dayChoice.parse(choice);
  const [h] = await db.select({ id: habits.id, startDate: habits.startDate, createdAt: habits.createdAt }).from(habits).where(eq(habits.id, id));
  if (!h) throw new Error("Gewoonte niet gevonden");
  if (date > today()) throw new Error("Je kunt een gewoonte niet vooruit afvinken.");
  if (choice === "skip" && date < h.startDate) throw new Error("Deze dag valt voor de start van de gewoonte.");

  const removeCheck = () => db.delete(habitChecks).where(and(eq(habitChecks.habitId, id), eq(habitChecks.date, date)));
  const removeSkip = () => db.delete(habitSkips).where(and(eq(habitSkips.habitId, id), eq(habitSkips.date, date)));

  if (choice === "done") {
    await removeSkip();
    if (date < h.startDate) await db.update(habits).set({ startDate: date }).where(eq(habits.id, id));
    await db.insert(habitChecks).values({ habitId: id, date, source }).onConflictDoNothing();
    return;
  }
  await removeCheck();
  if (choice === "skip") await db.insert(habitSkips).values({ habitId: id, date }).onConflictDoNothing();
  else await removeSkip();

  const [first] = await db.select({ date: habitChecks.date }).from(habitChecks).where(eq(habitChecks.habitId, id)).orderBy(asc(habitChecks.date)).limit(1);
  const newStart = startAfterUnmark(h.startDate, date, dayOf(h.createdAt), first?.date ?? null);
  if (newStart !== h.startDate) await db.update(habits).set({ startDate: newStart }).where(eq(habits.id, id));
}

/** Afvinken (done=true) of het vinkje weghalen voor een dag. */
export async function checkHabit(id: string, date: string, done = true, source = "app") {
  await setHabitDay(id, date, done ? "done" : "open", source);
}

/** Gewoonte op naam (voor de MCP en straks WhatsApp: "sport gedaan"). */
export async function findHabit(ref: string): Promise<Habit | null> {
  if (/^[0-9a-f-]{36}$/i.test(ref)) {
    const [h] = await db.select().from(habits).where(eq(habits.id, ref));
    return h ?? null;
  }
  const list = await db.select().from(habits).where(isNull(habits.archivedAt));
  const q = ref.trim().toLowerCase();
  return list.find((h) => h.title.toLowerCase() === q) ?? list.find((h) => h.title.toLowerCase().includes(q)) ?? list.find((h) => q.includes(h.title.toLowerCase())) ?? null;
}

/* ------------------------------------------------------------------ */
/* Statistieken                                                        */
/* ------------------------------------------------------------------ */

export type { HabitDay, HabitDayState } from "./habit-stats";

export type HabitStats = Habit &
  HabitCoreStats & {
    blockTitle: string | null;
    blockStart: string | null;
    frequencyLabel: string;
    /** Dagen plus tijdstip of dagdeel, bijv. "werkdagen om 07:30" */
    whenLabel: string;
    /** Dagdeel voor de groepering (uit tijd, gekozen dagdeel of blok); null = op elk moment */
    momentKey: HabitMoment | null;
  };

/** Vinkjes en "hoefde niet"-dagen per gewoonte, van `from` tot en met `to`. */
async function loadMarks(ids: string[], from: string, to: string): Promise<Map<string, HabitMarks>> {
  const [checks, skips] = await Promise.all([
    db.select({ habitId: habitChecks.habitId, date: habitChecks.date }).from(habitChecks).where(and(inArray(habitChecks.habitId, ids), gte(habitChecks.date, from), lte(habitChecks.date, to))),
    db.select({ habitId: habitSkips.habitId, date: habitSkips.date }).from(habitSkips).where(and(inArray(habitSkips.habitId, ids), gte(habitSkips.date, from), lte(habitSkips.date, to))),
  ]);
  const out = new Map<string, HabitMarks>();
  for (const id of ids) {
    out.set(id, {
      checked: new Set(checks.filter((c) => c.habitId === id).map((c) => c.date)),
      skipped: new Set(skips.filter((c) => c.habitId === id).map((c) => c.date)),
    });
  }
  return out;
}

/** Gewoontes met reeks en percentages. Standaard alleen de actieve. */
export async function listHabits(opts: { includeArchived?: boolean; date?: string } = {}): Promise<HabitStats[]> {
  const t = opts.date ?? today();
  const list = await db
    .select({ habit: habits, blockTitle: rhythmBlocks.title, blockStart: rhythmBlocks.startTime })
    .from(habits)
    .leftJoin(rhythmBlocks, eq(habits.blockId, rhythmBlocks.id))
    .where(opts.includeArchived ? undefined : isNull(habits.archivedAt))
    .orderBy(asc(habits.sortOrder), asc(habits.createdAt));
  if (!list.length) return [];
  // Genoeg historie voor reeksen tot een jaar plus de maand; langere reeksen tellen door vanaf de oudste check
  const earliest = list.reduce((m, r) => (r.habit.startDate < m ? r.habit.startDate : m), t);
  const from = earliest > addDaysIso(t, -400) ? earliest : addDaysIso(t, -400);
  const marks = await loadMarks(list.map((r) => r.habit.id), from, t);
  const out = list.map(({ habit, blockTitle, blockStart }) => {
    const m = marks.get(habit.id) ?? { checked: new Set<string>(), skipped: new Set<string>() };
    return {
      ...habit,
      blockTitle,
      blockStart,
      ...habitCoreStats(habit, t, m),
      frequencyLabel: frequencyLabel(habit),
      whenLabel: habitWhenLabel(habit),
      momentKey: habitMoment({ ...habit, blockStart }),
    };
  });
  // Volgorde van de dag: ochtend, middag, avond, dan "op elk moment"; binnen een dagdeel op tijd
  const rank = (h: (typeof out)[number]) => (h.momentKey ? HABIT_MOMENT_KEYS.indexOf(h.momentKey) : 3);
  return out.sort((a, b) => rank(a) - rank(b) || (a.time ?? a.blockStart ?? "99").localeCompare(b.time ?? b.blockStart ?? "99") || a.sortOrder - b.sortOrder);
}

/** Samenvatting voor de cockpit en meldingen: hoeveel van de gewoontes van vandaag zijn gedaan. */
export function habitSummary(list: HabitStats[]) {
  const today_ = list.filter((h) => h.dueToday || h.doneToday);
  const done = today_.filter((h) => h.doneToday).length;
  const weekPcts = list.map((h) => h.week.pct).filter((p): p is number => p !== null);
  return {
    total: today_.length,
    done,
    open: today_.filter((h) => !h.doneToday),
    weekPct: weekPcts.length ? Math.round(weekPcts.reduce((s, p) => s + p, 0) / weekPcts.length) : null,
  };
}

/**
 * Percentage over een eigen periode (doelen, gesprek 10): gedaan tegenover verwacht van `from` tot en met `to`
 * (maar niet na vandaag). Vandaag telt alleen mee als hij al is afgevinkt, net als bij week en maand.
 */
export async function habitPeriodStats(id: string, from: string, to: string): Promise<{ title: string; done: number; expected: number; pct: number | null; streak: number; streakUnit: string } | null> {
  const t = today();
  const stats = (await listHabits({ includeArchived: true, date: t })).find((h) => h.id === id);
  if (!stats) return null;
  const h = stats as Habit;
  const m = (await loadMarks([id], from < h.startDate ? h.startDate : from, t)).get(id) ?? { checked: new Set<string>(), skipped: new Set<string>() };
  const p = periodPct(h, from, to, t, m);
  const begin = from > h.startDate ? from : h.startDate;
  const end = to < t ? to : t;
  const expected = h.frequency === "weekly" ? (begin > end ? 0 : Math.round(weeklyExpected(h, begin, end, m) * 10) / 10) : p.target;
  return { title: h.title, done: p.done, expected, pct: p.pct, streak: stats.streak, streakUnit: stats.streakUnit };
}
