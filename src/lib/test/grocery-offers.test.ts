import { describe, expect, it } from "vitest";
import { cheapestOf, toProduct, type Product } from "../grocery-match";
import { dealHint, findOffer, indexOffers, lineCost, offerCost, offerLabel, offerRow, productKey, toOffer, untilLabel, withOffer, type Offer } from "../grocery-offers";

const today = "2026-12-03";

/** Een actierij zoals PrijsProfeet hem geeft (alleen de velden die Marc OS gebruikt, plus wat ruis). */
const row = (extra: Record<string, unknown> = {}) => ({
  product_id: "ah-123",
  name: "Heineken Pilsener krat",
  brand: "Heineken",
  ean: "8712000900045",
  price: 9.99,
  original_price: 19.98,
  savings_percentage: 50,
  multi_buy_quantity: null,
  multi_buy_price: null,
  quantity: "24 x 0,3 l",
  unit: "L",
  unit_price: 1.39,
  product_url: "https://www.ah.nl/producten/product/wi123456/heineken-pilsener-krat",
  retailer: "albert_heijn",
  promotion_type: "percentage",
  promotion_status: "active",
  promotional_keywords: ["50% korting"],
  valid_from: "2026-12-01",
  valid_until: "2026-12-07",
  valid_until_estimated: false,
  online_only: false,
  in_store_only: false,
  loyalty_price: null,
  image_url: "https://example.org/x.png",
  ...extra,
});

const heineken = toProduct("ah", { n: "Heineken Pilsener krat", l: "wi123456/heineken-pilsener-krat", p: 19.98, s: "24 x 0,3 l" })!;
const cola = toProduct("jumbo", { n: "Coca-Cola Regular 1,5 L", l: "coca-cola-regular-1-5-l-123456PAK", p: 2.5, s: "1,5 l" })!;
const pindakaas = toProduct("lidl", { n: "Calvé Pindakaas", l: "8128671", p: 4, s: "350 g" })!;

describe("actierijen lezen", () => {
  it("een lopende actie met korting", () => {
    const o = toOffer("ah", row(), today)!;
    expect(o).toMatchObject({ key: "wi123456", buy: 1, bundleCents: 999, regularCents: 1998, label: "50% korting", until: "2026-12-07" });
    expect(o.name).toBe("Heineken Pilsener krat");
  });
  it("1+1 gratis en 2 voor €3 als bundel", () => {
    const o = toOffer("ah", row({ price: 9.99, original_price: 19.98, multi_buy_quantity: 2, multi_buy_price: 19.98, promotional_keywords: ["1+1 GRATIS"] }), today)!;
    expect(o).toMatchObject({ buy: 2, bundleCents: 1998, label: "1+1 gratis" });
    const two = toOffer("ah", row({ multi_buy_quantity: 2, multi_buy_price: 3, promotional_keywords: [], savings_percentage: null }), today)!;
    expect(two).toMatchObject({ buy: 2, bundleCents: 300, label: "2 voor €3,00" });
  });
  it("merk voor de naam als de naam het merk mist", () => {
    expect(toOffer("ah", row({ name: "Pilsener krat" }), today)!.name).toBe("Heineken Pilsener krat");
  });
  it("geen verlopen, toekomstige, online of andere acties, en geen rommel", () => {
    expect(toOffer("ah", row({ valid_until: "2026-12-02" }), today)).toBeNull();
    expect(toOffer("ah", row({ valid_from: "2026-12-04" }), today)).toBeNull();
    expect(toOffer("ah", row({ promotion_status: "upcoming" }), today)).toBeNull();
    expect(toOffer("ah", row({ online_only: true }), today)).toBeNull();
    expect(toOffer("ah", row({ retailer: "jumbo" }), today)).toBeNull();
    expect(toOffer("ah", row({ price: "gratis" }), today)).toBeNull();
    expect(toOffer("ah", { name: "zonder prijs" }, today)).toBeNull();
    expect(toOffer("ah", row({ price: 0 }), today)).toBeNull();
  });
  it("valideert de invoer strikt genoeg", () => {
    expect(offerRow.safeParse(row({ price: -1 })).success).toBe(false);
    expect(offerRow.safeParse(row({ product_id: 42 })).success).toBe(true);
  });
  it("labels zonder trefwoord", () => {
    const base = offerRow.parse(row({ promotional_keywords: [] }));
    expect(offerLabel(base)).toBe("-50%");
    expect(offerLabel({ ...base, savings_percentage: null })).toBe("van €19,98");
    expect(offerLabel({ ...base, savings_percentage: null, original_price: null })).toBe("aanbieding");
    expect(offerLabel(offerRow.parse(row({ promotional_keywords: ["2e halve prijs"] })))).toBe("2e halve prijs");
  });
});

