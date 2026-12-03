import { z } from "zod";
import { norm, parseSize, type Product, type Shop } from "./grocery-match";

/*
 * Aanbiedingen (3 december): acties van AH, Jumbo en Lidl uit de gratis API van PrijsProfeet
 * (https://www.prijsprofeet.nl). Bronvermelding is verplicht op elk scherm dat de acties toont.
 * Regels zonder database, ook te testen in src/lib/test/grocery-offers.test.ts.
 */

export const OFFERS_API = "https://www.prijsprofeet.nl/api/v1";
export const OFFERS_SOURCE = { name: "PrijsProfeet", url: "https://www.prijsprofeet.nl" } as const;

/** Winkelnamen bij PrijsProfeet. */
export const RETAILER: Record<Shop, string> = { ah: "albert_heijn", jumbo: "jumbo", lidl: "lidl" };

const money = z.number().nonnegative().finite();
const text = z.string().nullish();

/** Eén actierij zoals de API hem geeft; onbekende velden doen niet mee. */
export const offerRow = z.object({
  product_id: z.union([z.string(), z.number()]).transform(String),
  name: z.string().min(1),
  brand: text,
  ean: text,
  price: money,
  original_price: money.nullish(),
  savings_percentage: z.number().nullish(),
  discount_percentage: z.number().nullish(),
  multi_buy_quantity: z.number().int().nullish(),
  multi_buy_price: money.nullish(),
  quantity: text,
  product_url: text,
  retailer: z.string(),
  promotion_type: text,
  promotion_status: text,
  promotional_keywords: z.array(z.string()).nullish(),
  valid_from: text,
  valid_until: text,
  valid_until_estimated: z.boolean().nullish(),
  online_only: z.boolean().nullish(),
});
export type OfferRow = z.infer<typeof offerRow>;

export const offerPage = z.object({ total: z.number().int(), page: z.number().int(), page_size: z.number().int(), products: z.array(z.unknown()) });

/** Een actie zoals Marc OS hem bewaart (compact, per winkel in grocery_offers). */
export type Offer = {
  /** Sleutel om het product in de catalogus terug te vinden (artikelnummer uit de link) */
  key: string | null;
  name: string;
  sizeText: string;
  /** Aantal stuks waarvoor de actie geldt (1 bij gewoon korting, 2 bij 1+1 gratis of 2 voor 3,-) */
  buy: number;
  /** Bedrag aan de kassa voor die stuks, in centen */
  bundleCents: number;
  /** Prijs zonder actie per stuk, als de winkel die noemt */
  regularCents: number | null;
  label: string;
  from: string | null;
  until: string | null;
  estimated: boolean;
};

const cents = (euro: number) => Math.round(euro * 100);
const euro = (c: number) => `€${(c / 100).toFixed(2).replace(".", ",")}`;

/**
 * Artikelnummer uit een productlink, zodat de actie aan hetzelfde product in de catalogus hangt:
 * AH "wi12345", Jumbo "123456PAK" aan het eind van de link. Lidl (via boodschaapje.nl) heeft geen
 * gedeeld nummer en gaat op naam en inhoud.
 */
