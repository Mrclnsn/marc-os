import { describe, expect, it } from "vitest";
import { isGroupOpen, parseOpened, toggleGroup, type MenuState } from "@/lib/nav-groups";

const leeg: MenuState = { opened: [], collapsedActive: null };

describe("menugroepen", () => {
  it("groep zonder kop staat altijd open", () => {
    expect(isGroupOpen("dag", false, false, leeg)).toBe(true);
  });

  it("groep van de open pagina staat standaard open, andere groepen dicht", () => {
    expect(isGroupOpen("plannen", true, true, leeg)).toBe(true);
    expect(isGroupOpen("werk", true, false, leeg)).toBe(false);
  });

  it("groep van de open pagina kan worden ingeklapt en weer uitgeklapt", () => {
    const dicht = toggleGroup("plannen", true, leeg);
    expect(isGroupOpen("plannen", true, true, dicht)).toBe(false);
    const weerOpen = toggleGroup("plannen", true, dicht);
    expect(isGroupOpen("plannen", true, true, weerOpen)).toBe(true);
  });

  it("inklappen van de actieve groep haalt hem ook uit de bewaarde open groepen", () => {
    const state = toggleGroup("plannen", true, { opened: ["plannen", "werk"], collapsedActive: null });
    expect(state.opened).toEqual(["werk"]);
  });

  it("andere groepen klappen open en dicht via de bewaarde lijst", () => {
    const open = toggleGroup("werk", false, leeg);
    expect(open.opened).toEqual(["werk"]);
    expect(isGroupOpen("werk", true, false, open)).toBe(true);
    const dicht = toggleGroup("werk", false, open);
    expect(isGroupOpen("werk", true, false, dicht)).toBe(false);
  });

  it("bewaarde lijst wordt veilig ingelezen", () => {
    expect(parseOpened(null)).toEqual([]);
    expect(parseOpened("geen json")).toEqual([]);
    expect(parseOpened('{"a":1}')).toEqual([]);
    expect(parseOpened('["werk",3,null,"kennis"]')).toEqual(["werk", "kennis"]);
  });
});
