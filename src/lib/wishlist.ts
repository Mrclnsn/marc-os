import "server-only";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { wishCategories, wishes, wishOffers, wishPrices, type Wish, type WishCategory, type WishOffer } from "@/db/schema";
import { today } from "./dates";
import { parseProduct, shopName, type ParsedProduct } from "./price-parse";

/*
 * Verlanglijst (1 december): wensen privé en zakelijk, in eigen categorieën (slepen), met winkels waarvan
 * Marc OS de prijs dagelijks leest (cron "prices"). Een prijsdaling of een prijs onder de doelprijs geeft
 * een pushmelding. Goedkoper zoeken: links naar prijsvergelijkers, en de assistent kan winkels toevoegen.
 */

export const WISH_STATUS = ["open", "bought", "dropped"] as const;
export type WishStatus = (typeof WISH_STATUS)[number];

const area = z.enum(["prive", "zakelijk"]);
export const wishInput = z.object({
  title: z.string().trim().min(1).max(300).optional(),
  url: z.string().trim().url().optional(),
  area: area.optional(),
  /** id of naam (een onbekende naam wordt een nieuwe categorie) */
  categoryId: z.string().trim().max(80).nullable().optional(),
  targetPriceCents: z.number().int().min(1).nullable().optional(),
  notes: z.string().nullable().optional(),
  ean: z.string().trim().max(60).nullable().optional(),
});
export type WishInput = z.infer<typeof wishInput>;

/* ---------------- Pagina's lezen ---------------- */

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const MAX_BYTES = 4_000_000;

function privateIp(ip: string): boolean {
  if (isIP(ip) === 6) {
    const l = ip.toLowerCase();
    if (l.startsWith("::ffff:")) return privateIp(l.slice(7));
    return l === "::1" || l === "::" || l.startsWith("fc") || l.startsWith("fd") || l.startsWith("fe80");
  }
  const [a, b] = ip.split(".").map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b! >= 16 && b! <= 31) || (a === 192 && b === 168) || (a === 100 && b! >= 64 && b! <= 127);
}

/** Alleen openbare webwinkels: geen interne adressen (de server mag niet naar de database of Hermes). */
async function assertPublic(url: URL) {
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("Alleen http- en https-links.");
  if (process.env.WISHLIST_ALLOW_PRIVATE === "1") return; // alleen voor lokaal testen
  const host = url.hostname;
  if (!host.includes(".") && isIP(host) === 0) throw new Error("Dit is geen openbare website.");
  const addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
  if (addrs.some((a) => privateIp(a.address))) throw new Error("Dit is geen openbare website.");
}

export async function fetchProduct(raw: string): Promise<ParsedProduct & { url: string }> {
  let url = new URL(raw);
  for (let hop = 0; hop < 5; hop++) {
    await assertPublic(url);
    const res = await fetch(url, {
      headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml", "Accept-Language": "nl-NL,nl;q=0.9,en;q=0.6" },
      redirect: "manual",
      signal: AbortSignal.timeout(20_000),
      cache: "no-store",
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      url = new URL(res.headers.get("location")!, url);
      continue;
    }
    if (res.status === 403 || res.status === 429) throw new Error(`De winkel weigert automatisch lezen (${res.status}). Vul de prijs met de hand in.`);
    if (!res.ok) throw new Error(`De pagina gaf ${res.status}.`);
    const reader = res.body?.getReader();
    let html = "";
    if (reader) {
      const dec = new TextDecoder();
      let size = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        html += dec.decode(value, { stream: true });
        if (size > MAX_BYTES) {
          await reader.cancel();
          break;
        }
      }
    }
    return { ...parseProduct(html), url: url.toString() };
  }
  throw new Error("Te veel doorverwijzingen.");
}

/* ---------------- Categorieën ---------------- */

export async function listWishCategories(): Promise<WishCategory[]> {
  return db.select().from(wishCategories).orderBy(asc(wishCategories.sortOrder), asc(wishCategories.createdAt));
}

export async function addWishCategory(name: string) {
  const n = z.string().trim().min(1).max(80).parse(name);
  const [{ max }] = await db.select({ max: sql<number>`coalesce(max(${wishCategories.sortOrder}), -1)::int` }).from(wishCategories);
  const [row] = await db.insert(wishCategories).values({ name: n, sortOrder: (max ?? -1) + 1 }).returning();
  return row!;
}

