"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { requireSession } from "@/lib/auth";
import { z } from "zod";
import type { SlimProduct } from "@/components/grocery-parts";
import { slim } from "@/app/(app)/boodschappen/shared";
import {
  addItems,
  addPicked,
  addRecipeToList,
  clearChecked,
  clearChoice,
  closeList,
  copyList,
  createList,
  deleteList,
  deleteRecipe,
  getList,
  removeItem,
  reopenList,
  saveRecipe,
  searchProducts,
  setChoice,
  setItemShop,
  SHOP_KEYS,
  SHOPS,
  splitItems,
  syncCatalog,
  syncOffers,
  updateItem,
  updateList,
  type RecipeInput,
  type Shop,
} from "@/lib/groceries";

/* Server actions voor boodschappen en recepten (1 december). */

export type GroceryResult = { ok: true; message?: string } | { ok: false; error: string };

const s = (fd: FormData, k: string) => {
  const v = String(fd.get(k) ?? "").trim();
  return v === "" ? null : v;
};

function refresh() {
  revalidatePath("/boodschappen", "layout");
}

async function attempt(fn: () => Promise<string | void>): Promise<GroceryResult> {
  try {
    await requireSession();
    const message = await fn();
    refresh();
    return { ok: true, message: message || undefined };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, error: msg.startsWith("[") ? "Controleer de velden." : msg };
  }
}

const uuid = z.string().uuid();
/** Lijst-id uit een formulier of aanroep: geldig uuid of de vaste lijst (null). */
const listIdOf = (v: unknown) => (v == null || v === "" ? null : uuid.parse(v));

export async function addItemsAction(_: GroceryResult | null, fd: FormData): Promise<GroceryResult> {
  return attempt(async () => {
    const text = s(fd, "q");
    if (!text) throw new Error("Typ wat je nodig hebt.");
    const added = await addItems(text, listIdOf(fd.get("listId")));
    return added.length === 1 ? `${added[0]!.name} staat erop.` : `${added.length} dingen op de lijst.`;
  });
}

/** Zoeklijst bij het intikken: per winkel de best passende producten, met prijs, inhoud en actie. */
/** Zoeklijst: zoveel producten per winkel ophalen; de lijst toont eerst er PICK_STEP en "Meer" de rest. */
const PICK_MAX = 30;

export async function searchPickAction(q: string): Promise<{ shops: Record<Shop, SlimProduct[]>; corrected: string | null } | null> {
  await requireSession();
  const query = z.string().trim().min(2).max(100).safeParse(splitItems(q)[0]?.name ?? "");
  if (!query.success) return null;
  const found = await searchProducts(query.data, PICK_MAX, true);
  // Tikfout verbeterd ("heinken" → "heineken"): laat zien hoe Marc OS het las
  const corrected = SHOP_KEYS.map((s) => found[s][0]?.corrected).find(Boolean) ?? null;
  return { shops: Object.fromEntries(SHOP_KEYS.map((s) => [s, found[s].map(slim)])) as Record<Shop, SlimProduct[]>, corrected };
}

const shopKey = z.enum(["ah", "jumbo", "lidl"]);

export async function addPickedAction(listId: string | null, query: string, shop: Shop, link: string): Promise<GroceryResult> {
  return attempt(async () => {
    const v = z.object({ query: z.string().trim().min(1).max(200), shop: shopKey, link: z.string().url().max(500) }).parse({ query, shop, link });
    const row = await addPicked(v.query, v.shop, v.link, listIdOf(listId));
    return `${row.name} staat erop, bij ${SHOPS[v.shop].label}.`;
  });
}

/** Waar Marc een regel koopt; null is automatisch (de goedkoopste). Met link ligt ook het product vast. */
export async function setItemShopAction(id: string, shop: Shop | null, link: string | null = null) {
  await requireSession();
  const v = z.object({ id: z.string().uuid(), shop: shopKey.nullable(), link: z.string().url().max(500).nullable() }).parse({ id, shop, link });
  await setItemShop(v.id, v.shop, v.link ? { link: v.link, name: "" } : null);
  refresh();
}

export async function editItemAction(id: string, _: GroceryResult | null, fd: FormData): Promise<GroceryResult> {
  return attempt(async () => {
    const qty = Number(s(fd, "qty") ?? 1);
    await updateItem(z.string().uuid().parse(id), { name: s(fd, "name") ?? "", amount: s(fd, "amount"), qty: Number.isFinite(qty) ? Math.round(qty) : 1 });
    return "Opgeslagen.";
  });
}

export async function toggleItemAction(id: string, checked: boolean) {
  await requireSession();
  await updateItem(id, { checked });
  refresh();
}

export async function setQtyAction(id: string, qty: number) {
  await requireSession();
  await updateItem(id, { qty: Math.max(1, Math.min(99, Math.round(qty))) });
  refresh();
}

