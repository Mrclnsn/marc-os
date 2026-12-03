import { describe, expect, it } from "vitest";
import {
  alignFormats,
  candidates,
  cheapestOf,
  formatWish,
  isPackTotal,
  packClass,
  packOf,
  parseSize,
  sameFormat,
  SHOPS,
  swapSuggestion,
  toProduct,
  type Candidate,
  type Product,
  type RawProduct,
  type Shop,
} from "../grocery-match";

const mk = (shop: Shop, rows: RawProduct[]) => rows.map((r) => toProduct(shop, r)).filter((p): p is Product => !!p);
const one = (shop: Shop, r: RawProduct) => mk(shop, [r])[0]!;

// Uitsnede van de echte catalogus (Checkjebon, 3 december): "bier" gaf een krat bij AH en een blik bij Jumbo.
const ah = mk("ah", [
  { n: "Hertog Jan Natuurzuiver bier 12-pack", l: "a1", p: 13.89, s: "4,26 l" },
  { n: "Premium Lager Bier 24-pack", l: "a2", p: 15.85, s: "24 x 0,5 l" },
  { n: "Amstel Pilsener bier", l: "a3", p: 0.55, s: "0,3 l" },
  { n: "Brouwers Alcoholvrij bier 0.0% 6-pack", l: "a4", p: 2.59, s: "6 x 0,33 l" },
]);
const jumbo = mk("jumbo", [
  { n: "De Klok Bier Blik 500ML", l: "j1", p: 0.85, s: "500 ml" },
  { n: "De Klok Bier Krat 24 x 300ML", l: "j2", p: 11.99, s: "7,2 l" },
  { n: "Heineken 0% 12x330ML", l: "j3", p: 13.29, s: "" },
]);
const lidl = mk("lidl", [
  { n: "De Klok Bier", l: "l1", p: 0.69, s: "0.5 L" },
  { n: "Bier Veltins", l: "l2", p: 0.92, s: "500 ml" },
]);
const catalog: Record<Shop, Product[]> = { ah, jumbo, lidl };
const pools = (q: string) => Object.fromEntries((["ah", "jumbo", "lidl"] as Shop[]).map((s) => [s, candidates(catalog[s], q, 30)])) as Record<Shop, Candidate[]>;

describe("inhoud van multipacks", () => {
  it("vermenigvuldigt een 12-pack niet als de inhoud al het totaal is", () => {
    expect(parseSize("4,26 l", "Hertog Jan Natuurzuiver bier 12-pack")?.qty).toBeCloseTo(4.26);
  });
  it("vermenigvuldigt wel als de inhoud per blik is", () => {
    expect(parseSize("330 ml", "Heineken blik 4-pack")?.qty).toBeCloseTo(1.32);
    expect(parseSize("0.5 L", "Cola 6-pack")?.qty).toBeCloseTo(3);
  });
  it("herkent een totaal aan een gangbare inhoud per stuk", () => {
    expect(isPackTotal(4.26, 12)).toBe(true);
    expect(isPackTotal(0.33, 4)).toBe(false);
    expect(isPackTotal(1, 6)).toBe(false);
    expect(isPackTotal(2, 1)).toBe(false);
  });
});

describe("verpakking", () => {
  it("leest aantal en vorm uit naam en inhoud", () => {
    expect(packOf(jumbo[1]!)).toEqual({ count: 24, form: "krat" });
    expect(packOf(jumbo[0]!)).toEqual({ count: 1, form: "blik" });
    expect(packOf(ah[0]!)).toEqual({ count: 12, form: null });
    expect(packOf(ah[1]!)).toEqual({ count: 24, form: null });
  });
  it("deelt in los, klein, groot en krat", () => {
    expect([1, 4, 6, 12, 20, 24].map(packClass)).toEqual([0, 1, 1, 2, 3, 3]);
  });
  it("leest de wens uit de zoekterm", () => {
    expect(formatWish("krat bier")).toEqual({ form: null, count: 24, size: null, named: "krat" });
    expect(formatWish("blikjes cola").form).toBe("blik");
    expect(formatWish("6 pack cola").count).toBe(6);
    expect(formatWish("bier")).toEqual({ form: null, count: null, size: null, named: null });
  });
  it("vergelijkt alleen zelfde soort en vergelijkbare inhoud", () => {
    const krat = one("ah", { n: "Bier 24-pack", l: "x", p: 15, s: "24 x 0,5 l" });
    const kratKlein = one("jumbo", { n: "Bier krat 24 x 300ML", l: "y", p: 12, s: "7,2 l" });
    const blik = one("lidl", { n: "Bier blik", l: "z", p: 0.7, s: "500 ml" });
    expect(sameFormat(krat, kratKlein)).toBe(true);
    expect(sameFormat(krat, blik)).toBe(false);
    const melk1 = one("ah", { n: "Halfvolle melk", l: "m1", p: 0.99, s: "1 l" });
    const melk2 = one("ah", { n: "Halfvolle melk", l: "m2", p: 1.89, s: "2 l" });
    expect(sameFormat(melk1, melk2)).toBe(false);
  });
});