export async function renameWishCategory(id: string, name: string) {
  const [row] = await db.update(wishCategories).set({ name: z.string().trim().min(1).max(80).parse(name) }).where(eq(wishCategories.id, id)).returning();
  if (!row) throw new Error("Categorie niet gevonden");
  return row;
}

/** Weghalen: de wensen blijven, zonder categorie. */
export async function deleteWishCategory(id: string) {
  await db.delete(wishCategories).where(eq(wishCategories.id, id));
}

export async function reorderWishCategories(ids: string[]) {
  await Promise.all(ids.map((id, i) => db.update(wishCategories).set({ sortOrder: i }).where(eq(wishCategories.id, id))));
}

async function resolveCategory(v: string | null | undefined): Promise<string | null | undefined> {
  if (v === undefined || v === null || v === "") return v === "" ? null : v;
  if (/^[0-9a-f-]{36}$/i.test(v)) return v;
  // Op naam (MCP): bestaande categorie, of een nieuwe
  const all = await listWishCategories();
  const hit = all.find((c) => c.name.toLowerCase() === v.trim().toLowerCase());
  return hit ? hit.id : (await addWishCategory(v)).id;
}

/* ---------------- Wensen ---------------- */

export type OfferView = WishOffer & { lowest30: number | null };
export type WishView = Wish & {
  categoryName: string | null;
  offers: OfferView[];
  /** Goedkoopste winkel met een bekende prijs */
  best: { offerId: string; shop: string; url: string; priceCents: number; available: boolean | null } | null;
  /** Eerste prijs die Marc OS zag (laagste over de winkels die dag) */
  firstPriceCents: number | null;
  belowTarget: boolean;
};

function bestOf(offers: WishOffer[]): WishView["best"] {
  const priced = offers.filter((o) => o.priceCents != null && o.available !== false);
  const list = priced.length ? priced : offers.filter((o) => o.priceCents != null);
  const b = list.sort((x, y) => x.priceCents! - y.priceCents!)[0];
  return b ? { offerId: b.id, shop: b.shop, url: b.url, priceCents: b.priceCents!, available: b.available } : null;
}

async function decorate(rows: Wish[]): Promise<WishView[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const [offers, cats, first, low30] = await Promise.all([
    db.select().from(wishOffers).where(inArray(wishOffers.wishId, ids)).orderBy(asc(wishOffers.createdAt)),
    listWishCategories(),
    db
      .select({ wishId: wishOffers.wishId, date: wishPrices.date, price: sql<number>`min(${wishPrices.priceCents})::int` })
      .from(wishPrices)
      .innerJoin(wishOffers, eq(wishOffers.id, wishPrices.offerId))
      .where(inArray(wishOffers.wishId, ids))
      .groupBy(wishOffers.wishId, wishPrices.date)
      .orderBy(asc(wishPrices.date)),
    db
      .select({ offerId: wishPrices.offerId, price: sql<number>`min(${wishPrices.priceCents})::int` })
      .from(wishPrices)
      .innerJoin(wishOffers, eq(wishOffers.id, wishPrices.offerId))
      .where(and(inArray(wishOffers.wishId, ids), sql`${wishPrices.date} >= (current_date - 30)`))
      .groupBy(wishPrices.offerId),
  ]);
  const catName = new Map(cats.map((c) => [c.id, c.name]));
  const low = new Map(low30.map((l) => [l.offerId, l.price]));
  const firstBy = new Map<string, number>();
  for (const f of first) if (!firstBy.has(f.wishId)) firstBy.set(f.wishId, f.price);
  return rows.map((w) => {
    const own = offers.filter((o) => o.wishId === w.id).map((o) => ({ ...o, lowest30: low.get(o.id) ?? null }));
    const best = bestOf(own);
    return {
      ...w,
      categoryName: w.categoryId ? (catName.get(w.categoryId) ?? null) : null,
      offers: own,
      best,
      firstPriceCents: firstBy.get(w.id) ?? null,
      belowTarget: !!(best && w.targetPriceCents && best.priceCents <= w.targetPriceCents),
    };
  });
}