export async function removeItemAction(id: string) {
  await requireSession();
  await removeItem(id);
  refresh();
}

export async function clearCheckedAction(listId: string | null) {
  await requireSession();
  await clearChecked(listIdOf(listId));
  refresh();
}

/* ---- Lijsten (3 december) ---- */

function listFromForm(fd: FormData) {
  return { name: s(fd, "name") ?? "", forDate: s(fd, "forDate"), remind: fd.get("remind") === "on" };
}

export async function createListAction(_: GroceryResult | null, fd: FormData): Promise<GroceryResult> {
  let newId: string | null = null;
  const r = await attempt(async () => {
    const start = s(fd, "start") ?? "leeg";
    const copyFrom = start === "kopie" ? listIdOf(fd.get("copyFrom")) : null;
    if (start === "kopie" && !copyFrom) throw new Error("Kies de lijst om te kopiëren.");
    const recipeIds = start === "recept" ? fd.getAll("recipeIds").map((v) => uuid.parse(v)) : [];
    if (start === "recept" && !recipeIds.length) throw new Error("Kies een of meer recepten.");
    const list = await createList({ ...listFromForm(fd), copyFrom, recipeIds });
    newId = list.id;
  });
  if (newId) redirect(`/boodschappen?lijst=${newId}`);
  return r;
}

export async function updateListAction(id: string, _: GroceryResult | null, fd: FormData): Promise<GroceryResult> {
  return attempt(async () => {
    await updateList(uuid.parse(id), listFromForm(fd));
    return "Opgeslagen";
  });
}

export async function closeListAction(id: string) {
  await requireSession();
  await closeList(uuid.parse(id));
  refresh();
  redirect("/boodschappen");
}

export async function reopenListAction(id: string) {
  await requireSession();
  const list = await reopenList(uuid.parse(id));
  refresh();
  redirect(`/boodschappen?lijst=${list.id}`);
}

export async function copyListAction(id: string) {
  await requireSession();
  const list = await copyList(uuid.parse(id));
  refresh();
  redirect(`/boodschappen?lijst=${list.id}`);
}

export async function deleteListAction(id: string) {
  await requireSession();
  const list = await getList(uuid.parse(id));
  if (list) await deleteList(list.id);
  refresh();
}

export async function chooseProductAction(query: string, shop: Shop, link: string | null, name: string) {
  await requireSession();
  if (link) await setChoice(query, shop, link, name);
  else await clearChoice(query, shop);
  refresh();
}

export async function syncPricesAction(): Promise<GroceryResult> {
  return attempt(async () => {
    const r = await syncCatalog();
    if (!r.ok) throw new Error(r.error ?? "Prijzen ophalen mislukt.");
    // Acties ophalen duurt even (de bron staat 30 verzoeken per minuut toe), dus op de achtergrond
    after(() => syncOffers());
    return `Prijzen bijgewerkt: ${Object.entries(r.counts).map(([k, n]) => `${k.toUpperCase()} ${n.toLocaleString("nl-NL")}`).join(", ")} producten. Aanbiedingen volgen over een paar minuten.`;
  });
}

function recipeFromForm(fd: FormData): RecipeInput {
  const n = (k: string) => {
    const v = s(fd, k);
    return v == null ? null : Math.round(Number(v));
  };
  return {
    title: s(fd, "title") ?? "",
    servings: n("servings") ?? 2,
    ingredients: s(fd, "ingredients") ?? "",
    method: s(fd, "method"),
    prepMinutes: n("prepMinutes"),
    tags: (s(fd, "tags") ?? "")
      .split(/[,\s]+/)
      .map((t) => t.trim())
      .filter(Boolean),
    url: s(fd, "url"),
    notes: s(fd, "notes"),
    favorite: fd.get("favorite") === "on",
  };
}

export async function saveRecipeAction(id: string | null, _: GroceryResult | null, fd: FormData): Promise<GroceryResult> {
  let newId: string | null = null;
  const r = await attempt(async () => {
    const input = recipeFromForm(fd);
    if (!input.title) throw new Error("Geef het recept een naam.");
    const row = await saveRecipe({ ...input, id: id ?? undefined });
    if (!id) newId = row.id;
    return "Opgeslagen";
  });
  if (newId) redirect(`/boodschappen/recepten/${newId}`);
  return r;
}

export async function deleteRecipeAction(id: string) {
  await requireSession();
  await deleteRecipe(id);
  refresh();
  redirect("/boodschappen/recepten");
}

export async function recipeToListAction(id: string, servings: number, listId: string | null = null): Promise<GroceryResult> {
  return attempt(async () => {
    const r = await addRecipeToList(id, servings, listIdOf(listId));
    return `${r.added.length} ingrediënten op de lijst${r.skipped.length ? ` (${r.skipped.join(", ")} overgeslagen)` : ""}.`;
  });
}
