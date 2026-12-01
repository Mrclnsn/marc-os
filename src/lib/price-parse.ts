/**
 * Prijs, titel en afbeelding uit de HTML van een productpagina (1 december).
 * Volgorde: JSON-LD (schema.org Product/Offer), dan meta-tags (product:price:amount, og:price:amount,
 * itemprop="price"). Geen pakketten: alleen tekst, zodat het ook in tests werkt.
 */

export type ParsedProduct = {
  title: string | null;
  imageUrl: string | null;
  priceCents: number | null;
  currency: string | null;
  available: boolean | null;
  ean: string | null;
  siteName: string | null;
};

/** "1.299,00", "1299.00", "€ 49,95", 49.95 → centen */
export function priceToCents(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) && v > 0 ? Math.round(v * 100) : null;
  if (typeof v !== "string") return null;
  let s = v.replace(/[^\d.,-]/g, "");
  if (!s) return null;
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  if (lastComma > lastDot) s = s.replace(/\./g, "").replace(",", "."); // 1.299,00
  else s = s.replace(/,/g, ""); // 1,299.00 of 1299.00
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null;
}

const decode = (s: string) =>
  s
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .trim();

function meta(html: string, names: string[]): string | null {
  for (const name of names) {
    const esc = name.replace(/[.*+?^${}()|[\]\\:]/g, "\\$&");
    const a = new RegExp(`<meta[^>]+(?:property|name|itemprop)=["']${esc}["'][^>]*content=["']([^"']*)["']`, "i").exec(html);
    if (a?.[1]) return decode(a[1]);
    const b = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name|itemprop)=["']${esc}["']`, "i").exec(html);
    if (b?.[1]) return decode(b[1]);
  }
  return null;
}

type Json = Record<string, unknown>;

/** Alle objecten uit de JSON-LD-blokken, ook in @graph en lijsten. */
function jsonLd(html: string): Json[] {
  const out: Json[] = [];
  const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  const walk = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") {
      out.push(v as Json);
      const g = (v as Json)["@graph"];
      if (g) walk(g);
    }
  };
  while ((m = re.exec(html))) {
    try {
      walk(JSON.parse(m[1]!.trim()));
    } catch {
      // Kapotte JSON-LD komt voor; dan de meta-tags
    }
  }
  return out;
}

const isType = (o: Json, t: string) => {
  const v = o["@type"];
  return v === t || (Array.isArray(v) && v.includes(t));
};

function firstOffer(offers: unknown): Json | null {
  if (!offers) return null;
  if (Array.isArray(offers)) {
    const list = offers.filter((o): o is Json => !!o && typeof o === "object");
    // Laagste prijs als er meer aanbiedingen zijn (bijv. verkopers op bol)
    return list.sort((a, b) => (priceToCents(a.price ?? a.lowPrice) ?? 1e12) - (priceToCents(b.price ?? b.lowPrice) ?? 1e12))[0] ?? null;
  }
  return typeof offers === "object" ? (offers as Json) : null;
}

export function parseProduct(html: string): ParsedProduct {
  const out: ParsedProduct = { title: null, imageUrl: null, priceCents: null, currency: null, available: null, ean: null, siteName: null };
  const product = jsonLd(html).find((o) => isType(o, "Product") || isType(o, "ProductGroup"));
  if (product) {
    out.title = typeof product.name === "string" ? decode(product.name) : null;
    const img = product.image;
    out.imageUrl = typeof img === "string" ? img : Array.isArray(img) && typeof img[0] === "string" ? img[0] : img && typeof img === "object" && typeof (img as Json).url === "string" ? ((img as Json).url as string) : null;
    const gtin = product.gtin13 ?? product.gtin ?? product.ean ?? product.gtin14 ?? product.mpn;
    out.ean = typeof gtin === "string" || typeof gtin === "number" ? String(gtin) : null;
    const offer = firstOffer(product.offers);
    if (offer) {
      out.priceCents = priceToCents(offer.price ?? offer.lowPrice ?? (offer.priceSpecification as Json | undefined)?.price);
      out.currency = typeof offer.priceCurrency === "string" ? offer.priceCurrency : null;
      const av = offer.availability;
      if (typeof av === "string") out.available = !/OutOfStock|SoldOut|Discontinued/i.test(av);
    }
  }
  out.title ??= meta(html, ["og:title", "twitter:title"]) ?? (/<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1] ? decode(/<title[^>]*>([^<]*)<\/title>/i.exec(html)![1]!) : null);
  out.imageUrl ??= meta(html, ["og:image", "twitter:image"]);
  out.priceCents ??= priceToCents(meta(html, ["product:price:amount", "og:price:amount", "price"]));
  out.currency ??= meta(html, ["product:price:currency", "og:price:currency", "priceCurrency"]);
  out.siteName = meta(html, ["og:site_name"]);
  if (out.currency && out.currency !== "EUR") out.priceCents = null; // alleen euro's vergelijken
  return out;
}

const SHOPS: Record<string, string> = {
  "bol.com": "bol",
  "coolblue.nl": "Coolblue",
  "coolblue.be": "Coolblue",
  "mediamarkt.nl": "MediaMarkt",
  "amazon.nl": "Amazon",
  "amazon.de": "Amazon.de",
  "alternate.nl": "Alternate",
  "azerty.nl": "Azerty",
  "megekko.nl": "Megekko",
  "ikea.com": "IKEA",
  "decathlon.nl": "Decathlon",
  "zalando.nl": "Zalando",
  "wehkamp.nl": "Wehkamp",
  "fonq.nl": "fonQ",
  "blokker.nl": "Blokker",
  "hema.nl": "HEMA",
  "praxis.nl": "Praxis",
  "gamma.nl": "GAMMA",
  "karwei.nl": "KARWEI",
  "apple.com": "Apple",
  "bcc.nl": "BCC",
  "expert.nl": "Expert",
  "belsimpel.nl": "Belsimpel",
};

/** Winkelnaam uit de link: bekende winkels bij naam, anders het domein. */
export function shopName(url: string, siteName?: string | null): string {
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    for (const [d, name] of Object.entries(SHOPS)) if (host === d || host.endsWith(`.${d}`)) return name;
    return siteName?.trim() || host;
  } catch {
    return siteName?.trim() || url;
  }
}

/** Zoeklinks om dezelfde wens goedkoper te vinden (prijsvergelijkers en grote winkels). */
export function compareLinks(q: string): { label: string; url: string }[] {
  const e = encodeURIComponent(q.trim());
  return [
    { label: "Tweakers Pricewatch", url: `https://tweakers.net/zoeken/?keyword=${e}` },
    { label: "Kieskeurig", url: `https://www.kieskeurig.nl/search?q=${e}` },
    { label: "Google Shopping", url: `https://www.google.com/search?tbm=shop&q=${e}` },
    { label: "bol", url: `https://www.bol.com/nl/nl/s/?searchtext=${e}` },
    { label: "Coolblue", url: `https://www.coolblue.nl/zoeken?query=${e}` },
    { label: "Amazon", url: `https://www.amazon.nl/s?k=${e}` },
  ];
}
