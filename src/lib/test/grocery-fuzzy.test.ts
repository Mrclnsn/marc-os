import { describe, expect, it } from "vitest";
import { allowedTypos, correctWord, editDistance, singulars, variants, vocabulary } from "../grocery-fuzzy";
import { candidates, toProduct, type Product, type RawProduct } from "../grocery-match";

const mk = (rows: RawProduct[]) => rows.map((r) => toProduct("ah", r)).filter((p): p is Product => !!p);
const catalog = mk([
  { n: "Heineken Pilsener", l: "1", p: 1.19, s: "330 ml" },
  { n: "Heineken Premium pilsener krat", l: "2", p: 17.99, s: "24 x 0,3 l" },
  { n: "AH Smeuïge pindakaas", l: "3", p: 3.69, s: "600 g" },
  { n: "AH Kipfilet", l: "4", p: 5.49, s: "500 g" },
  { n: "AH Mini broodjes", l: "5", p: 1.99, s: "6 stuks" },
  { n: "AH Turks brood", l: "6", p: 1.79, s: "400 g" },
  { n: "AH Krokante friet", l: "7", p: 2.29, s: "1 kg" },
  { n: "AH Halfvolle melk", l: "8", p: 1.25, s: "1,5 l" },
  { n: "AH Vrije uitloop eieren", l: "9", p: 3.19, s: "10 stuks" },
  { n: "AH Lasagne ei", l: "10", p: 1.49, s: "250 g" },
]);

describe("meervoud en verkleinwoord", () => {
  it("enkelvoud van gangbare vormen", () => {
    expect(singulars("kipfilets")).toContain("kipfilet");
    expect(singulars("tomaten")).toContain("tomaat");
    expect(singulars("bonen")).toContain("boon");
    expect(singulars("flessen")).toContain("fles");
    expect(singulars("broodjes")).toContain("brood");
    expect(singulars("melk")).toEqual([]);
  });
  it("varianten met synoniemen", () => {
    expect(variants("pils")).toEqual(expect.arrayContaining(["pilsener", "pilsner"]));
    expect(variants("patat")).toContain("friet");
    expect(variants("melk")).toEqual(expect.arrayContaining(["melk", "melks", "melken"]));
  });
});

describe("tikfouten", () => {
  it("afstand tussen woorden, ook omgedraaide letters", () => {
    expect(editDistance("heinken", "heineken")).toBe(1);
    expect(editDistance("pindakas", "pindakaas")).toBe(1);
    expect(editDistance("mlek", "melk")).toBe(1);
    expect(editDistance("kaas", "bier", 1)).toBe(2);
  });
  it("korte woorden niet, langere ruimer", () => {
    expect(allowedTypos("ei")).toBe(0);
    expect(allowedTypos("melk")).toBe(1);
    expect(allowedTypos("pindakaas")).toBe(2);
  });
  it("verbetert naar een woord uit het assortiment", () => {
    const vocab = vocabulary(catalog);
    expect(correctWord("heinken", vocab)).toBe("heineken");
    expect(correctWord("pindakas", vocab)).toBe("pindakaas");
    expect(correctWord("halfvole", vocab)).toBe("halfvolle");
    expect(correctWord("xyzzy", vocab)).toBeNull();
    expect(vocabulary(catalog)).toBe(vocab);
  });
});

describe("zoeken in het assortiment", () => {
  const names = (q: string) => candidates(catalog, q, 5).map((c) => c.name);
  it("vindt met een tikfout, en zegt hoe hij het las", () => {
    const hits = candidates(catalog, "heinken", 5);
    expect(hits.map((c) => c.name)).toContain("Heineken Pilsener");
    expect(hits[0]!.corrected).toBe("heineken");
    expect(candidates(catalog, "krat heinken", 5)[0]!.corrected).toBe("krat heineken");
    expect(names("pindakas")).toEqual(["AH Smeuïge pindakaas"]);
    expect(names("halfvole melk")).toEqual(["AH Halfvolle melk"]);
  });
  it("geen verbetering als het al gevonden wordt", () => {
    expect(candidates(catalog, "heineken", 5)[0]!.corrected).toBeUndefined();
  });
  it("meervoud, verkleinwoord en synoniemen", () => {
    expect(names("kipfilets")).toEqual(["AH Kipfilet"]);
    expect(names("patat")).toEqual(["AH Krokante friet"]);
    expect(names("heineken pils")).toContain("Heineken Pilsener");
  });
  it("wat Marc precies typte gaat voor", () => {
    expect(names("broodjes")[0]).toBe("AH Mini broodjes");
    expect(names("eieren")[0]).toBe("AH Vrije uitloop eieren");
  });
  it("niets als er echt niets past", () => {
    expect(names("olijfolie")).toEqual([]);
  });
});

describe("zoeklijst toont ook minder goede treffers", () => {
  it("wide zet na de beste treffers de rest", () => {
    const narrow = candidates(catalog, "heineken", 10).map((c) => c.name);
    const wide = candidates(catalog, "heineken", 10, null, true).map((c) => c.name);
    expect(wide.slice(0, narrow.length)).toEqual(narrow);
    expect(wide).toEqual(expect.arrayContaining(["Heineken Pilsener", "Heineken Premium pilsener krat"]));
    expect(candidates(catalog, "ei", 10, null, true).map((c) => c.name)).toEqual(expect.arrayContaining(["AH Lasagne ei", "AH Vrije uitloop eieren"]));
  });
});