export async function listWishes(opts: { status?: WishStatus | "all"; area?: "prive" | "zakelijk"; categoryId?: string; q?: string } = {}): Promise<WishView[]> {
  const conds = [];
  const status = opts.status ?? "open";
  if (status !== "all") conds.push(eq(wishes.status, status));
  if (opts.area) conds.push(eq(wishes.area, opts.area));
  if (opts.categoryId) conds.push(eq(wishes.categoryId, opts.categoryId));
  if (opts.q?.trim()) conds.push(sql`${wishes.title} ilike ${`%${opts.q.trim()}%`}`);
  const rows = await db
    .select()
    .from(wishes)
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(status === "open" ? asc(wishes.sortOrder) : desc(wishes.updatedAt), asc(wishes.createdAt));
  return decorate(rows);
}

export async function getWish(id: string): Promise<(WishView & { history: { date: string; priceCents: number }[]; perOffer: { offerId: string; date: string; priceCents: number }[] }) | null> {
  const [row] = await db.select().from(wishes).where(eq(wishes.id, id));
  if (!row) return null;
  const [view] = await decorate([row]);
  const perOffer = await db
    .select({ offerId: wishPrices.offerId, date: wishPrices.date, priceCents: wishPrices.priceCents })
    .from(wishPrices)
    .innerJoin(wishOffers, eq(wishOffers.id, wishPrices.offerId))
    .where(eq(wishOffers.wishId, id))
    .orderBy(asc(wishPrices.date));
  const byDate = new Map<string, number>();
  for (const p of perOffer) byDate.set(p.date, Math.min(byDate.get(p.date) ?? Infinity, p.priceCents));
  return { ...view!, history: [...byDate].map(([date, priceCents]) => ({ date, priceCents })), perOffer };
}

async function nextWishOrder(categoryId: string | null): Promise<number> {
  const [{ min }] = await db
    .select({ min: sql<number>`coalesce(min(${wishes.sortOrder}), 1)::int` })
    .from(wishes)
    .where(and(categoryId ? eq(wishes.categoryId, categoryId) : sql`${wishes.categoryId} is null`, eq(wishes.status, "open")));
  return (min ?? 1) - 1; // nieuw bovenaan
}

/**
 * Nieuwe wens. Met een link leest Marc OS de pagina: titel, afbeelding, EAN en prijs; die winkel wordt
 * meteen gevolgd. Lukt het lezen niet, dan komt de wens er toch (titel uit de invoer of de link).
 */
export async function addWish(input: WishInput): Promise<{ wish: WishView; warning: string | null }> {
  const d = wishInput.parse(input);
  if (!d.title && !d.url) throw new Error("Geef een titel of een link.");
  const categoryId = (await resolveCategory(d.categoryId)) ?? null;
  let parsed: (ParsedProduct & { url: string }) | null = null;
  let warning: string | null = null;
  if (d.url) {
    try {
      parsed = await fetchProduct(d.url);
    } catch (e) {
      warning = e instanceof Error ? e.message : String(e);
    }
  }
  const title = d.title || parsed?.title?.slice(0, 300) || (d.url ? new URL(d.url).hostname.replace(/^www\./, "") : "Wens");
  const [row] = await db
    .insert(wishes)
    .values({
      title,
      area: d.area ?? "prive",
      categoryId,
      notes: d.notes ?? null,
      targetPriceCents: d.targetPriceCents ?? null,
      ean: d.ean ?? parsed?.ean ?? null,
      imageUrl: parsed?.imageUrl ?? null,
      sortOrder: await nextWishOrder(categoryId),
    })
    .returning();
  if (d.url) {
    const url = parsed?.url ?? d.url;
    const [offer] = await db
      .insert(wishOffers)
      .values({ wishId: row!.id, shop: shopName(url, parsed?.siteName), url, priceCents: parsed?.priceCents ?? null, available: parsed?.available ?? null, lastCheckedAt: new Date(), lastError: warning ?? (parsed && parsed.priceCents == null ? "Geen prijs gevonden op de pagina" : null) })
      .returning();
    if (parsed?.priceCents != null) await recordPrice(offer!.id, parsed.priceCents);
    if (!warning && parsed && parsed.priceCents == null) warning = "Geen prijs gevonden op de pagina. Vul hem met de hand in, of probeer een andere winkel.";
  }
  const [view] = await decorate([row!]);
  return { wish: view!, warning };
}

