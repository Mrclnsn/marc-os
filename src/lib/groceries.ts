import "server-only";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { groceryCatalog, groceryChoices, groceryOffers, recipes, shoppingItems, shoppingLists, type Recipe, type ShoppingItem, type ShoppingList } from "@/db/schema";
import { addDaysIso, today } from "./dates";
import { copyName, DEFAULT_LIST_NAME, listInput, matchList, planTotals, reminderDue, sortLists, splitItems, type ListInput } from "./grocery-lists";
import { dealHint, findOffer, indexOffers, lineCost, OFFERS_API, offerPage, RETAILER, toOffer, withOffer, type Offer, type OfferIndex, type ProductOffer } from "./grocery-offers";
import { nowMinutes } from "./rhythm";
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
export * from "./grocery-lists";
export * from "./grocery-offers";

/*
 * Recepten en boodschappen (1 december). Prijzen van AH, Jumbo en Lidl komen uit Checkjebon (open data,
 * dagelijks ververst; Lidl via boodschaapje.nl). Aanbiedingen (Bonus, folder) zitten daar alleen in als de
 * winkel ze als prijs toont; daarnaast komen lopende acties (1+1 gratis, 25% korting) uit PrijsProfeet. Per regel van de lijst kiest Marc OS per winkel het best passende product,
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

/* ---------------- Aanbiedingen (3 december) ---------------- */

const PAGE_SIZE = 100;
const MAX_PAGES = 40;

/**
 * Lopende acties van AH, Jumbo en Lidl ophalen uit PrijsProfeet. Zonder key mag dat 30 keer per minuut, met
 * een gratis key (PRIJSPROFEET_API_KEY) 150 keer; daarom wacht de sync tussen de pagina's. Lukt een winkel
 * niet, dan blijven de acties van gisteren staan (verlopen acties vallen er bij het laden vanzelf af).
 */
