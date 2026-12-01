import "server-only";
import { and, asc, eq, gte, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { healthWorkouts, workoutPlans, workoutSchedule, type HealthWorkout, type WorkoutPlan, type WorkoutScheduleRow } from "@/db/schema";
import { addDaysIso, today, weekStart } from "./dates";
import { getHealthGoals } from "./health";
import { countsAsSession } from "./health-shared";
import { PLAN_KINDS, planMatches, type PlanKind } from "./training-shared";

/*
 * Trainingen vooruit plannen (1 december).
 * - Een vast weekschema maakt geplande trainingen voor de komende 14 dagen.
 * - Een geplande training is gedaan als er die dag een passende training binnenkomt (Apple Health of met de hand),
 *   of als Marc hem zelf afvinkt. Overslaan kan ook.
 * - "Gedaan" wordt bij het lezen bepaald: verwijder je een training, dan staat de planning weer open.
 */

const AHEAD_DAYS = 14;
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Gebruik YYYY-MM-DD");
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Tijd als HH:mm");
const kindSchema = z.enum(Object.keys(PLAN_KINDS) as [PlanKind, ...PlanKind[]]);

export const workoutPlanInput = z.object({
  date: isoDate,
  kind: kindSchema,
  title: z.string().nullable().optional(),
  durationMin: z.number().int().min(5).max(600).optional(),
  time: hhmm.nullable().optional(),
  notes: z.string().nullable().optional(),
});
export type WorkoutPlanInput = z.infer<typeof workoutPlanInput>;

export const workoutScheduleInput = z.object({
  weekday: z.number().int().min(1).max(7),
  kind: kindSchema,
  title: z.string().nullable().optional(),
  durationMin: z.number().int().min(5).max(600).optional(),
  time: hhmm.nullable().optional(),
  active: z.boolean().optional(),
});
export type WorkoutScheduleInput = z.infer<typeof workoutScheduleInput>;

/** ISO-weekdag (1 = maandag) van een datum. */
function isoWeekday(iso: string): number {
  const d = new Date(`${iso}T12:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

/* ---------------- Weekschema ---------------- */

export async function listWorkoutSchedule(): Promise<WorkoutScheduleRow[]> {
  return db.select().from(workoutSchedule).orderBy(asc(workoutSchedule.weekday), sql`${workoutSchedule.time} asc nulls last`, asc(workoutSchedule.createdAt));
}

/** Toekomstige, nog open planningen van een schemaregel weg (bij wijzigen of verwijderen). */
async function dropOpenFuture(scheduleId: string) {
  await db
    .delete(workoutPlans)
    .where(and(eq(workoutPlans.scheduleId, scheduleId), eq(workoutPlans.status, "planned"), gte(workoutPlans.date, today())));
}

export async function addScheduleItem(input: WorkoutScheduleInput) {
  const d = workoutScheduleInput.parse(input);
  const [row] = await db.insert(workoutSchedule).values({ ...d, title: d.title?.trim() || null, time: d.time ?? null }).returning();
  await ensureScheduled();
  return row;
}

export async function updateScheduleItem(id: string, patch: Partial<WorkoutScheduleInput>) {
  const d = workoutScheduleInput.partial().parse(patch);
  const [row] = await db.update(workoutSchedule).set({ ...d, updatedAt: new Date() }).where(eq(workoutSchedule.id, id)).returning();
  if (!row) throw new Error("Schemaregel niet gevonden");
  await dropOpenFuture(id);
  await ensureScheduled();
  return row;
}

export async function deleteScheduleItem(id: string) {
  await dropOpenFuture(id);
  await db.delete(workoutSchedule).where(eq(workoutSchedule.id, id));
}

/**
 * Zet het weekschema om in geplande trainingen voor vandaag en de komende 14 dagen.
 * Veilig om vaak te draaien: per schemaregel en dag hooguit één planning, ook als je hem overslaat.
 */
export async function ensureScheduled(from: string = today()) {
  const items = (await listWorkoutSchedule()).filter((s) => s.active);
  if (!items.length) return 0;
  const t = today();
  const start = from < t ? t : from;
  const rows: (typeof workoutPlans.$inferInsert)[] = [];
  for (let i = 0; i <= AHEAD_DAYS; i++) {
    const date = addDaysIso(start, i);
    const wd = isoWeekday(date);
    for (const s of items.filter((x) => x.weekday === wd)) {
      rows.push({ date, kind: s.kind, title: s.title, durationMin: s.durationMin, time: s.time, scheduleId: s.id });
    }
  }
  if (!rows.length) return 0;
  const out = await db.insert(workoutPlans).values(rows).onConflictDoNothing().returning({ id: workoutPlans.id });
  return out.length;
}

/* ---------------- Geplande trainingen ---------------- */

export type PlannedWorkoutView = WorkoutPlan & {
  /** done = gedaan (Apple Health of afgevinkt), open = nog te doen, missed = dag voorbij zonder training, skipped = overgeslagen */
  state: "done" | "open" | "missed" | "skipped";
  /** De training die erbij past, als die er is */
  match: Pick<HealthWorkout, "id" | "name" | "kind" | "durationMin" | "source"> | null;
};

/**
 * Koppelt trainingen aan planningen op dezelfde dag: eerst dezelfde soort, dan een soort die erbij past
 * (cardio ↔ hardlopen/fietsen/zwemmen, vrij ↔ elke sportsessie). Elke training telt voor één planning.
 */
export function matchPlans(plans: WorkoutPlan[], workouts: HealthWorkout[], t: string = today()): PlannedWorkoutView[] {
  const used = new Set<string>();
  const byDate = new Map<string, HealthWorkout[]>();
  for (const w of workouts) byDate.set(w.date, [...(byDate.get(w.date) ?? []), w]);
  const out = new Map<string, PlannedWorkoutView["match"]>();
  // Twee rondes: exacte soort eerst, zodat "vrij" niet een kracht-training wegkaapt
  for (const exact of [true, false]) {
    for (const p of plans) {
      if (out.get(p.id) || p.status === "skipped") continue;
      const candidates = (byDate.get(p.date) ?? []).filter((w) => !used.has(w.id) && countsAsSession(w));
      const hit = candidates.find((w) => (exact ? w.kind === p.kind : planMatches(p.kind as PlanKind, w.kind)));
      if (hit) {
        used.add(hit.id);
        out.set(p.id, { id: hit.id, name: hit.name, kind: hit.kind, durationMin: hit.durationMin, source: hit.source });
      }
    }
  }
  return plans.map((p) => {
    const match = out.get(p.id) ?? null;
    const state: PlannedWorkoutView["state"] =
      p.status === "skipped" ? "skipped" : p.status === "done" || match ? "done" : p.date < t ? "missed" : "open";
    return { ...p, match, state };
  });
}

export async function listWorkoutPlans(from: string, to: string): Promise<PlannedWorkoutView[]> {
  if (to >= today()) await ensureScheduled();
  const [plans, workouts] = await Promise.all([
    db
      .select()
      .from(workoutPlans)
      .where(and(gte(workoutPlans.date, from), lte(workoutPlans.date, to)))
      .orderBy(asc(workoutPlans.date), sql`${workoutPlans.time} asc nulls last`, asc(workoutPlans.createdAt)),
    db.select().from(healthWorkouts).where(and(gte(healthWorkouts.date, from), lte(healthWorkouts.date, to))),
  ]);
  return matchPlans(plans, workouts);
}

export async function addWorkoutPlan(input: WorkoutPlanInput) {
  const d = workoutPlanInput.parse(input);
  const [row] = await db
    .insert(workoutPlans)
    .values({ ...d, title: d.title?.trim() || null, time: d.time ?? null, notes: d.notes ?? null })
    .returning();
  return row;
}

export async function updateWorkoutPlan(id: string, patch: Partial<WorkoutPlanInput> & { status?: "planned" | "done" | "skipped" }) {
  const { status, ...rest } = patch;
  const d = workoutPlanInput.partial().parse(rest);
  const set: Partial<WorkoutPlan> = { ...d, updatedAt: new Date() };
  if (status) set.status = z.enum(["planned", "done", "skipped"]).parse(status);
  const [row] = await db.update(workoutPlans).set(set).where(eq(workoutPlans.id, id)).returning();
  if (!row) throw new Error("Geplande training niet gevonden");
  return row;
}

/**
 * Verwijderen. Een planning uit het weekschema wordt overgeslagen in plaats van verwijderd,
 * anders zet het schema hem meteen terug.
 */
export async function deleteWorkoutPlan(id: string) {
  const [row] = await db.select().from(workoutPlans).where(eq(workoutPlans.id, id));
  if (!row) return;
  if (row.scheduleId) await db.update(workoutPlans).set({ status: "skipped", updatedAt: new Date() }).where(eq(workoutPlans.id, id));
  else await db.delete(workoutPlans).where(eq(workoutPlans.id, id));
}

/* ---------------- Week ---------------- */

export type TrainingWeek = {
  start: string;
  end: string;
  plans: PlannedWorkoutView[];
  planned: number;
  done: number;
  /** Sportsessies die niet gepland waren (extra) */
  extra: number;
  goal: number;
};

/** Plan en werkelijkheid van een week, tegenover het sportdoel per week. */
export async function trainingWeek(anyDate: string = today()): Promise<TrainingWeek> {
  const start = weekStart(anyDate);
  const end = addDaysIso(start, 6);
  const [plans, workouts, goals] = await Promise.all([
    listWorkoutPlans(start, end),
    db.select().from(healthWorkouts).where(and(gte(healthWorkouts.date, start), lte(healthWorkouts.date, end))),
    getHealthGoals(),
  ]);
  const matched = new Set(plans.map((p) => p.match?.id).filter(Boolean));
  const active = plans.filter((p) => p.state !== "skipped");
  return {
    start,
    end,
    plans,
    planned: active.length,
    done: active.filter((p) => p.state === "done").length,
    extra: workouts.filter((w) => countsAsSession(w) && !matched.has(w.id)).length,
    goal: goals.sessionsPerWeek,
  };
}

/** Voor de planning: geplande trainingen per dag. */
export async function workoutPlansByDate(from: string, to: string): Promise<Map<string, PlannedWorkoutView[]>> {
  const out = new Map<string, PlannedWorkoutView[]>();
  for (const p of await listWorkoutPlans(from, to)) out.set(p.date, [...(out.get(p.date) ?? []), p]);
  return out;
}