export async function updateWish(id: string, patch: Partial<Omit<WishInput, "url">> & { status?: WishStatus; boughtPriceCents?: number | null; imageUrl?: string | null }) {
  const { status, boughtPriceCents, imageUrl, ...rest } = patch;
  const d = wishInput.omit({ url: true }).partial().parse(rest);
  const set: Partial<Wish> = { updatedAt: new Date() };
  if (d.title !== undefined) set.title = d.title;
  if (d.area !== undefined) set.area = d.area;
  if (d.notes !== undefined) set.notes = d.notes?.trim() || null;
  if (d.targetPriceCents !== undefined) set.targetPriceCents = d.targetPriceCents;
  if (d.ean !== undefined) set.ean = d.ean?.trim() || null;
  if (imageUrl !== undefined) set.imageUrl = imageUrl;
  if (d.categoryId !== undefined) {
    set.categoryId = (await resolveCategory(d.categoryId)) ?? null;
    set.sortOrder = await nextWishOrder(set.categoryId);
  }
  if (status) {
    set.status = z.enum(WISH_STATUS).parse(status);
    if (status === "bought") {
      set.boughtAt = today();
      if (boughtPriceCents === undefined) {
        const [w] = await decorate((await db.select().from(wishes).where(eq(wishes.id, id))).slice(0, 1));
        set.boughtPriceCents = w?.best?.priceCents ?? null;
      }
    } else {
      set.boughtAt = null;
      set.boughtPriceCents = null;
    }
  }
  if (boughtPriceCents !== undefined) set.boughtPriceCents = boughtPriceCents;
  const [row] = await db.update(wishes).set(set).where(eq(wishes.id, id)).returning();
  if (!row) throw new Error("Wens niet gevonden");
  return row;
}

export async function deleteWish(id: string) {
  await db.delete(wishes).where(eq(wishes.id, id));
}

/** Slepen: wens naar een categorie (of zonder), met de nieuwe volgorde van die categorie. */
export async function moveWish(id: string, categoryId: string | null, orderedIds: string[]) {
  await db.update(wishes).set({ categoryId, updatedAt: new Date() }).where(eq(wishes.id, id));
  await Promise.all(orderedIds.map((wid, i) => db.update(wishes).set({ sortOrder: i }).where(eq(wishes.id, wid))));
}

/* ---------------- Winkels en prijzen ---------------- */

async function recordPrice(offerId: string, priceCents: number) {
  await db
    .insert(wishPrices)
    .values({ offerId, date: today(), priceCents })
    .onConflictDoUpdate({ target: [wishPrices.offerId, wishPrices.date], set: { priceCents } });
}

/**
 * Winkel toevoegen aan een wens. Zonder prijs leest Marc OS de pagina; met prijs (bijv. de assistent vond
 * hem, of de winkel weigert lezen) wordt die prijs gebruikt en blijft Marc OS hem daarna proberen te lezen.
 */
