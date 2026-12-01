/**
 * Boodschappen (1 december): producten van AH, Jumbo en Lidl matchen met wat er op de lijst staat,
 * prijs per kilo, liter of stuk uitrekenen en goedkopere alternatieven vinden. Zonder database
 * (ook te testen met scripts/tests/grocery.test.ts).
 */

export const SHOPS = {
  ah: { label: "AH", base: "https://www.ah.nl/producten/product/" },
  jumbo: { label: "Jumbo", base: "https://www.jumbo.com/producten/" },
  lidl: { label: "Lidl", base: "https://boodschaapje.nl/product/" },
} as const;
export type Shop = keyof typeof SHOPS;
export const SHOP_KEYS = Object.keys(SHOPS) as Shop[];

/** Product zoals het in de catalogus staat (Checkjebon-formaat): naam, link, prijs in euro, inhoud. */
export type RawProduct = { n: string; l: string; p: number; s: string };

export type Unit = "kg" | "l" | "st";
export type Size = { qty: number; unit: Unit };

export type Product = {
  shop: Shop;
  name: string;
  link: string;
  priceCents: number;
  sizeText: string;
  size: Size | null;
  /** Prijs per kg, liter of stuk in centen */
  perUnitCents: number | null;
  words: string[];
};

export const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const num = (s: string) => Number(s.replace(",", "."));
const UNIT: Record<string, [Unit, number]> = {
  kg: ["kg", 1],
  kilo: ["kg", 1],
  g: ["kg", 0.001],
  gr: ["kg", 0.001],
  gram: ["kg", 0.001],
  l: ["l", 1],
  ltr: ["l", 1],
  liter: ["l", 1],
  cl: ["l", 0.01],
  ml: ["l", 0.001],
};
const AMOUNT = String.raw`(\d+(?:[.,]\d+)?)\s*(kg|kilo|gram|gr|g|liter|ltr|l|cl|ml)\b`;

/** Inhoud uit "6 x 0,33 l", "500 g", "1.5 L", "per stuk", "4 stuks", of anders uit de naam ("Pils 24x330ML", "4-pack"). */
export function parseSize(sizeText: string, name = ""): Size | null {
  const tryOne = (raw: string): Size | null => {
    const s = raw.toLowerCase().replace(/×/g, "x");
    let m = new RegExp(String.raw`(\d+)\s*x\s*${AMOUNT}`).exec(s);
    if (m) {
      const [u, f] = UNIT[m[3]!]!;
      return { qty: Number(m[1]) * num(m[2]!) * f, unit: u };
    }
    m = new RegExp(AMOUNT).exec(s);
    if (m) {
      const [u, f] = UNIT[m[2]!]!;
      const pack = /(\d+)\s*-?\s*(?:pack|pak)\b/.exec(s);
      return { qty: num(m[1]!) * f * (pack ? Number(pack[1]) : 1), unit: u };
    }
    m = /(\d+)\s*(?:stuks|stuk|st)\b/.exec(s);
    if (m) return { qty: Number(m[1]), unit: "st" };
    if (/per stuk/.test(s)) return { qty: 1, unit: "st" };
    return null;
  };
  // "6 Stuks" in de naam wint van een gewicht (eieren, broodjes)
  const pieces = /(\d+)\s*(?:stuks|stuk|st)\b/i.exec(name);
  if (pieces && !/\d+\s*(?:stuks|stuk|st)\b|per stuk/i.test(sizeText)) return { qty: Number(pieces[1]), unit: "st" };
  const fromSize = sizeText ? tryOne(sizeText) : null;
  // "4-pack" in de naam bij een inhoud per stuk (Lidl): vermenigvuldigen
  if (fromSize && fromSize.unit !== "st" && !/x/i.test(sizeText)) {
    const pack = /(\d+)\s*-?\s*(?:pack|pak)\b/i.exec(name);
    if (pack) return { qty: fromSize.qty * Number(pack[1]), unit: fromSize.unit };
  }
  const out = fromSize ?? tryOne(name);
  return out && out.qty > 0 ? out : null;
}

