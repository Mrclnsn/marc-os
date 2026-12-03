import "server-only";
import { asc, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { groceryCatalog, groceryChoices, recipes, shoppingItems, type Recipe, type ShoppingItem } from "@/db/schema";
import { today } from "./dates";
import {
  alignFormats,
  candidates,
  cheapestOf,
  norm,
  parseIngredient,
  SHOP_KEYS,
  SHOPS,
  sameFormat,
  swapSuggestion,
  toProduct,
  type Candidate,
  type Product,
  type RawProduct,
  type Shop,
  type Swap,
  wantedSize,
} from "./grocery-match";

export * from "./grocery-match";

/*
 * Recepten en boodschappen (1 december). Prijzen van AH, Jumbo en Lidl komen uit Checkjebon (open data,
 * dagelijks ververst; Lidl via boodschaapje.nl). Aanbiedingen (Bonus, folder) zitten er alleen in als de
 * winkel ze als prijs toont. Per regel van de lijst kiest Marc OS per winkel het best passende product,
 * en onthoudt het als Marc een ander kiest.
 */

const DATA_URL = process.env.GROCERY_DATA_URL ?? "https://raw.githubusercontent.com/supermarkt/checkjebon/main/data/supermarkets.json";

/* ---------------- Catalogus ---------------- */

export async function syncCatalog(): Promise<{ ok: boolean; counts: Record<string, number>; error?: string }> {
  try {
    const res = await fetch(DATA_URL, { signal: AbortSignal.timeout(90_000), headers: { "user-agent": "Marc OS boodschappen" } });
    if (!res.ok) throw new Error(`Prijzen ophalen mislukt (HTTP ${res.status}).`);
    const data = (await res.json()) as { n: string; d: RawProduct[] }[];
    const counts: Record<string, number> = {};
    for (const shop of SHOP_KEYS) {
      const s = data.find((x) => x.n === shop);
      if (!s?.d?.length) continue;
      const products = s.d.filter((p) => p && typeof p.n === "string" && typeof p.p === "number" && p.p >= 0.1).map((p) => ({ n: p.n, l: String(p.l ?? ""), p: p.p, s: String(p.s ?? "") }));
      counts[shop] = products.length;
      await db
        .insert(groceryCatalog)
        .values({ shop, products, count: products.length, fetchedAt: new Date() })
        .onConflictDoUpdate({ target: groceryCatalog.shop, set: { products, count: products.length, fetchedAt: new Date() } });
    }
    cache = null;
    return { ok: Object.keys(counts).length > 0, counts, error: Object.keys(counts).length ? undefined : "Geen winkels in de gegevens gevonden." };
  } catch (e) {
    return { ok: false, counts: {}, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function catalogStatus() {
  const rows = await db.select({ shop: groceryCatalog.shop, count: groceryCatalog.count, fetchedAt: groceryCatalog.fetchedAt }).from(groceryCatalog);
  const oldest = rows.length ? new Date(Math.min(...rows.map((r) => r.fetchedAt.getTime()))) : null;
  return { shops: rows, fetchedAt: oldest, stale: !oldest || Date.now() - oldest.getTime() > 36 * 3600_000 };
}

let cache: { stamp: string; byShop: Record<Shop, Product[]> } | null = null;

/** Alle producten per winkel, in het geheugen zolang de catalogus niet verandert. */
export async function loadCatalog(): Promise<Record<Shop, Product[]>> {
  const stamps = await db.select({ shop: groceryCatalog.shop, at: groceryCatalog.fetchedAt }).from(groceryCatalog);
  const stamp = stamps.map((s) => `${s.shop}:${s.at.getTime()}`).sort().join("|");
  if (cache?.stamp === stamp) return cache.byShop;
  const rows = await db.select().from(groceryCatalog);
  const byShop = Object.fromEntries(SHOP_KEYS.map((s) => [s, [] as Product[]])) as Record<Shop, Product[]>;
  for (const r of rows) {
    if (!(r.shop in SHOPS)) continue;
    byShop[r.shop as Shop] = r.products.map((p) => toProduct(r.shop as Shop, p)).filter((p): p is Product => !!p);
  }
  cache = { stamp, byShop };
  return byShop;
}

/* ---------------- Lijst ---------------- */

const itemInput = z.object({
  name: z.string().trim().min(1).max(200),
  amount: z.string().trim().max(60).nullable().optional(),
  qty: z.number().int().min(1).max(99).optional(),
  recipeId: z.string().uuid().nullable().optional(),
});

export async function listItems() {
  return db.select().from(shoppingItems).orderBy(asc(shoppingItems.checked), asc(shoppingItems.sortOrder), asc(shoppingItems.createdAt));
}

/** Toevoegen; staat dezelfde naam er al (niet afgevinkt), dan gaat het aantal omhoog. */
export async function addItem(input: z.infer<typeof itemInput>) {
  const v = itemInput.parse(input);
  const open = (await listItems()).filter((i) => !i.checked);
  const same = open.find((i) => norm(i.name) === norm(v.name) && !v.amount && !i.amount);
  if (same) {
    const [row] = await db.update(shoppingItems).set({ qty: same.qty + (v.qty ?? 1) }).where(eq(shoppingItems.id, same.id)).returning();
    return row!;
  }
  const [{ max }] = (await db.select({ max: sql<number>`coalesce(max(${shoppingItems.sortOrder}), 0)::int` }).from(shoppingItems)) as [{ max: number }];
  const [row] = await db.insert(shoppingItems).values({ name: v.name, amount: v.amount ?? null, qty: v.qty ?? 1, recipeId: v.recipeId ?? null, sortOrder: max + 1 }).returning();
  return row!;
}

/** Meerdere regels in één keer ("melk, eieren, 2x brood" of één per regel). */
export async function addItems(text: string) {
  const parts = text
    .split(/\n|,|;/)
    .map((s) => s.trim())
    .filter(Boolean);
  const added: ShoppingItem[] = [];
  for (const p of parts) {
    const m = /^(\d{1,2})\s*x\s+(.+)$/i.exec(p) ?? /^(.+?)\s+x\s*(\d{1,2})$/i.exec(p);
    if (m) {
      const [qty, name] = /^\d/.test(m[1]!) ? [Number(m[1]), m[2]!] : [Number(m[2]), m[1]!];
      added.push(await addItem({ name, qty }));
    } else added.push(await addItem({ name: p }));
  }
  return added;
}

export async function updateItem(id: string, patch: { name?: string; amount?: string | null; qty?: number; checked?: boolean }) {
  const [row] = await db.update(shoppingItems).set(patch).where(eq(shoppingItems.id, id)).returning();
  if (!row) throw new Error("Regel niet gevonden.");
  return row;
}

export async function removeItem(id: string) {
  await db.delete(shoppingItems).where(eq(shoppingItems.id, id));
}

export async function clearChecked() {
  const rows = await db.delete(shoppingItems).where(eq(shoppingItems.checked, true)).returning({ id: shoppingItems.id });
  return rows.length;
}

/** Op id of naam, voor de assistent. */
export async function findItem(ref: string) {
  const all = await listItems();
  const hit = all.find((i) => i.id === ref) ?? all.find((i) => norm(i.name) === norm(ref)) ?? all.find((i) => norm(i.name).includes(norm(ref)));
  if (!hit) throw new Error(`"${ref}" staat niet op de lijst.`);
  return hit;
}

/* ---------------- Keuzes onthouden ---------------- */

export async function setChoice(query: string, shop: Shop, link: string, name: string) {
  const q = norm(query);
  await db
    .insert(groceryChoices)
    .values({ query: q, shop, link, name })
    .onConflictDoUpdate({ target: [groceryChoices.query, groceryChoices.shop], set: { link, name, updatedAt: new Date() } });
}

export async function clearChoice(query: string, shop: Shop) {
  await db.delete(groceryChoices).where(sql`${groceryChoices.query} = ${norm(query)} and ${groceryChoices.shop} = ${shop}`);
}

/* ---------------- Vergelijken ---------------- */

export type ShopPick = { product: Candidate | Product; chosen: boolean; sameFormat: boolean; alternatives: Candidate[] } | null;
export type ItemCompare = {
  item: { id: string; name: string; amount: string | null; qty: number; checked: boolean; recipeId: string | null };
  shops: Record<Shop, ShopPick>;
  cheapestShop: Shop | null;
  swap: Swap | null;
};

/** Per winkel het best passende product, in alle winkels in hetzelfde soort verpakking (appels met appels). */
function pickShops(byShop: Record<Shop, Product[]>, choices: Map<string, string>, name: string, amount: string | null): Record<Shop, ShopPick> {
  const want = wantedSize(amount ?? name);
  const pools = Object.fromEntries(SHOP_KEYS.map((s) => [s, candidates(byShop[s], name, 30, want)])) as Record<Shop, Candidate[]>;
  const fixed: Partial<Record<Shop, Product>> = {};
  for (const s of SHOP_KEYS) {
    const link = choices.get(`${norm(name)}|${s}`);
    const p = link ? byShop[s].find((x) => x.link === link) : undefined;
    if (p) fixed[s] = p;
  }
  const query = amount ? `${amount} ${name}` : name;
  const aligned = alignFormats(pools, query, fixed);
  return Object.fromEntries(
    SHOP_KEYS.map((s) => {
      const a = aligned[s];
      if (!a) return [s, null];
      const alternatives = [...a.alternatives].sort((x, y) => Number(sameFormat(a.product, y)) - Number(sameFormat(a.product, x))).slice(0, 5);
      return [s, { product: a.product, chosen: !!fixed[s], sameFormat: a.sameFormat, alternatives }];
    }),
  ) as Record<Shop, ShopPick>;
}

export async function compareNames(names: { id: string; name: string; amount: string | null; qty: number; checked: boolean; recipeId: string | null }[]) {
  const [byShop, choiceRows] = await Promise.all([loadCatalog(), db.select().from(groceryChoices)]);
  const choices = new Map(choiceRows.map((c) => [`${c.query}|${c.shop}`, c.link]));
  const items: ItemCompare[] = names.map((item) => {
    const shops = pickShops(byShop, choices, item.name, item.amount);
    const cheapestShop = cheapestOf(shops);
    const ref = cheapestShop ? shops[cheapestShop]!.product : null;
    return { item, shops, cheapestShop, swap: ref ? swapSuggestion(byShop, item.name, ref) : null };
  });
  const open = items.filter((i) => !i.item.checked);
  const totals = SHOP_KEYS.map((shop) => {
    const have = open.filter((i) => i.shops[shop]);
    return {
      shop,
      label: SHOPS[shop].label,
      cents: have.reduce((n, i) => n + i.shops[shop]!.product.priceCents * i.item.qty, 0),
      found: have.length,
      missing: open.length - have.length,
    };
  });
  const split = open.reduce((n, i) => n + (i.cheapestShop ? i.shops[i.cheapestShop]!.product.priceCents * i.item.qty : 0), 0);
  // Beste ene winkel: zo min mogelijk ontbrekend, dan het laagste totaal
  const bestShop = [...totals].filter((t) => t.found > 0).sort((a, b) => a.missing - b.missing || a.cents - b.cents)[0] ?? null;
  const catalogEmpty = SHOP_KEYS.every((s) => byShop[s].length === 0);
  return { items, totals, split, bestShop, catalogEmpty };
}

export async function compareList() {
  return compareNames(await listItems());
}

/**
 * Los zoeken: per winkel de beste producten voor een zoekterm. Het eerste product staat in alle winkels in
 * hetzelfde soort verpakking (sameFormat false als een winkel dat formaat niet heeft); daarna de rest.
 */
export async function searchProducts(q: string, perShop = 5) {
  const byShop = await loadCatalog();
  const want = wantedSize(q);
  const pools = Object.fromEntries(SHOP_KEYS.map((s) => [s, candidates(byShop[s], q, 30, want)])) as Record<Shop, Candidate[]>;
  const aligned = alignFormats(pools, q);
  return Object.fromEntries(
    SHOP_KEYS.map((s) => {
      const a = aligned[s];
      if (!a) return [s, []];
      const rest = [...a.alternatives].sort((x, y) => Number(sameFormat(a.product, y)) - Number(sameFormat(a.product, x)));
      return [s, [{ ...a.product, sameFormat: a.sameFormat }, ...rest.slice(0, perShop - 1).map((p) => ({ ...p, sameFormat: sameFormat(a.product, p) }))]];
    }),
  ) as Record<Shop, (Candidate & { sameFormat: boolean })[]>;
}

/* ---------------- Recepten ---------------- */

export const recipeInput = z.object({
  title: z.string().trim().min(1).max(200),
  servings: z.number().int().min(1).max(50).optional(),
  ingredients: z.string().max(10000).optional(),
  method: z.string().max(30000).nullable().optional(),
  prepMinutes: z.number().int().min(0).max(2000).nullable().optional(),
  tags: z.array(z.string().trim().toLowerCase().max(40)).max(20).optional(),
  url: z.string().trim().max(1000).nullable().optional(),
  notes: z.string().max(10000).nullable().optional(),
  favorite: z.boolean().optional(),
});
export type RecipeInput = z.infer<typeof recipeInput>;

export async function listRecipes() {
  return db.select().from(recipes).orderBy(desc(recipes.favorite), asc(recipes.title));
}

export async function getRecipe(id: string) {
  const [r] = await db.select().from(recipes).where(eq(recipes.id, id));
  return r ?? null;
}

export async function findRecipe(ref: string): Promise<Recipe> {
  if (/^[0-9a-f-]{36}$/i.test(ref)) {
    const r = await getRecipe(ref);
    if (r) return r;
  }
  const all = await listRecipes();
  const q = norm(ref);
  const hit = all.find((r) => norm(r.title) === q) ?? all.find((r) => norm(r.title).includes(q));
  if (!hit) throw new Error(`Geen recept gevonden voor "${ref}".`);
  return hit;
}

export async function saveRecipe(input: RecipeInput & { id?: string }) {
  const { id, ...rest } = input;
  const v = recipeInput.partial().parse(rest);
  if (id) {
    const [row] = await db.update(recipes).set({ ...v, updatedAt: new Date() }).where(eq(recipes.id, id)).returning();
    if (!row) throw new Error("Recept niet gevonden.");
    return row;
  }
  const full = recipeInput.parse(rest);
  const [row] = await db.insert(recipes).values(full).returning();
  return row!;
}

export async function deleteRecipe(id: string) {
  await db.delete(recipes).where(eq(recipes.id, id));
}

/** Wat iedereen in huis heeft: niet op de lijst zetten. */
const PANTRY = new Set(["zout", "peper", "zout en peper", "peper en zout", "water", "kraanwater"]);

/** Ingrediënten van een recept op de lijst, geschaald naar het aantal personen. */
export async function addRecipeToList(id: string, servings?: number) {
  const r = await getRecipe(id);
  if (!r) throw new Error("Recept niet gevonden.");
  const factor = servings ? servings / r.servings : 1;
  const lines = r.ingredients.split("\n").map((l) => l.trim()).filter(Boolean);
  const added: string[] = [];
  const skipped: string[] = [];
  for (const line of lines) {
    const { name, amount } = parseIngredient(line, factor);
    if (PANTRY.has(norm(name))) {
      skipped.push(name);
      continue;
    }
    await addItem({ name: name.slice(0, 200), amount, recipeId: r.id });
    added.push(amount ? `${amount} ${name}` : name);
  }
  await db.update(recipes).set({ lastCookedAt: today() }).where(eq(recipes.id, id));
  return { recipe: r.title, added, skipped };
}