export function productKey(shop: Shop, url: string | null | undefined): string | null {
  if (!url) return null;
  if (shop === "ah") return /\b(wi\d+)\b/i.exec(url)?.[1]?.toLowerCase() ?? null;
  if (shop === "jumbo") return /(\d{3,}[A-Z]{2,4})\/?(?:[?#].*)?$/.exec(url)?.[1] ?? null;
  return null;
}

/** Korte tekst voor het label bij de prijs: "1+1 gratis", "2 voor €3,00", "-25%". */
export function offerLabel(r: OfferRow): string {
  const keyword = (r.promotional_keywords ?? []).map((k) => k.trim()).find((k) => /\d\s*\+\s*\d|gratis|halve prijs|\d+e\b|\d+\s*voor\b|%/i.test(k));
  if (keyword) return keyword.replace(/\s+/g, " ").toLowerCase();
  const n = r.multi_buy_quantity ?? 0;
  if (n >= 2 && r.multi_buy_price != null) return `${n} voor ${euro(cents(r.multi_buy_price))}`;
  const pct = r.savings_percentage ?? r.discount_percentage;
  if (pct && pct >= 1) return `-${Math.round(pct)}%`;
  if (r.original_price && r.original_price > r.price) return `van ${euro(cents(r.original_price))}`;
  return "aanbieding";
}

/**
 * Van API-rij naar Offer. Alleen lopende acties (promotion_status active, niet verlopen op `today`) die je in
 * de winkel kunt halen; een ledenprijs (Lidl Plus) telt niet mee, want `price` is wat iedereen betaalt.
 */
export function toOffer(shop: Shop, raw: unknown, today: string): Offer | null {
  const parsed = offerRow.safeParse(raw);
  if (!parsed.success) return null;
  const r = parsed.data;
  if (r.retailer !== RETAILER[shop]) return null;
  if (r.promotion_status && r.promotion_status !== "active") return null;
  if (r.online_only) return null;
  if (r.valid_until && r.valid_until.slice(0, 10) < today) return null;
  if (r.valid_from && r.valid_from.slice(0, 10) > today) return null;
  const multi = (r.multi_buy_quantity ?? 0) >= 2 && r.multi_buy_price != null && r.multi_buy_price > 0;
  const buy = multi ? r.multi_buy_quantity! : 1;
  const bundleCents = multi ? cents(r.multi_buy_price!) : cents(r.price);
  if (bundleCents < 1) return null;
  const regular = r.original_price && r.original_price > 0 ? cents(r.original_price) : null;
  const brand = r.brand?.trim();
  const name = brand && !norm(r.name).startsWith(norm(brand)) ? `${brand} ${r.name}` : r.name;
  return {
    key: productKey(shop, r.product_url),
    name,
    sizeText: r.quantity ?? "",
    buy,
    bundleCents,
    regularCents: regular,
    label: offerLabel(r),
    from: r.valid_from?.slice(0, 10) ?? null,
    until: r.valid_until?.slice(0, 10) ?? null,
    estimated: !!r.valid_until_estimated,
  };
}

/** Is het zelfde product: zelfde naam (zonder leestekens) en, als beide het noemen, dezelfde inhoud. */
function sameProduct(p: Product, o: Offer): boolean {
  if (norm(p.name) !== norm(o.name)) return false;
  const size = parseSize(o.sizeText, o.name);
  if (!size || !p.size) return true;
  return size.unit === p.size.unit && Math.abs(size.qty - p.size.qty) <= p.size.qty * 0.02;
}

/** De actie die bij een catalogusproduct hoort: op artikelnummer, anders op naam en inhoud. */
export type OfferIndex = { byKey: Map<string, Offer>; byName: Map<string, Offer[]> };

export function indexOffers(offers: Offer[]): OfferIndex {
  const byKey = new Map<string, Offer>();
  const byName = new Map<string, Offer[]>();
  for (const o of offers) {
    if (o.key) byKey.set(o.key, o);
    const n = norm(o.name);
    byName.set(n, [...(byName.get(n) ?? []), o]);
  }
  return { byKey, byName };
}

export function findOffer(index: OfferIndex, p: Product): Offer | null {
  const key = productKey(p.shop, p.link);
  const hit = (key && index.byKey.get(key)) || index.byName.get(norm(p.name))?.find((o) => sameProduct(p, o));
  return hit || null;
}

/** Actie op een product, met wat het kost bij het aantal op de lijst. */
export type ProductOffer = Offer & {
  /** Prijs per stuk zonder actie (uit de catalogus of de actie) */
  regularCents: number;
  /** Geldt de actie bij dit aantal (1+1 gratis pas vanaf 2 stuks) */
  applied: boolean;
  /** Wat het aantal op de lijst kost, met de actie waar die geldt */
  lineCents: number;
  qty: number;
};

/** Wat `qty` stuks kosten: volle bundels tegen de actieprijs, de rest tegen de gewone prijs. */
export function offerCost(o: Pick<Offer, "buy" | "bundleCents">, regularCents: number, qty: number): number {
  const bundles = Math.floor(qty / o.buy);
  return bundles * o.bundleCents + (qty - bundles * o.buy) * regularCents;
}

/**
 * Product met de actie verrekend voor `qty` stuks: priceCents en perUnitCents worden de gemiddelde prijs per stuk
 * die Marc betaalt, zodat de vergelijking (per liter, kilo of stuk) en de totalen de actie meenemen. Een actie die
 * niets scheelt ten opzichte van de catalogusprijs (de winkel toont de actieprijs al) wordt genegeerd.
 */
export function withOffer<T extends Product>(p: T, offer: Offer | null, qty = 1): T & { offer?: ProductOffer } {
  if (!offer) return p;
  const regular = Math.max(p.priceCents, offer.regularCents ?? 0);
  if (offer.bundleCents >= regular * offer.buy) return p;
  const n = Math.max(1, Math.floor(qty));
  const lineCents = offerCost(offer, regular, n);
  const each = Math.round(lineCents / n);
  return {
    ...p,
    priceCents: each,
    perUnitCents: p.size ? Math.round(each / p.size.qty) : null,
    offer: { ...offer, regularCents: regular, applied: n >= offer.buy, lineCents, qty: n },
  };
}

/** Wat een regel kost: met actie het bedrag aan de kassa, anders prijs maal aantal. */
export function lineCost(p: Product & { offer?: ProductOffer }, qty: number): number {
  return p.offer && p.offer.qty === qty ? p.offer.lineCents : p.priceCents * qty;
}

/** Tip als een actie pas bij meer stuks geldt: "Neem er 2: 1+1 gratis, €1,10 per stuk". */
export function dealHint(p: Product & { offer?: ProductOffer }): string | null {
  const o = p.offer;
  if (!o || o.applied) return null;
  return `Neem er ${o.buy}: ${o.label}, ${euro(Math.round(o.bundleCents / o.buy))} per stuk`;
}

/** "t/m 7 dec" bij de actie. */
export function untilLabel(o: Pick<Offer, "until">): string | null {
  if (!o.until) return null;
  const d = new Date(`${o.until}T12:00:00Z`);
  return `t/m ${new Intl.DateTimeFormat("nl-NL", { day: "numeric", month: "short", timeZone: "UTC" }).format(d).replace(/\./g, "")}`;
}