export function toProduct(shop: Shop, r: RawProduct): Product | null {
  if (!r?.n || !(r.p >= 0.1)) return null; // displays en verpakking van 1 cent weg
  const size = parseSize(r.s ?? "", r.n);
  const priceCents = Math.round(r.p * 100);
  return {
    shop,
    name: r.n,
    link: SHOPS[shop].base + r.l,
    priceCents,
    sizeText: r.s || (size ? sizeLabel(size) : ""),
    size,
    perUnitCents: size ? Math.round(priceCents / size.qty) : null,
    words: norm(r.n).split(" "),
  };
}

export function sizeLabel(s: Size): string {
  if (s.unit === "st") return `${s.qty} st`;
  if (s.unit === "kg") return s.qty < 1 ? `${Math.round(s.qty * 1000)} g` : `${String(Math.round(s.qty * 100) / 100).replace(".", ",")} kg`;
  return s.qty < 1 ? `${Math.round(s.qty * 1000)} ml` : `${String(Math.round(s.qty * 100) / 100).replace(".", ",")} l`;
}

export const UNIT_LABEL: Record<Unit, string> = { kg: "per kilo", l: "per liter", st: "per stuk" };

const STOP = new Set(["de", "het", "een", "en", "van", "met", "voor", "of", "in", "op", "aan", "zak", "pak", "fles", "blik", "stuks", "stuk", "st", "x", "ca", "verse", "vers"]);
const QTY_TOKEN = /^\d+([.,]\d+)?(kg|g|gr|gram|l|ltr|liter|cl|ml|x|st|stuks|pack)?$/;
const UNIT_WORDS = new Set(["kg", "kilo", "g", "gr", "gram", "l", "ltr", "liter", "cl", "ml", "eetlepel", "eetlepels", "el", "theelepel", "theelepels", "tl", "snufje", "teen", "teentjes", "tenen", "blikje", "blikjes", "flesje", "flesjes", "pakje", "pakjes", "bosje", "plak", "plakken", "pot", "potje", "potjes", "zakje", "zakjes", "pakken", "flessen", "blikken", "doos", "doosje"]);

/** Zoekwoorden uit wat er op de lijst staat: zonder hoeveelheden, eenheden en kleine woordjes. */
export function queryTokens(q: string): string[] {
  return norm(q)
    .split(" ")
    .filter((w) => w && !STOP.has(w) && !UNIT_WORDS.has(w) && !QTY_TOKEN.test(w));
}

/** Gewenste hoeveelheid uit de lijst ("1 liter", "500 g"), om het juiste formaat te kunnen kiezen. */
export function wantedSize(text: string): Size | null {
  const m = new RegExp(AMOUNT).exec(text.toLowerCase());
  if (!m) return null;
  const [u, f] = UNIT[m[2]!]!;
  return { qty: num(m[1]!) * f, unit: u };
}

/** 0 = alle woorden als heel woord, 1 = als begin van een woord, 2 = als eind van een woord (samenstelling), -1 = geen match. */
export function matchTier(tokens: string[], words: string[]): number {
  let tier = 0;
  for (const t of tokens) {
    if (words.includes(t) || words.includes(`${t}s`) || words.includes(`${t}en`) || (t.endsWith("en") && words.includes(t.slice(0, -2)))) continue;
    if (words.some((w) => w.startsWith(t))) {
      tier = Math.max(tier, 1);
      continue;
    }
    if (t.length >= 4 && words.some((w) => w.endsWith(t))) {
      tier = Math.max(tier, 2);
      continue;
    }
    return -1;
  }
  return tier;
}

export type Candidate = Product & { tier: number; head: boolean };

