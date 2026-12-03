import { addDaysIso, weekStart } from "./dates";
import { isoWeekday } from "./rhythm-shared";

/*
 * Rekenwerk voor gewoontes, los van de database zodat het te testen is.
 *
 * Een dag telt mee in reeks en percentage (daily, days) als:
 *   - hij binnen de looptijd valt (vanaf de startdatum, tot en met vandaag),
 *   - het een vaste dag is (bij days),
 *   - en hij niet als "hoefde niet" is gemarkeerd.
 * Vandaag en de startdag tellen alleen mee als ze zijn afgevinkt: zo sta je 's ochtends
 * niet op 0%, en telt de dag waarop je een gewoonte aanmaakt niet als gemist.
 *
 * Bij weekly (x keer per week) verlaagt elke "hoefde niet"-dag het doel naar rato.
 */

export type HabitRule = {
  frequency: string;
  weekdays: number[];
  timesPerWeek: number | null;
  startDate: string;
};

/** Afgevinkte dagen en dagen die niet hoefden (YYYY-MM-DD). */
export type HabitMarks = { checked: ReadonlySet<string>; skipped: ReadonlySet<string> };

/**
 * Toestand van één dag in het raster.
 *   done    gedaan
 *   open    had gemoeten, niet gedaan
 *   today   vandaag, nog niet gedaan (telt nog niet mee)
 *   skip    door Marc gemarkeerd als "hoefde niet"
 *   rest    geen vaste dag (days), of geen vaste dag bij x keer per week, of de startdag zonder vinkje
 *   before  voor de startdatum
 */
export type HabitDayState = "done" | "open" | "today" | "skip" | "rest" | "before";
export type HabitDay = { date: string; state: HabitDayState };

/** Wat Marc per dag kan kiezen in het raster. */
export type HabitDayChoice = "done" | "open" | "skip";

export type HabitPct = { done: number; target: number; pct: number | null };

const isScheduled = (h: HabitRule, date: string) => (h.frequency === "days" ? h.weekdays.includes(isoWeekday(date)) : true);

const pct = (done: number, target: number) => (target > 0 ? Math.min(100, Math.round((done / target) * 100)) : null);

/** Telt deze dag mee in reeks en percentage (daily en days)? */
export function countsAsDue(h: HabitRule, date: string, today: string, m: HabitMarks): boolean {
  if (date < h.startDate || date > today || !isScheduled(h, date)) return false;
  if (m.checked.has(date)) return true;
  if (m.skipped.has(date)) return false;
  return date !== today && date !== h.startDate;
}

/** Toestand van een dag voor het raster. */
export function dayState(h: HabitRule, date: string, today: string, m: HabitMarks): HabitDayState {
  if (m.checked.has(date)) return "done";
  if (date < h.startDate) return "before";
  if (m.skipped.has(date)) return "skip";
  if (date === today) return h.frequency !== "weekly" && isScheduled(h, date) ? "today" : "rest";
  if (h.frequency === "weekly") return "rest";
  return countsAsDue(h, date, today, m) ? "open" : "rest";
}

/** Laatste `n` dagen tot en met vandaag, oudste eerst. */
export function habitHistory(h: HabitRule, today: string, m: HabitMarks, n = 28): HabitDay[] {
  return Array.from({ length: n }, (_, i) => {
    const date = addDaysIso(today, i - (n - 1));
    return { date, state: dayState(h, date, today, m) };
  });
}

const countBetween = (set: ReadonlySet<string>, from: string, to: string) => [...set].filter((d) => d >= from && d <= to).length;

/** Dagen die niet hoefden en niet toch zijn afgevinkt, binnen een periode. */
const skipsBetween = (m: HabitMarks, from: string, to: string) => [...m.skipped].filter((d) => d >= from && d <= to && !m.checked.has(d)).length;

/** Weekdoel bij x keer per week, verlaagd naar rato van de dagen die niet hoefden. */
export function weeklyTarget(h: HabitRule, monday: string, m: HabitMarks): number {
  const target = h.timesPerWeek ?? 1;
  const free = 7 - skipsBetween(m, monday, addDaysIso(monday, 6));
  return Math.round((target * free) / 7);
}

/** Verwacht aantal keer bij x keer per week tussen `from` en `to`: naar rato van de dagen die wel telden. */
export function weeklyExpected(h: HabitRule, from: string, to: string, m: HabitMarks): number {
  let days = 0;
  for (let d = from; d <= to; d = addDaysIso(d, 1)) if (m.checked.has(d) || !m.skipped.has(d)) days++;
  return ((h.timesPerWeek ?? 1) * days) / 7;
}

