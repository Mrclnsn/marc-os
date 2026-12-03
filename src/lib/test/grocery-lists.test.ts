import { describe, expect, it } from "vitest";
import { copyName, listInput, longDate, matchList, PICK_STEP, pickerView, planTotals, REMIND_AT_MIN, reminderDue, shopFromText, shortDate, sortLists, splitItems, type ListLike } from "../grocery-lists";

const list = (id: string, name: string, extra: Partial<ListLike> = {}): ListLike => ({ id, name, isDefault: false, closedAt: null, forDate: null, ...extra });
const week = list("00000000-0000-4000-8000-000000000001", "Weekboodschappen", { isDefault: true });
const verjaardag = list("00000000-0000-4000-8000-000000000002", "Verjaardag Marc", { forDate: "2026-12-13" });
const weekend = list("00000000-0000-4000-8000-000000000003", "Weekend Texel", { forDate: "2026-12-05" });
const oud = list("00000000-0000-4000-8000-000000000004", "Verjaardag 2025", { closedAt: new Date("2025-12-14"), forDate: "2025-12-13" });
const lists = [verjaardag, week, weekend, oud];

describe("lijst vinden", () => {
  it("zonder verwijzing de vaste lijst", () => {
    expect(matchList(lists, null)?.id).toBe(week.id);
    expect(matchList(lists, "  ")?.id).toBe(week.id);
  });
  it("op id", () => {
    expect(matchList(lists, weekend.id)?.id).toBe(weekend.id);
  });
  it("op naam zoals Marc het zegt", () => {
    expect(matchList(lists, "verjaardag")?.id).toBe(verjaardag.id);
    expect(matchList(lists, "de verjaardagslijst")?.id).toBe(verjaardag.id);
    expect(matchList(lists, "lijst voor texel")?.id).toBe(weekend.id);
    expect(matchList(lists, "boodschappenlijst")?.id).toBe(week.id);
  });
  it("open lijsten gaan voor afgesloten lijsten", () => {
    expect(matchList(lists, "verjaardag")?.closedAt).toBeNull();
    expect(matchList(lists, "verjaardag 2025")?.id).toBe(oud.id);
  });
  it("niets als geen lijst past", () => {
    expect(matchList(lists, "kerst")).toBeNull();
  });
});

describe("herinnering", () => {
  const base = { forDate: "2026-12-13", remind: true, remindedAt: null, closedAt: null };
  it("de dag ervoor vanaf 17:00 als er nog iets open staat", () => {
    expect(reminderDue(base, "2026-12-13", REMIND_AT_MIN, 6)).toBe(true);
    expect(reminderDue(base, "2026-12-13", REMIND_AT_MIN + 30, 6)).toBe(true);
  });
  it("niet te vroeg, niet op een andere dag, niet dubbel en niet als alles is afgevinkt", () => {
    expect(reminderDue(base, "2026-12-13", REMIND_AT_MIN - 5, 6)).toBe(false);
    expect(reminderDue(base, "2026-12-12", REMIND_AT_MIN, 6)).toBe(false);
    expect(reminderDue({ ...base, remindedAt: new Date() }, "2026-12-13", REMIND_AT_MIN, 6)).toBe(false);
    expect(reminderDue(base, "2026-12-13", REMIND_AT_MIN, 0)).toBe(false);
  });
  it("niet zonder datum, met herinnering uit of als de lijst dicht is", () => {
    expect(reminderDue({ ...base, forDate: null }, "2026-12-13", REMIND_AT_MIN, 6)).toBe(false);
    expect(reminderDue({ ...base, remind: false }, "2026-12-13", REMIND_AT_MIN, 6)).toBe(false);
    expect(reminderDue({ ...base, closedAt: new Date() }, "2026-12-13", REMIND_AT_MIN, 6)).toBe(false);
  });
});

describe("invoer van een lijst", () => {
  it("vraagt een naam en een geldige datum", () => {
    expect(listInput.safeParse({ name: "Verjaardag Marc", forDate: "2026-12-13", remind: true }).success).toBe(true);
    expect(listInput.safeParse({ name: "  " }).success).toBe(false);
    expect(listInput.safeParse({ name: "x".repeat(81) }).success).toBe(false);
    expect(listInput.safeParse({ name: "Feest", forDate: "13-12-2026" }).success).toBe(false);
  });
});

describe("weergave", () => {
  it("datums in het Nederlands", () => {
    expect(shortDate("2026-12-13")).toBe("zo 13 dec");
    expect(longDate("2026-12-13")).toBe("zondag 13 december");
  });
  it("vaste lijst eerst, dan op datum", () => {
    expect(sortLists([verjaardag, weekend, week, list("x", "Ooit")]).map((l) => l.name)).toEqual(["Weekboodschappen", "Weekend Texel", "Verjaardag Marc", "Ooit"]);
  });
  it("naam voor een kopie schuift het jaar op", () => {
    expect(copyName("Verjaardag 2025", 2026)).toBe("Verjaardag 2026");
    expect(copyName("Verjaardag Marc", 2026)).toBe("Verjaardag Marc (kopie)");
    expect(copyName("Feest 2026", 2026)).toBe("Feest 2026 (kopie)");
  });
});

describe("regels splitsen", () => {
  it("komma's, puntkomma's, regels en aantallen", () => {
    expect(splitItems("melk, 2x brood; chips x3\nkrat bier")).toEqual([{ name: "melk" }, { name: "brood", qty: 2 }, { name: "chips", qty: 3 }, { name: "krat bier" }]);
    expect(splitItems(" , ")).toEqual([]);
  });
});

describe("winkelkeuze per regel", () => {
  it("winkel uit wat Marc zegt", () => {
    expect(shopFromText("AH")).toBe("ah");
    expect(shopFromText("Albert Heijn")).toBe("ah");
    expect(shopFromText("bij de Jumbo")).toBe("jumbo");
    expect(shopFromText("lidl")).toBe("lidl");
    expect(shopFromText("automatisch")).toBeNull();
    expect(shopFromText("maakt niet uit")).toBeNull();
    expect(shopFromText("Aldi")).toBeUndefined();
  });
  it("totaal volgens eigen keuze, anders de goedkoopste", () => {
    const plan = planTotals([
      { shop: "ah", cheapest: "lidl", cost: { ah: 250, lidl: 199 } },
      { shop: null, cheapest: "jumbo", cost: { ah: 120, jumbo: 100 } },
      { shop: "lidl", cheapest: "ah", cost: { ah: 300 } },
      { shop: null, cheapest: null, cost: {} },
    ]);
    expect(plan.byShop).toEqual({ ah: { count: 1, cents: 250 }, jumbo: { count: 1, cents: 100 } });
    expect(plan.cents).toBe(350);
    expect(plan.chosen).toBe(2);
    expect(plan.missing).toBe(2);
  });
});

describe("zoeklijst", () => {
  it("eerst vijf, met Meer de rest", () => {
    const items = Array.from({ length: 12 }, (_, i) => i);
    expect(PICK_STEP).toBe(5);
    expect(pickerView(items, false)).toEqual({ shown: [0, 1, 2, 3, 4], hidden: 7 });
    expect(pickerView(items, true)).toEqual({ shown: items, hidden: 0 });
    expect(pickerView([1, 2], false)).toEqual({ shown: [1, 2], hidden: 0 });
  });
});