const SIZE_WORD = /^(\d+([.,]\d+)?)(kg|g|gr|gram|l|ltr|liter|cl|ml|x|st|stuks|pack)?$|^(kg|g|gr|l|ml|cl|x|st|stuks|stuk|pack|ll|m|xl|xxl)$/;
const SHOP_WORDS = new Set(["ah", "jumbo", "lidl", "biologisch", "bio", "excellent", "basic", "huismerk"]);

/** Woorden die een ander soort product maken als Marc ze niet zelf typte: "melk" is geen chocolademelk of melkkoek. */
const OTHER_KIND = new Set(
  "choco chocolade chocomel chips koek koeken koekjes biscuit biscuits digestive wafels maiswafels rijstwafels crackers cracker saus pizza houtovenpizza snack snacks kattenvoer hondenvoer kat hond kitten puppy spread shampoo zeep reep repen ijs toetje pudding drink drank siroop spaghetti macaroni spinazie mix kruiden kruidenmix smaak poeder bouillon soep salade tosti broodje wrap wraps blokjes stengels sticks hagelslag vlokken dip dressing marinade bonbons drop snoep gebak taart cake muffin muffins candy creme cream".split(" "),
);

/** Samenstellingen: "pastasaus", "aardappelchips", "roomboterkoek". */
const OTHER_SUFFIX = ["saus", "chips", "koek", "koekjes", "wafels", "pizza", "snack", "soep", "salade", "spread", "voer", "drank", "reep", "taart", "mix"];

/** Gaat het product óver het gezochte (het laatste zoekwoord is een van de laatste twee echte woorden)? "Halfvolle melk" wel, "Melk chocolade" niet. */
function isHead(tokens: string[], words: string[]): boolean {
  // "Wortel erwt met kipfilet" gaat over wortel en erwt: alleen de woorden vóór "met" tellen
  const cut = words.indexOf("met");
  const content = (cut > 0 ? words.slice(0, cut) : words).filter((w) => !SIZE_WORD.test(w) && !SHOP_WORDS.has(w));
  const last = tokens[tokens.length - 1]!;
  return content.slice(-2).some((w) => w === last || w.startsWith(last) || (last.length >= 4 && w.endsWith(last)));
}

/**
 * Kandidaten voor een regel van de lijst in één winkel, beste eerst:
 * eerst hoe goed de naam past (heel woord > begin > samenstelling), dan of het product erover gaat
 * (hoofdwoord achteraan), dan de eenheid die daar het vaakst bij hoort (liter bij melk), en dan per kilo,
 * liter of stuk het goedkoopst.
 */
export function candidates(products: Product[], query: string, limit = 8, want: Size | null = null): Candidate[] {
  const tokens = queryTokens(query);
  if (!tokens.length) return [];
  const hits: Candidate[] = [];
  for (const p of products) {
    const tier = matchTier(tokens, p.words);
    if (tier < 0) continue;
    const other = p.words.some((w) => !tokens.includes(w) && (OTHER_KIND.has(w) || (w.length > 6 && OTHER_SUFFIX.some((o) => w.endsWith(o) && !tokens.some((t) => t.endsWith(o))))));
    hits.push({ ...p, tier: other ? tier + 1 : tier, head: isHead(tokens, p.words) && !other });
  }
  if (!hits.length) return [];
  const rank = (h: Candidate) => h.tier * 2 + (h.head ? 0 : 1);
  const best = Math.min(...hits.map(rank));
  const top = hits.filter((h) => rank(h) === best);
  const units = new Map<string, number>();
  for (const h of top) if (h.size) units.set(h.size.unit, (units.get(h.size.unit) ?? 0) + 1);
  const unit = [...units].sort((a, b) => b[1] - a[1])[0]?.[0];
  const key = (h: Candidate) => (unit && h.size?.unit === unit ? h.perUnitCents! : Number.POSITIVE_INFINITY);
  top.sort((a, b) => key(a) - key(b) || a.priceCents - b.priceCents || a.name.length - b.name.length);
  // Geen voordeelverpakking van 24 stuks als je één pak nodig hebt: bij een gevraagde hoeveelheid de goedkoopste
  // verpakking die genoeg is, anders de goedkoopste verpakking binnen 25% van de beste prijs per eenheid.
  const bestPU = top[0] && unit && top[0].size?.unit === unit ? top[0].perUnitCents! : null;
  let lead: Candidate | undefined;
  if (want && unit === want.unit) {
    lead = top.filter((h) => h.size?.unit === want.unit && h.size.qty >= want.qty * 0.8).sort((a, b) => a.priceCents - b.priceCents)[0];
  }
  if (!lead && bestPU != null) {
    lead = top.filter((h) => h.size?.unit === unit && h.perUnitCents! <= bestPU * 1.25).sort((a, b) => a.priceCents - b.priceCents)[0];
  }
  if (lead && lead !== top[0]) {
    top.splice(top.indexOf(lead), 1);
    top.unshift(lead);
  }
  return top.slice(0, limit);
}