export async function syncOffers(): Promise<{ ok: boolean; counts: Record<string, number>; error?: string }> {
  const key = process.env.PRIJSPROFEET_API_KEY?.trim();
  const pause = key ? 450 : 2100;
  const headers: Record<string, string> = { "user-agent": "MarcOS/1.0 (+https://os.marclonsain.nl)", accept: "application/json" };
  if (key) headers["x-api-key"] = key;
  const counts: Record<string, number> = {};
  const errors: string[] = [];
  const day = today();
  for (const shop of SHOP_KEYS) {
    try {
      const offers: Offer[] = [];
      for (let page = 1; page <= MAX_PAGES; page++) {
        if (page > 1 || shop !== SHOP_KEYS[0]) await new Promise((r) => setTimeout(r, pause));
        const url = `${OFFERS_API}/products/promotional/all?retailer=${RETAILER[shop]}&page=${page}&page_size=${PAGE_SIZE}`;
        const res = await fetch(url, { signal: AbortSignal.timeout(30_000), headers });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = offerPage.parse(await res.json());
        for (const row of body.products) {
          const o = toOffer(shop, row, day);
          if (o) offers.push(o);
        }
        if (page * PAGE_SIZE >= body.total || body.products.length === 0) break;
      }
      counts[shop] = offers.length;
      await db
        .insert(groceryOffers)
        .values({ shop, offers, count: offers.length, fetchedAt: new Date() })
        .onConflictDoUpdate({ target: groceryOffers.shop, set: { offers, count: offers.length, fetchedAt: new Date() } });
    } catch (e) {
      errors.push(`${SHOPS[shop].label}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  cache = null;
  return { ok: errors.length === 0, counts, error: errors.length ? `Aanbiedingen ophalen mislukt (${errors.join("; ")}).` : undefined };
}

let lastOfferTry = 0;

/** Acties verversen als ze ouder zijn dan 36 uur, hooguit één poging per uur (ook als de bron even niet bereikbaar is). */
export async function refreshOffersIfStale() {
  const { fetchedAt } = await offersStatus();
  if (fetchedAt && Date.now() - fetchedAt.getTime() < 36 * 3600_000) return;
  if (Date.now() - lastOfferTry < 3600_000) return;
  lastOfferTry = Date.now();
  await syncOffers();
}

export async function offersStatus() {
  const rows = await db.select({ shop: groceryOffers.shop, count: groceryOffers.count, fetchedAt: groceryOffers.fetchedAt }).from(groceryOffers);
  return { count: rows.reduce((n, r) => n + r.count, 0), fetchedAt: rows.length ? new Date(Math.min(...rows.map((r) => r.fetchedAt.getTime()))) : null };
}

type Catalog = Record<Shop, Product[]>;
let cache: { stamp: string; byShop: Catalog; offers: Record<Shop, OfferIndex> } | null = null;

/** Catalogus en acties samen, in het geheugen zolang geen van beide verandert. */
async function loadAll(): Promise<{ byShop: Catalog; offers: Record<Shop, OfferIndex> }> {
  const [stamps, offerStamps] = await Promise.all([
    db.select({ shop: groceryCatalog.shop, at: groceryCatalog.fetchedAt }).from(groceryCatalog),
    db.select({ shop: groceryOffers.shop, at: groceryOffers.fetchedAt }).from(groceryOffers),
  ]);
  const day = today();
  const stamp = [day, ...stamps.map((s) => `c${s.shop}:${s.at.getTime()}`), ...offerStamps.map((s) => `o${s.shop}:${s.at.getTime()}`)].sort().join("|");
  if (cache?.stamp === stamp) return cache;
  const [rows, offerRows] = await Promise.all([db.select().from(groceryCatalog), db.select().from(groceryOffers)]);
  const byShop = Object.fromEntries(SHOP_KEYS.map((s) => [s, [] as Product[]])) as Catalog;
  for (const r of rows) {
    if (!(r.shop in SHOPS)) continue;
    byShop[r.shop as Shop] = r.products.map((p) => toProduct(r.shop as Shop, p)).filter((p): p is Product => !!p);
  }
  const offers = Object.fromEntries(SHOP_KEYS.map((s) => [s, indexOffers([])])) as Record<Shop, OfferIndex>;
  for (const r of offerRows) {
    if (!(r.shop in SHOPS)) continue;
    // Verlopen acties tellen niet meer mee, ook als de nachtelijke sync een keer mislukt
    offers[r.shop as Shop] = indexOffers(r.offers.filter((o) => (!o.until || o.until >= day) && (!o.from || o.from <= day)));
  }
  cache = { stamp, byShop, offers };
  return cache;
}

/** Alle producten per winkel (zonder acties). */
export async function loadCatalog(): Promise<Catalog> {
  return (await loadAll()).byShop;
}

/* ---------------- Lijsten (3 december) ---------------- */

export type ListSummary = ShoppingList & { open: number; checked: number };

/** De vaste lijst; bestaat hij (nog) niet, dan wordt hij gemaakt. */
export async function defaultList(): Promise<ShoppingList> {
  const [row] = await db.select().from(shoppingLists).where(eq(shoppingLists.isDefault, true));
  if (row) return row;
  const [made] = await db.insert(shoppingLists).values({ name: DEFAULT_LIST_NAME, isDefault: true }).onConflictDoNothing().returning();
  return made ?? (await defaultList());
}

/** Alle lijsten met het aantal open en afgevinkte regels; afgesloten lijsten alleen met includeClosed. */
export async function listLists({ includeClosed = false } = {}): Promise<ListSummary[]> {
  await defaultList();
  const rows = await db
    .select({
      list: shoppingLists,
      open: sql<number>`count(${shoppingItems.id}) filter (where not ${shoppingItems.checked})::int`,
      checked: sql<number>`count(${shoppingItems.id}) filter (where ${shoppingItems.checked})::int`,
    })
    .from(shoppingLists)
    .leftJoin(shoppingItems, eq(shoppingItems.listId, shoppingLists.id))
    .where(includeClosed ? undefined : isNull(shoppingLists.closedAt))
    .groupBy(shoppingLists.id);
  return sortLists(rows.map((r) => ({ ...r.list, open: r.open, checked: r.checked })));
}

/** Lijst op id of naam ("verjaardag"); zonder verwijzing de vaste lijst. */
export async function resolveList(ref?: string | null): Promise<ShoppingList> {
  if (!ref?.trim()) return defaultList();
  const hit = matchList(await listLists({ includeClosed: true }), ref);
  if (!hit) throw new Error(`Geen boodschappenlijst gevonden voor "${ref}".`);
  return hit;
}

export async function getList(id: string) {
  const [row] = await db.select().from(shoppingLists).where(eq(shoppingLists.id, id));
  return row ?? null;
}

/** Nieuwe lijst: leeg, als kopie van een andere lijst (copyFrom) of met de ingrediënten van recepten. */
export async function createList(input: ListInput & { copyFrom?: string | null; recipeIds?: string[] }) {
  const v = listInput.parse(input);
  const [list] = await db.insert(shoppingLists).values({ name: v.name, forDate: v.forDate ?? null, remind: !!v.remind && !!v.forDate }).returning();
  if (input.copyFrom) {
    const from = await listItems(input.copyFrom);
    let order = 0;
    for (const i of from) await db.insert(shoppingItems).values({ listId: list!.id, name: i.name, amount: i.amount, qty: i.qty, recipeId: i.recipeId, sortOrder: ++order });
  }
  for (const r of input.recipeIds ?? []) await addRecipeToList(r, undefined, list!.id);
  return list!;
}

export async function updateList(id: string, patch: Partial<ListInput>) {
  const v = listInput.partial().parse(patch);
  const set: Partial<typeof shoppingLists.$inferInsert> = {};
  if (v.name !== undefined) set.name = v.name;
  if (v.forDate !== undefined) set.forDate = v.forDate;
  if (v.remind !== undefined) set.remind = v.remind;
  // Andere datum of herinnering: opnieuw herinneren
  if (v.forDate !== undefined || v.remind !== undefined) set.remindedAt = null;
  const [row] = await db.update(shoppingLists).set(set).where(eq(shoppingLists.id, id)).returning();
  if (!row) throw new Error("Lijst niet gevonden.");
  return row;
}

/** Afsluiten: naar Eerdere lijsten. De vaste lijst blijft altijd open. */
export async function closeList(id: string) {
  const list = await getList(id);
  if (!list) throw new Error("Lijst niet gevonden.");
  if (list.isDefault) throw new Error(`${list.name} is de vaste lijst en blijft open.`);
  await db.update(shoppingLists).set({ closedAt: new Date() }).where(eq(shoppingLists.id, id));
  return list;
}

export async function reopenList(id: string) {
  const [row] = await db.update(shoppingLists).set({ closedAt: null }).where(eq(shoppingLists.id, id)).returning();
  if (!row) throw new Error("Lijst niet gevonden.");
  return row;
}

/** Een afgesloten lijst echt weghalen, met de regels erop. */
export async function deleteList(id: string) {
  const list = await getList(id);
  if (!list) throw new Error("Lijst niet gevonden.");
  if (list.isDefault) throw new Error("De vaste lijst kan niet weg.");
  if (!list.closedAt) throw new Error("Sluit de lijst eerst af.");
  await db.delete(shoppingLists).where(eq(shoppingLists.id, id));
  return list;
}

/** Kopie van een lijst om opnieuw te gebruiken ("Verjaardag 2025" wordt "Verjaardag 2026"). */
export async function copyList(id: string, input?: Partial<ListInput>) {
  const from = await getList(id);
  if (!from) throw new Error("Lijst niet gevonden.");
  return createList({ name: input?.name ?? copyName(from.name, Number(today().slice(0, 4))), forDate: input?.forDate ?? null, remind: input?.remind ?? false, copyFrom: id });
}

/** Pushmelding de dag voor een lijst met datum (cron "blocks", elke 5 minuten). */
export async function listReminderMessages(): Promise<{ title: string; body: string; url: string; tag: string }[]> {
  const tomorrow = addDaysIso(today(), 1);
  const now = nowMinutes();
  const out: { title: string; body: string; url: string; tag: string }[] = [];
  for (const l of await listLists()) {
    if (!reminderDue(l, tomorrow, now, l.open)) continue;
    await db.update(shoppingLists).set({ remindedAt: new Date() }).where(eq(shoppingLists.id, l.id));
    out.push({ title: `Morgen: ${l.name}`, body: `Nog ${l.open} ${l.open === 1 ? "ding" : "dingen"} op de lijst.`, url: `/boodschappen?lijst=${l.id}`, tag: `lijst-${l.id}` });
  }
  return out;
}

/* ---------------- Regels ---------------- */

const itemInput = z.object({
  name: z.string().trim().min(1).max(200),
  amount: z.string().trim().max(60).nullable().optional(),
  qty: z.number().int().min(1).max(99).optional(),
  recipeId: z.string().uuid().nullable().optional(),
});

async function listIdOf(listId?: string | null) {
  return listId ?? (await defaultList()).id;
}

export async function listItems(listId?: string | null) {
  const id = await listIdOf(listId);
  return db.select().from(shoppingItems).where(eq(shoppingItems.listId, id)).orderBy(asc(shoppingItems.checked), asc(shoppingItems.sortOrder), asc(shoppingItems.createdAt));
}

/** Toevoegen; staat dezelfde naam er al (niet afgevinkt), dan gaat het aantal omhoog. */
export async function addItem(input: z.infer<typeof itemInput>, listId?: string | null) {
  const v = itemInput.parse(input);
  const id = await listIdOf(listId);
  const items = await listItems(id);
  const same = items.filter((i) => !i.checked).find((i) => norm(i.name) === norm(v.name) && !v.amount && !i.amount);
  if (same) {
    const [row] = await db.update(shoppingItems).set({ qty: Math.min(99, same.qty + (v.qty ?? 1)) }).where(eq(shoppingItems.id, same.id)).returning();
    return row!;
  }
  const max = items.reduce((n, i) => Math.max(n, i.sortOrder), 0);
  const [row] = await db.insert(shoppingItems).values({ listId: id, name: v.name, amount: v.amount ?? null, qty: v.qty ?? 1, recipeId: v.recipeId ?? null, sortOrder: max + 1 }).returning();
  return row!;
}

/** Meerdere regels in één keer ("melk, eieren, 2x brood" of één per regel). */
export async function addItems(text: string, listId?: string | null) {
  const id = await listIdOf(listId);
  const added: ShoppingItem[] = [];
  for (const p of splitItems(text)) added.push(await addItem(p, id));
  return added;
}

const itemPatch = z.object({
  name: z.string().trim().min(1, "Geef het product een naam.").max(200).optional(),
  amount: z.string().trim().max(60).nullable().optional(),
  qty: z.number().int().min(1).max(99).optional(),
  checked: z.boolean().optional(),
});

/** Uit de zoeklijst gekozen: de regel heet zoals Marc het intikte, met het gekozen product en de winkel vast. */
export async function addPicked(query: string, shop: Shop, link: string, listId?: string | null) {
  const { name, qty } = splitItems(query)[0] ?? { name: query };
  const row = await addItem({ name, qty }, listId);
  return setItemShop(row.id, shop, { link, name: "" });
}

export async function updateItem(id: string, patch: z.input<typeof itemPatch>) {
  const v = itemPatch.parse(patch);
  const [row] = await db
    .update(shoppingItems)
    .set({ ...v, ...(v.amount !== undefined ? { amount: v.amount || null } : {}) })
    .where(eq(shoppingItems.id, id))
    .returning();
  if (!row) throw new Error("Regel niet gevonden.");
  return row;
}

/**
 * Waar Marc een regel koopt (3 december). Met een product (link uit de catalogus) ligt ook het product vast en
 * onthoudt Marc OS het voor de volgende keer; zonder product kiest Marc OS bij die winkel het best passende.
 * shop null zet de regel terug op automatisch (de goedkoopste winkel).
 */
export async function setItemShop(id: string, shop: Shop | null, product?: { link: string; name: string } | null) {
  if (shop && !(shop in SHOPS)) throw new Error("Onbekende winkel.");
  const [item] = await db.select().from(shoppingItems).where(eq(shoppingItems.id, id));
  if (!item) throw new Error("Regel niet gevonden.");
  let picked: Product | null = null;
  if (product) {
    if (!shop) throw new Error("Kies een winkel bij het product.");
    const { byShop } = await loadAll();
    picked = byShop[shop].find((x) => x.link === product.link) ?? null;
    if (!picked) throw new Error("Dat product staat niet (meer) in het assortiment.");
    await setChoice(item.name, shop, picked.link, picked.name);
  }
  // Andere winkel zonder product: het eerder gekozen product hoort bij de oude winkel en vervalt
  const keep = !picked && shop && shop === item.shop ? { productLink: item.productLink, productName: item.productName } : null;
  const [row] = await db
    .update(shoppingItems)
    .set({ shop, productLink: picked?.link ?? keep?.productLink ?? null, productName: picked?.name ?? keep?.productName ?? null })
    .where(eq(shoppingItems.id, id))
    .returning();
  return row!;
}

export async function removeItem(id: string) {
  await db.delete(shoppingItems).where(eq(shoppingItems.id, id));
}

export async function clearChecked(listId?: string | null) {
  const id = await listIdOf(listId);
  const rows = await db.delete(shoppingItems).where(and(eq(shoppingItems.checked, true), eq(shoppingItems.listId, id))).returning({ id: shoppingItems.id });
  return rows.length;
}

/** Op id of naam, voor de assistent. */
export async function findItem(ref: string, listId?: string | null) {
  const all = await listItems(listId);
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

export type OfferProduct<T extends Product = Product> = T & { offer?: ProductOffer };
export type ShopPick = { product: OfferProduct<Candidate | Product>; chosen: boolean; sameFormat: boolean; alternatives: OfferProduct<Candidate>[] } | null;
type CompareInput = { id: string; name: string; amount: string | null; qty: number; checked: boolean; recipeId: string | null; shop?: string | null; productLink?: string | null; productName?: string | null };

export type ItemCompare = {
  item: CompareInput;
  /** Waar Marc het koopt als hij dat koos, anders null (automatisch) */
  shop: Shop | null;
  shops: Record<Shop, ShopPick>;
  cheapestShop: Shop | null;
  swap: Swap | null;
  /** Actie die pas bij meer stuks geldt, bij de goedkoopste winkel of een andere winkel met een actie */
  deal: { shop: Shop; text: string } | null;
};

/**
 * Per winkel het best passende product, in alle winkels in hetzelfde soort verpakking (appels met appels).
 * Acties tellen mee voor het aantal op de lijst: bij 1+1 gratis en 2 stuks is de prijs per stuk de helft.
 */
function pickShops(byShop: Catalog, offers: Record<Shop, OfferIndex>, choices: Map<string, string>, name: string, amount: string | null, qty: number, own?: { shop: Shop; link: string } | null): Record<Shop, ShopPick> {
  const want = wantedSize(amount ?? name);
  const deal = <T extends Product>(s: Shop, p: T) => withOffer(p, findOffer(offers[s], p), qty);
  const pools = Object.fromEntries(SHOP_KEYS.map((s) => [s, candidates(byShop[s], name, 30, want).map((p) => deal(s, p))])) as Record<Shop, OfferProduct<Candidate>[]>;
  const fixed: Partial<Record<Shop, Product>> = {};
  for (const s of SHOP_KEYS) {
    const link = own?.shop === s ? own.link : choices.get(`${norm(name)}|${s}`);
    const p = link ? byShop[s].find((x) => x.link === link) : undefined;
    if (p) fixed[s] = deal(s, p);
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

const shopOf = (s: string | null | undefined): Shop | null => (s && s in SHOPS ? (s as Shop) : null);

export async function compareNames(names: CompareInput[]) {
  const [{ byShop, offers }, choiceRows] = await Promise.all([loadAll(), db.select().from(groceryChoices)]);
  const choices = new Map(choiceRows.map((c) => [`${c.query}|${c.shop}`, c.link]));
  const items: ItemCompare[] = names.map((item) => {
    const shop = shopOf(item.shop);
    const own = shop && item.productLink ? { shop, link: item.productLink } : null;
    const shops = pickShops(byShop, offers, choices, item.name, item.amount, item.qty, own);
    const cheapestShop = cheapestOf(shops);
    const ref = cheapestShop ? shops[cheapestShop]!.product : null;
    return { item, shop, shops, cheapestShop, swap: ref ? swapSuggestion(byShop, item.name, ref) : null, deal: dealFor(shops, shop ?? cheapestShop) };
  });
  const open = items.filter((i) => !i.item.checked);
  // Appels met appels: een winkel die een product alleen in een ander formaat heeft (los blik waar de rest een
  // krat heeft) telt in het totaal als ontbrekend, anders lijkt die winkel onterecht goedkoper
  const totals = SHOP_KEYS.map((shop) => {
    const have = open.filter((i) => i.shops[shop]?.sameFormat);
    return {
      shop,
      label: SHOPS[shop].label,
      cents: have.reduce((n, i) => n + lineCost(i.shops[shop]!.product, i.item.qty), 0),
      offers: have.filter((i) => i.shops[shop]!.product.offer?.applied).length,
      found: have.length,
      missing: open.length - have.length,
      otherFormat: open.filter((i) => i.shops[shop] && !i.shops[shop]!.sameFormat).length,
    };
  });
  const split = open.reduce((n, i) => n + (i.cheapestShop ? lineCost(i.shops[i.cheapestShop]!.product, i.item.qty) : 0), 0);
  // Beste ene winkel: zo min mogelijk ontbrekend, dan het laagste totaal
  const bestShop = [...totals].filter((t) => t.found > 0).sort((a, b) => a.missing - b.missing || a.cents - b.cents)[0] ?? null;
  const catalogEmpty = SHOP_KEYS.every((s) => byShop[s].length === 0);
  // Volgens Marc's eigen keuze per regel (waar hij het koopt), de rest bij de goedkoopste
  const plan = planTotals(
    open.map((i) => ({
      shop: i.shop,
      cheapest: i.cheapestShop,
      cost: Object.fromEntries(SHOP_KEYS.filter((s) => i.shops[s]).map((s) => [s, lineCost(i.shops[s]!.product, i.item.qty)])),
    })),
  );
  return { items, totals, split, bestShop, plan, catalogEmpty };
}

/** Tip voor een actie die pas bij meer stuks geldt: eerst bij de goedkoopste winkel, anders bij een winkel met hetzelfde formaat. */
function dealFor(shops: Record<Shop, ShopPick>, cheapest: Shop | null): ItemCompare["deal"] {
  const order = cheapest ? [cheapest, ...SHOP_KEYS.filter((s) => s !== cheapest)] : SHOP_KEYS;
  for (const s of order) {
    const pick = shops[s];
    const text = pick && pick.sameFormat ? dealHint(pick.product) : null;
    if (text) return { shop: s, text };
  }
  return null;
}

export async function compareList(listId?: string | null) {
  return compareNames(await listItems(listId));
}

/**
 * Los zoeken: per winkel de beste producten voor een zoekterm. Het eerste product staat in alle winkels in
 * hetzelfde soort verpakking (sameFormat false als een winkel dat formaat niet heeft); daarna de rest.
 */
export async function searchProducts(q: string, perShop = 5, wide = false) {
  const { byShop, offers } = await loadAll();
  const want = wantedSize(q);
  const pools = Object.fromEntries(
    SHOP_KEYS.map((s) => [s, candidates(byShop[s], q, 30, want).map((p) => withOffer(p, findOffer(offers[s], p)))]),
  ) as Record<Shop, OfferProduct<Candidate>[]>;
  const aligned = alignFormats(pools, q);
  return Object.fromEntries(
    SHOP_KEYS.map((s) => {
      const a = aligned[s];
      if (!a) return [s, []];
      const rest = [...a.alternatives].sort((x, y) => Number(sameFormat(a.product, y)) - Number(sameFormat(a.product, x)));
      // Zoeklijst (wide): daarna ook minder goede treffers, zodat Marc het hele aanbod ziet
      const seen = new Set([a.product.link, ...rest.map((p) => p.link)]);
      const more = wide ? candidates(byShop[s], q, perShop, want, true).filter((p) => !seen.has(p.link)).map((p) => withOffer(p, findOffer(offers[s], p))) : [];
      const list = [a.product, ...rest, ...more].slice(0, perShop);
      return [s, list.map((p, i) => ({ ...p, sameFormat: i === 0 ? a.sameFormat : sameFormat(a.product, p) }))];
    }),
  ) as Record<Shop, (OfferProduct<Candidate> & { sameFormat: boolean })[]>;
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

/** Ingrediënten van een recept op een lijst (standaard de vaste lijst), geschaald naar het aantal personen. */
export async function addRecipeToList(id: string, servings?: number, listId?: string | null) {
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
    await addItem({ name: name.slice(0, 200), amount, recipeId: r.id }, listId);
    added.push(amount ? `${amount} ${name}` : name);
  }
  await db.update(recipes).set({ lastCookedAt: today() }).where(eq(recipes.id, id));
  return { recipe: r.title, added, skipped };
}
