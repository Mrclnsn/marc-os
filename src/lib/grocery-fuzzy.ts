/*
 * Ruimer zoeken in Boodschappen (3 december): meervoud en verkleinwoord, synoniemen en tikfouten.
 * Puur en zonder database, getest in src/lib/test/grocery-fuzzy.test.ts.
 */

/** Woorden die hetzelfde betekenen in het schap; vul gerust aan als Marc iets mist. */
const SYNONYM_GROUPS = [
  ["pils", "pilsener", "pilsner"],
  ["friet", "patat", "frites"],
  ["yoghurt", "yogurt"],
  ["toiletpapier", "wcpapier"],
  ["wasmiddel", "waspoeder"],
  ["afwasmiddel", "vaatwasmiddel"],
  ["aardappel", "aardappels", "aardappelen", "piepers"],
  ["cola", "coke"],
  ["kaas", "kazen"],
  ["ei", "eieren"],
  ["sinaasappel", "sinaasappels", "jus"],
  ["mayonaise", "mayo"],
  ["courgette", "courgettes"],
];

const SYNONYMS = new Map<string, string[]>();
for (const group of SYNONYM_GROUPS) for (const w of group) SYNONYMS.set(w, group.filter((x) => x !== w));

const VOWEL = "aeiou";

/** Enkelvoud van een Nederlands meervoud of verkleinwoord: "tomaten" → "tomaat", "kipfilets" → "kipfilet", "broodjes" → "brood". */
export function singulars(t: string): string[] {
  const out = new Set<string>();
  const add = (s: string) => s.length >= 3 && s !== t && out.add(s);
  for (const suffix of ["tjes", "etjes", "jes", "tje", "je"]) if (t.endsWith(suffix)) add(t.slice(0, -suffix.length));
  if (t.endsWith("s")) add(t.slice(0, -1));
  if (t.endsWith("en")) {
    const base = t.slice(0, -2);
    add(base);
    // "tomaten" → "tomaat", "bonen" → "boon": klinker verdubbelen in een open lettergreep
    const m = /([^aeiou])([aeiou])([^aeiou])$/.exec(base);
    if (m && VOWEL.includes(m[2]!)) add(`${base.slice(0, -2)}${m[2]}${m[2]}${m[3]}`);
    // "flessen" → "fles": dubbele medeklinker terug naar één
    if (/([^aeiou])\1$/.test(base)) add(base.slice(0, -1));
  }
  return [...out];
}

/** Alle vormen waarin een zoekwoord in een productnaam kan staan: zelf, meervoud, enkelvoud en synoniemen. */
export function variants(t: string): string[] {
  const out = new Set<string>([t, `${t}s`, `${t}en`, ...singulars(t)]);
  for (const v of [...out]) for (const s of SYNONYMS.get(v) ?? []) out.add(s);
  return [...out];
}

/** Bewerkingsafstand (Damerau, ook twee letters omgedraaid), met vroeg stoppen boven max. */
export function editDistance(a: string, b: string, max = 2): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const rows: number[][] = [Array.from({ length: b.length + 1 }, (_, j) => j)];
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(rows[i - 1]![j]! + 1, row[j - 1]! + 1, rows[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, rows[i - 2]![j - 2]! + 1);
      row.push(v);
      best = Math.min(best, v);
    }
    if (best > max) return max + 1;
    rows.push(row);
  }
  return rows[a.length]![b.length]!;
}

/** Hoeveel tikfouten mogen: korte woorden geen, tot 7 letters één, langer twee. */
export function allowedTypos(word: string): number {
  if (word.length < 4) return 0;
  return word.length < 8 ? 1 : 2;
}

/**
 * Het woord uit het assortiment dat Marc waarschijnlijk bedoelde ("heinken" → "heineken"), of null.
 * Bij gelijke afstand wint het woord dat het vaakst voorkomt.
 */
export function correctWord(t: string, vocab: Map<string, number>): string | null {
  const max = allowedTypos(t);
  if (!max) return null;
  let best: { w: string; d: number; n: number } | null = null;
  for (const [w, n] of vocab) {
    if (w[0] !== t[0] && w[1] !== t[1]) continue; // eerste of tweede letter klopt bijna altijd
    const d = editDistance(t, w, max);
    if (d > max) continue;
    if (!best || d < best.d || (d === best.d && n > best.n)) best = { w, d, n };
  }
  return best?.w ?? null;
}

const vocabCache = new WeakMap<object, Map<string, number>>();

/** Alle woorden (3 letters of meer) in een lijst producten, met hoe vaak ze voorkomen; per lijst onthouden. */
export function vocabulary(products: { words: string[] }[]): Map<string, number> {
  const cached = vocabCache.get(products);
  if (cached) return cached;
  const vocab = new Map<string, number>();
  for (const p of products) for (const w of p.words) if (w.length >= 3 && !/\d/.test(w)) vocab.set(w, (vocab.get(w) ?? 0) + 1);
  vocabCache.set(products, vocab);
  return vocab;
}