describe("actie bij het product vinden", () => {
  const offers = indexOffers([
    toOffer("ah", row(), today)!,
    { key: "123456PAK", name: "Cola", sizeText: "1,5 l", buy: 2, bundleCents: 250, regularCents: 250, label: "1+1 gratis", from: null, until: null, estimated: false },
    { key: null, name: "Calvé pindakaas", sizeText: "350 g", buy: 1, bundleCents: 300, regularCents: 400, label: "-25%", from: null, until: null, estimated: true },
    { key: null, name: "Calvé pindakaas", sizeText: "650 g", buy: 1, bundleCents: 500, regularCents: 700, label: "-25%", from: null, until: null, estimated: true },
  ]);
  it("op artikelnummer uit de link", () => {
    expect(productKey("ah", heineken.link)).toBe("wi123456");
    expect(productKey("jumbo", cola.link)).toBe("123456PAK");
    expect(productKey("lidl", pindakaas.link)).toBeNull();
    expect(findOffer(offers, heineken)?.label).toBe("50% korting");
    expect(findOffer(offers, cola)?.label).toBe("1+1 gratis");
  });
  it("anders op naam en inhoud", () => {
    expect(findOffer(offers, pindakaas)?.bundleCents).toBe(300);
    const groot = toProduct("lidl", { n: "Calvé Pindakaas", l: "1", p: 7, s: "1 kg" })!;
    expect(findOffer(offers, groot)).toBeNull();
  });
});

describe("prijs met actie", () => {
  const oneplusone: Offer = { key: null, name: "x", sizeText: "", buy: 2, bundleCents: 250, regularCents: 250, label: "1+1 gratis", from: null, until: "2026-12-07", estimated: false };
  const halve: Offer = { ...oneplusone, bundleCents: 375, label: "2e halve prijs" };
  it("volle bundels tegen de actieprijs, de rest gewoon", () => {
    expect(offerCost(oneplusone, 250, 1)).toBe(250);
    expect(offerCost(oneplusone, 250, 2)).toBe(250);
    expect(offerCost(oneplusone, 250, 3)).toBe(500);
    expect(offerCost(halve, 250, 2)).toBe(375);
  });
  it("1+1 gratis geldt pas vanaf 2 stuks, met een tip", () => {
    const one = withOffer(cola, oneplusone, 1);
    expect(one.priceCents).toBe(250);
    expect(one.offer?.applied).toBe(false);
    expect(dealHint(one)).toBe("Neem er 2: 1+1 gratis, €1,25 per stuk");
    const two = withOffer(cola, oneplusone, 2);
    expect(two.priceCents).toBe(125);
    expect(two.perUnitCents).toBe(83);
    expect(lineCost(two, 2)).toBe(250);
    expect(dealHint(two)).toBeNull();
  });
  it("gewone korting meteen, en de gewone prijs blijft bewaard", () => {
    const k = withOffer(heineken, toOffer("ah", row(), today)!, 1);
    expect(k.priceCents).toBe(999);
    expect(k.offer?.regularCents).toBe(1998);
    expect(lineCost(k, 1)).toBe(999);
  });
  it("een actie die niets scheelt doet niet mee", () => {
    const al = withOffer(cola, { ...oneplusone, buy: 1, bundleCents: 250 }, 1);
    expect(al.offer).toBeUndefined();
    expect(withOffer(cola, null, 3)).toBe(cola);
  });
  it("de actie maakt een winkel de goedkoopste (appels met appels)", () => {
    const ahCola = toProduct("ah", { n: "Coca-Cola Regular", l: "wi1/cola", p: 2.29, s: "1,5 l" })!;
    const pick = (p: Product) => ({ product: p, sameFormat: true });
    expect(cheapestOf({ ah: pick(ahCola), jumbo: pick(withOffer(cola, oneplusone, 1)) })).toBe("ah");
    expect(cheapestOf({ ah: pick(ahCola), jumbo: pick(withOffer(cola, oneplusone, 2)) })).toBe("jumbo");
  });
  it("einddatum leesbaar", () => {
    expect(untilLabel(oneplusone)).toBe("t/m 7 dec");
    expect(untilLabel({ until: null })).toBeNull();
  });
});