/** Merk = eerste woord van de productnaam, als Marc dat zelf typte ("Amstel pils"). */
export function brandIn(query: string, product: Product): string | null {
  const first = product.words[0];
  if (!first || first.length < 3 || ["ah", "jumbo", "lidl"].includes(first)) return null;
  return queryTokens(query).includes(first) ? first : null;
}

export type Swap = { from: Product; to: Product; savingPct: number; unit: Unit };

/**
 * Ruilvoorstel: Marc vraagt om een merk ("Amstel pils"); bestaat hetzelfde zonder dat merk (pils) minstens 15%
 * goedkoper per liter of kilo bij een van de winkels, dan stelt Marc OS dat voor.
 */
export function swapSuggestion(byShop: Record<string, Product[]>, query: string, chosen: Product): Swap | null {
  const brand = brandIn(query, chosen);
  if (!brand || !chosen.size || chosen.perUnitCents == null) return null;
  const generic = queryTokens(query).filter((t) => t !== brand).join(" ");
  if (!generic) return null;
  let best: Product | null = null;
  for (const shop of SHOP_KEYS) {
    for (const c of candidates(byShop[shop] ?? [], generic, 12)) {
      if (c.tier > 0 || !c.head || c.words[0] === brand || c.size?.unit !== chosen.size.unit || c.perUnitCents == null) continue;
      if (!best || c.perUnitCents < best.perUnitCents!) best = c;
    }
  }
  if (!best) return null;
  const savingPct = Math.round((1 - best.perUnitCents! / chosen.perUnitCents) * 100);
  return savingPct >= 15 ? { from: chosen, to: best, savingPct, unit: chosen.size.unit } : null;
}

/** "500 g gehakt" → { amount: "500 g", name: "gehakt" }, met schalen voor porties. */
export function parseIngredient(line: string, factor = 1): { name: string; amount: string | null } {
  const s = line.replace(/^[-*•\s]+/, "").trim();
  const m = /^(\d+(?:[.,]\d+)?|\d+\/\d+|½|¼)\s*(kg|kilo|gram|gr|g|liter|ltr|l|cl|ml|el|eetlepels?|tl|theelepels?|stuks?|st|teentjes?|tenen|blikjes?|blik|zakjes?|pakjes?|bosjes?|plakken|plakjes?|potjes?|pot|flesjes?|fles|bakjes?|bak)?\.?\s+(.+)$/i.exec(s);
  if (!m) return { name: s, amount: null };
  const raw = m[1]!;
  const n = raw === "½" ? 0.5 : raw === "¼" ? 0.25 : raw.includes("/") ? Number(raw.split("/")[0]) / Number(raw.split("/")[1]) : num(raw);
  const scaled = Math.round(n * factor * 100) / 100;
  const amount = `${String(scaled).replace(".", ",")}${m[2] ? ` ${m[2]}` : ""}`;
  return { name: m[3]!.trim(), amount };
}