describe("appels met appels", () => {
  it("zet bij 'bier' in elke winkel hetzelfde soort verpakking neer", () => {
    const a = alignFormats(pools("bier"), "bier");
    const classes = (["ah", "jumbo", "lidl"] as Shop[]).map((s) => packClass(packOf(a[s]!.product).count));
    expect(new Set(classes).size).toBe(1);
    expect((["ah", "jumbo", "lidl"] as Shop[]).every((s) => a[s]!.sameFormat)).toBe(true);
  });
  it("laat alcoholvrij weg als Marc dat niet vraagt", () => {
    const a = alignFormats(pools("bier"), "bier");
    for (const s of ["ah", "jumbo", "lidl"] as Shop[]) expect(a[s]!.product.name).not.toMatch(/alcoholvrij|0%/i);
  });
  it("kiest bij 'krat bier' kratten en markeert een winkel zonder krat", () => {
    const a = alignFormats(pools("krat bier"), "krat bier");
    expect(packOf(a.ah!.product).count).toBe(24);
    expect(packOf(a.jumbo!.product).count).toBe(24);
    expect(a.lidl!.sameFormat).toBe(false);
  });
  it("neemt een keuze van Marc als referentie", () => {
    const krat = jumbo[1]!;
    const a = alignFormats(pools("bier"), "bier", { jumbo: krat });
    expect(a.jumbo!.product.link).toBe(krat.link);
    expect(packOf(a.ah!.product).count).toBeGreaterThanOrEqual(16);
  });
  it("kiest de goedkoopste winkel per liter binnen hetzelfde formaat", () => {
    const a = alignFormats(pools("krat bier"), "krat bier");
    // AH: 24 x 0,5 l voor 15,85 = 1,32 per liter; Jumbo: 7,2 l voor 11,99 = 1,67 per liter
    expect(cheapestOf(a)).toBe("ah");
  });
  it("geeft niets terug zonder treffers", () => {
    const a = alignFormats({ ah: [], jumbo: [], lidl: [] }, "bier");
    expect(a).toEqual({ ah: null, jumbo: null, lidl: null });
    expect(cheapestOf(a)).toBeNull();
  });
});

describe("ruilvoorstel in hetzelfde formaat", () => {
  it("stelt geen grootverpakking voor als ruil voor een gewone zak", () => {
    const shops = {
      ah: mk("ah", [{ n: "Smiths Chips paprika", l: "c1", p: 2.19, s: "225 g" }]),
      jumbo: mk("jumbo", [{ n: "Jumbo Chips paprika", l: "c2", p: 0.99, s: "250 g" }]),
      lidl: mk("lidl", [{ n: "Chips paprika", l: "c3", p: 1.39, s: "3600 g" }]),
    };
    const swap = swapSuggestion(shops, "Smiths chips paprika", shops.ah[0]!);
    expect(swap?.to.link).toBe(`${SHOPS.jumbo.base}c2`);
  });
});

describe("krat zoals Marc het zegt (3 december)", () => {
  const ahKrat = mk("ah", [
    { n: "Amstel Pilsner", l: "a1", p: 1.09, s: "300 ml" },
    { n: "Amstel Bier 24-pack", l: "a2", p: 20.77, s: "24 x 0,5 l" },
    { n: "Amstel Pilsener bier krat", l: "a3", p: 12.99, s: "24 x 0,3 l" },
  ]);
  const jumboKrat = mk("jumbo", [
    { n: "Amstel Blond Bier Blik 500ml", l: "j1", p: 1.29, s: "500 ml" },
    { n: "Amstel Pilsener Bier Blik Tray 24 x 500ml", l: "j2", p: 27.96, s: "24 x 500 ml" },
    { n: "Amstel Pilsener Bier Fles Krat 24 x 300ml", l: "j3", p: 17.99, s: "24 x 30 CL" },
  ]);
  const krat = (q: string) => {
    const shops = { ah: ahKrat, jumbo: jumboKrat, lidl: [] as Product[] };
    return alignFormats(Object.fromEntries((["ah", "jumbo", "lidl"] as Shop[]).map((s) => [s, candidates(shops[s], q, 30)])) as Record<Shop, Candidate[]>, q);
  };
  it("een fles-krat is een krat, een tray blikjes niet", () => {
    expect(packOf(jumboKrat[2]!).form).toBe("krat");
    expect(packOf(jumboKrat[1]!).form).toBe("blik");
  });
  it("krat amstel vindt bij beide winkels het krat, ook met het merk vooraan", () => {
    expect(candidates(ahKrat, "krat amstel").map((c) => c.name)).toContain("Amstel Pilsener bier krat");
    const a = krat("krat amstel");
    expect(a.ah?.product.name).toBe("Amstel Pilsener bier krat");
    expect(a.jumbo?.product.name).toBe("Amstel Pilsener Bier Fles Krat 24 x 300ml");
    expect(a.jumbo?.sameFormat).toBe(true);
  });
  it("zonder krat blijft de goedkoopste 24-pack per liter", () => {
    expect(formatWish("24x amstel").named).toBeNull();
    expect(krat("24x amstel").jumbo?.product.name).toBe("Amstel Pilsener Bier Blik Tray 24 x 500ml");
  });
});