export async function addWishOffer(wishId: string, url: string, opts: { priceCents?: number | null; shop?: string | null } = {}) {
  const u = z.string().url().parse(url.trim());
  if (!/^https?:\/\//i.test(u)) throw new Error("Alleen http- en https-links.");
  const [w] = await db.select({ id: wishes.id }).from(wishes).where(eq(wishes.id, wishId));
  if (!w) throw new Error("Wens niet gevonden");
  let parsed: (ParsedProduct & { url: string }) | null = null;
  let error: string | null = null;
  try {
    parsed = await fetchProduct(u);
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  const price = parsed?.priceCents ?? opts.priceCents ?? null;
  const values = {
    wishId,
    shop: opts.shop?.trim() || shopName(parsed?.url ?? u, parsed?.siteName),
    url: parsed?.url ?? u,
    priceCents: price,
    available: parsed?.available ?? null,
    source: parsed?.priceCents != null ? "auto" : opts.priceCents != null ? "hand" : "auto",
    lastCheckedAt: new Date(),
    lastError: parsed?.priceCents != null ? null : (error ?? "Geen prijs gevonden op de pagina"),
  };
  const [row] = await db.insert(wishOffers).values(values).onConflictDoUpdate({ target: [wishOffers.wishId, wishOffers.url], set: values }).returning();
  if (price != null) await recordPrice(row!.id, price);
  // Afbeelding en EAN aanvullen als de wens die nog niet had
  if (parsed?.imageUrl || parsed?.ean) {
    const [cur] = await db.select().from(wishes).where(eq(wishes.id, wishId));
    const set: Partial<Wish> = {};
    if (!cur?.imageUrl && parsed.imageUrl) set.imageUrl = parsed.imageUrl;
    if (!cur?.ean && parsed.ean) set.ean = parsed.ean;
    if (Object.keys(set).length) await db.update(wishes).set(set).where(eq(wishes.id, wishId));
  }
  return row!;
}

/** Prijs met de hand (de winkel weigert lezen, of een aanbieding in de winkel). */
export async function setOfferPrice(offerId: string, priceCents: number | null) {
  const [row] = await db.update(wishOffers).set({ priceCents, source: "hand", lastCheckedAt: new Date(), lastError: null }).where(eq(wishOffers.id, offerId)).returning();
  if (!row) throw new Error("Winkel niet gevonden");
  if (priceCents != null) await recordPrice(offerId, priceCents);
  return row;
}

export async function deleteWishOffer(offerId: string) {
  await db.delete(wishOffers).where(eq(wishOffers.id, offerId));
}

export type PriceChange = { wishId: string; title: string; shop: string; url: string; oldCents: number | null; newCents: number; targetCents: number | null };

/** Eén winkel opnieuw lezen. Geeft de wijziging als de prijs veranderde. */
export async function checkOffer(offer: WishOffer): Promise<{ change: PriceChange | null; error: string | null }> {
  try {
    const p = await fetchProduct(offer.url);
    if (p.priceCents == null) {
      // Een met de hand ingevulde prijs blijft staan als de pagina geen prijs geeft
      await db.update(wishOffers).set({ lastCheckedAt: new Date(), lastError: "Geen prijs gevonden op de pagina", available: p.available ?? offer.available }).where(eq(wishOffers.id, offer.id));
      return { change: null, error: "Geen prijs gevonden op de pagina" };
    }
    await db.update(wishOffers).set({ priceCents: p.priceCents, available: p.available, source: "auto", lastCheckedAt: new Date(), lastError: null }).where(eq(wishOffers.id, offer.id));
    await recordPrice(offer.id, p.priceCents);
    if (p.priceCents === offer.priceCents) return { change: null, error: null };
    const [w] = await db.select().from(wishes).where(eq(wishes.id, offer.wishId));
    return { change: { wishId: offer.wishId, title: w?.title ?? "", shop: offer.shop, url: offer.url, oldCents: offer.priceCents, newCents: p.priceCents, targetCents: w?.targetPriceCents ?? null }, error: null };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await db.update(wishOffers).set({ lastCheckedAt: new Date(), lastError: msg }).where(eq(wishOffers.id, offer.id));
    return { change: null, error: msg };
  }
}

/** Alle winkels van open wensen lezen (dagelijks via de cron). Rustig na elkaar, zodat geen winkel overlast heeft. */
export async function checkAllOffers(opts: { wishId?: string; pauseMs?: number } = {}) {
  const rows = await db
    .select({ offer: wishOffers })
    .from(wishOffers)
    .innerJoin(wishes, eq(wishes.id, wishOffers.wishId))
    .where(and(eq(wishes.status, "open"), opts.wishId ? eq(wishes.id, opts.wishId) : undefined))
    .orderBy(asc(wishOffers.lastCheckedAt));
  const changes: PriceChange[] = [];
  let errors = 0;
  for (const [i, r] of rows.entries()) {
    if (i && opts.pauseMs) await new Promise((res) => setTimeout(res, opts.pauseMs));
    const out = await checkOffer(r.offer);
    if (out.change) changes.push(out.change);
    if (out.error) errors++;
  }
  return { checked: rows.length, errors, changes };
}

/**
 * Wat een melding waard is: onder de doelprijs gezakt, of minstens 5% lager dan de vorige prijs
 * én de laagste prijs van de wens.
 */
export async function notableDrops(changes: PriceChange[]): Promise<PriceChange[]> {
  const out: PriceChange[] = [];
  for (const c of changes) {
    if (c.oldCents == null || c.newCents >= c.oldCents) continue;
    const crossedTarget = c.targetCents != null && c.newCents <= c.targetCents && c.oldCents > c.targetCents;
    const big = c.newCents <= c.oldCents * 0.95;
    if (!crossedTarget && !big) continue;
    const others = await db.select({ p: wishOffers.priceCents }).from(wishOffers).where(eq(wishOffers.wishId, c.wishId));
    const lowest = Math.min(...others.map((o) => o.p ?? Infinity));
    if (crossedTarget || c.newCents <= lowest) out.push(c);
  }
  return out;
}