/** Gedaan tegenover verwacht tussen `from` en `to` (niet na vandaag). */
export function periodPct(h: HabitRule, from: string, to: string, today: string, m: HabitMarks): HabitPct {
  const begin = from > h.startDate ? from : h.startDate;
  const end = to < today ? to : today;
  if (begin > end) return { done: 0, target: 0, pct: null };
  if (h.frequency === "weekly") {
    const expected = weeklyExpected(h, begin, end, m);
    const done = countBetween(m.checked, begin, end);
    return { done, target: Math.ceil(expected), pct: expected > 0 ? Math.min(100, Math.round((done / expected) * 100)) : null };
  }
  let target = 0;
  let done = 0;
  for (let d = begin; d <= end; d = addDaysIso(d, 1)) {
    if (!countsAsDue(h, d, today, m)) continue;
    target++;
    if (m.checked.has(d)) done++;
  }
  return { done, target, pct: pct(done, target) };
}

export type HabitCoreStats = {
  dueToday: boolean;
  doneToday: boolean;
  streak: number;
  streakUnit: "dagen" | "weken";
  week: HabitPct;
  month: HabitPct;
  history: HabitDay[];
};

/** Reeks, percentages en raster voor één gewoonte op dag `today`. */
export function habitCoreStats(h: HabitRule, today: string, m: HabitMarks): HabitCoreStats {
  const doneToday = m.checked.has(today);
  const monday = weekStart(today);
  const monthStart = `${today.slice(0, 8)}01`;
  const skippedToday = m.skipped.has(today) && !doneToday;
  let streak = 0;

  if (h.frequency === "weekly") {
    const target = weeklyTarget(h, monday, m);
    const thisWeek = countBetween(m.checked, monday, today);
    // Reeks in weken: deze week telt als het doel al gehaald is; weken zonder doel (alles hoefde niet) slaan we over
    let ws = thisWeek >= target && target > 0 ? monday : addDaysIso(monday, -7);
    for (let i = 0; i < 520 && addDaysIso(ws, 6) >= h.startDate; i++, ws = addDaysIso(ws, -7)) {
      const t = weeklyTarget(h, ws, m);
      if (t === 0) continue;
      if (countBetween(m.checked, ws, addDaysIso(ws, 6)) >= t) streak++;
      else break;
    }
    return {
      dueToday: today >= h.startDate && !skippedToday && (thisWeek < target || doneToday),
      doneToday,
      streak,
      streakUnit: "weken",
      week: { done: thisWeek, target, pct: target > 0 ? Math.round((Math.min(thisWeek, target) / target) * 100) : null },
      month: periodPct(h, monthStart, today, today, m),
      history: habitHistory(h, today, m),
    };
  }

  // Reeks in dagen: alleen dagen die meetellen; een open vandaag breekt de reeks nog niet
  for (let d = today, i = 0; i < 3660 && d >= h.startDate; i++, d = addDaysIso(d, -1)) {
    if (!countsAsDue(h, d, today, m)) continue;
    if (m.checked.has(d)) streak++;
    else break;
  }
  return {
    dueToday: today >= h.startDate && isScheduled(h, today) && !skippedToday,
    doneToday,
    streak,
    streakUnit: "dagen",
    week: periodPct(h, monday, today, today, m),
    month: periodPct(h, monthStart, today, today, m),
    history: habitHistory(h, today, m),
  };
}

/**
 * Nieuwe startdatum na het weghalen van een vinkje of het markeren als "hoefde niet".
 * Een vinkje vóór de start schuift de start naar voren; haal je dat vinkje weer weg,
 * dan hoort de start terug te gaan. Anders telt die dag ineens als gemist (de 50%-fout).
 * We gaan nooit later dan de dag van aanmaken en nooit voorbij een ander vinkje.
 */
export function startAfterUnmark(startDate: string, date: string, createdDay: string, earliestOtherCheck: string | null): string {
  if (date !== startDate || date >= createdDay) return startDate;
  return earliestOtherCheck && earliestOtherCheck < createdDay ? earliestOtherCheck : createdDay;
}

/** Wat Marc per dag mag kiezen, afhankelijk van de toestand. */
export function dayChoices(state: HabitDayState): HabitDayChoice[] {
  return state === "before" ? ["done", "open"] : ["done", "open", "skip"];
}
