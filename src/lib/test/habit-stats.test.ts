import { describe, expect, it } from "vitest";
import { countsAsDue, dayState, habitCoreStats, habitHistory, periodPct, startAfterUnmark, weeklyTarget, type HabitMarks, type HabitRule } from "../habit-stats";

const marks = (checked: string[] = [], skipped: string[] = []): HabitMarks => ({ checked: new Set(checked), skipped: new Set(skipped) });
const daily = (startDate: string): HabitRule => ({ frequency: "daily", weekdays: [], timesPerWeek: null, startDate });

// Donderdag 3 december 2026; de week begint op maandag 30 november.
const T = "2026-12-03";

describe("percentage bij een dagelijkse gewoonte", () => {
  it("telt de startdag niet als gemist (Yoga: aangemaakt op 1 dec, 2 dec afgevinkt)", () => {
    const s = habitCoreStats(daily("2026-12-01"), T, marks(["2026-12-02"]));
    expect(s.week).toEqual({ done: 1, target: 1, pct: 100 });
    expect(s.month).toEqual({ done: 1, target: 1, pct: 100 });
    expect(s.streak).toBe(1);
  });

  it("telt de startdag wel mee als hij is afgevinkt", () => {
    const s = habitCoreStats(daily("2026-12-01"), T, marks(["2026-12-01", "2026-12-02"]));
    expect(s.week).toEqual({ done: 2, target: 2, pct: 100 });
    expect(s.streak).toBe(2);
  });

  it("telt een echt gemiste dag na de start wel mee", () => {
    const s = habitCoreStats(daily("2026-11-30"), T, marks(["2026-12-02"]));
    // 30 nov is de startdag (telt niet), 1 dec gemist, 2 dec gedaan, vandaag nog open
    expect(s.week).toEqual({ done: 1, target: 2, pct: 50 });
  });

  it("laat een dag die niet hoefde buiten het percentage en de reeks", () => {
    const s = habitCoreStats(daily("2026-11-20"), T, marks(["2026-11-30", "2026-12-02"], ["2026-12-01"]));
    expect(s.week).toEqual({ done: 2, target: 2, pct: 100 });
    expect(s.streak).toBe(2);
  });

  it("telt vandaag pas mee als hij is afgevinkt", () => {
    const open = habitCoreStats(daily("2026-12-01"), T, marks(["2026-12-02"]));
    const done = habitCoreStats(daily("2026-12-01"), T, marks(["2026-12-02", T]));
    expect(open.dueToday).toBe(true);
    expect(done.week).toEqual({ done: 2, target: 2, pct: 100 });
    expect(done.streak).toBe(2);
  });

  it("hoeft vandaag niet als vandaag op 'hoefde niet' staat", () => {
    expect(habitCoreStats(daily("2026-12-01"), T, marks([], [T])).dueToday).toBe(false);
  });
});

describe("vaste weekdagen", () => {
  const h: HabitRule = { frequency: "days", weekdays: [1, 3, 5], timesPerWeek: null, startDate: "2026-11-01" };

  it("telt alleen de vaste dagen", () => {
    // ma 30 nov gedaan, wo 2 dec gemist
    const s = habitCoreStats(h, T, marks(["2026-11-30"]));
    expect(s.week).toEqual({ done: 1, target: 2, pct: 50 });
    expect(s.dueToday).toBe(false);
  });

  it("toont de andere dagen als rustdag", () => {
    expect(dayState(h, "2026-12-01", T, marks())).toBe("rest");
    expect(dayState(h, "2026-12-02", T, marks())).toBe("open");
  });
});

describe("x keer per week", () => {
  const h: HabitRule = { frequency: "weekly", weekdays: [], timesPerWeek: 2, startDate: "2026-11-01" };

  it("verlaagt het weekdoel naar rato van de dagen die niet hoefden", () => {
    expect(weeklyTarget(h, "2026-11-30", marks())).toBe(2);
    expect(weeklyTarget(h, "2026-11-30", marks([], ["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03"]))).toBe(1);
    expect(weeklyTarget(h, "2026-11-30", marks([], ["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"]))).toBe(0);
  });

  it("slaat een week zonder doel over in de reeks", () => {
    const vakantie = ["2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29"];
    const s = habitCoreStats(h, T, marks(["2026-11-17", "2026-11-19", "2026-12-01", "2026-12-02"], vakantie));
    expect(s.streak).toBe(2);
    expect(s.week).toEqual({ done: 2, target: 2, pct: 100 });
  });

  it("toont dagen zonder vinkje als vrij, niet als gemist", () => {
    expect(dayState(h, "2026-12-01", T, marks())).toBe("rest");
  });
});

describe("raster van 28 dagen", () => {
  it("loopt van 27 dagen terug tot en met vandaag met de juiste toestanden", () => {
    const hist = habitHistory(daily("2026-12-01"), T, marks(["2026-12-02"], []));
    expect(hist).toHaveLength(28);
    expect(hist[0].date).toBe("2026-11-06");
    expect(hist.at(-1)).toEqual({ date: T, state: "today" });
    expect(hist.find((d) => d.date === "2026-11-30")?.state).toBe("before");
    expect(hist.find((d) => d.date === "2026-12-01")?.state).toBe("rest");
    expect(hist.find((d) => d.date === "2026-12-02")?.state).toBe("done");
  });

  it("markeert 'hoefde niet' als skip, maar een vinkje wint", () => {
    const h = daily("2026-11-01");
    expect(dayState(h, "2026-12-01", T, marks([], ["2026-12-01"]))).toBe("skip");
    expect(dayState(h, "2026-12-01", T, marks(["2026-12-01"], ["2026-12-01"]))).toBe("done");
  });
});

describe("periodPct en countsAsDue", () => {
  it("rekent niet verder dan vandaag", () => {
    expect(periodPct(daily("2026-11-01"), "2026-12-01", "2026-12-31", T, marks(["2026-12-01", "2026-12-02"]))).toEqual({ done: 2, target: 2, pct: 100 });
  });

  it("geeft geen percentage zonder dagen die meetellen", () => {
    expect(periodPct(daily(T), "2026-12-01", "2026-12-31", T, marks())).toEqual({ done: 0, target: 0, pct: null });
  });

  it("telt geen dagen voor de start of in de toekomst", () => {
    expect(countsAsDue(daily("2026-12-01"), "2026-11-30", T, marks())).toBe(false);
    expect(countsAsDue(daily("2026-12-01"), "2026-12-04", T, marks())).toBe(false);
  });
});

describe("startdatum na het weghalen van een vinkje", () => {
  it("zet de start terug als het vinkje vóór de aanmaakdag wordt weggehaald", () => {
    expect(startAfterUnmark("2026-12-01", "2026-12-01", "2026-12-02", null)).toBe("2026-12-02");
  });

  it("blijft bij een ander eerder vinkje staan", () => {
    expect(startAfterUnmark("2026-11-28", "2026-11-28", "2026-12-02", "2026-11-30")).toBe("2026-11-30");
  });

  it("verandert niets bij een andere dag of een start die niet verschoven is", () => {
    expect(startAfterUnmark("2026-12-01", "2026-12-02", "2026-12-03", null)).toBe("2026-12-01");
    expect(startAfterUnmark("2026-12-02", "2026-12-02", "2026-12-02", null)).toBe("2026-12-02");
  });
});
