"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/auth";
import {
  addItems,
  addRecipeToList,
  clearChecked,
  clearChoice,
  deleteRecipe,
  removeItem,
  saveRecipe,
  setChoice,
  syncCatalog,
  updateItem,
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

export async function addItemsAction(_: GroceryResult | null, fd: FormData): Promise<GroceryResult> {
  return attempt(async () => {
    const text = s(fd, "q");
    if (!text) throw new Error("Typ wat je nodig hebt.");
    const added = await addItems(text);
    return added.length === 1 ? `${added[0]!.name} staat erop.` : `${added.length} dingen op de lijst.`;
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

export async function clearCheckedAction() {
  await requireSession();
  await clearChecked();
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
    return `Prijzen bijgewerkt: ${Object.entries(r.counts).map(([k, n]) => `${k.toUpperCase()} ${n.toLocaleString("nl-NL")}`).join(", ")} producten.`;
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

export async function recipeToListAction(id: string, servings: number): Promise<GroceryResult> {
  return attempt(async () => {
    const r = await addRecipeToList(id, servings);
    return `${r.added.length} ingrediënten op de lijst${r.skipped.length ? ` (${r.skipped.join(", ")} overgeslagen)` : ""}.`;
  });
}
