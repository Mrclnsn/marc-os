"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/auth";
import { parseEuro } from "@/lib/money";
import {
  addWish,
  addWishCategory,
  addWishOffer,
  checkAllOffers,
  deleteWish,
  deleteWishCategory,
  deleteWishOffer,
  moveWish,
  renameWishCategory,
  reorderWishCategories,
  setOfferPrice,
  updateWish,
  type WishStatus,
} from "@/lib/wishlist";

/* Server actions voor de verlanglijst (1 december). */

export type WishResult = { ok: true; message?: string } | { ok: false; error: string };

const s = (fd: FormData, k: string) => {
  const v = String(fd.get(k) ?? "").trim();
  return v === "" ? null : v;
};

async function attempt(fn: () => Promise<string | void>): Promise<WishResult> {
  try {
    await requireSession();
    const message = await fn();
    revalidatePath("/verlanglijst", "layout");
    return { ok: true, message: message || undefined };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Snelle invoer: een link (pagina wordt gelezen) of gewoon een titel. */
export async function addWishAction(_: WishResult | null, fd: FormData): Promise<WishResult> {
  const input = s(fd, "q") ?? "";
  const isUrl = /^https?:\/\//i.test(input);
  return attempt(async () => {
    const { wish, warning } = await addWish({
      title: isUrl ? undefined : input,
      url: isUrl ? input : undefined,
      area: (s(fd, "area") as "prive" | "zakelijk" | null) ?? "prive",
      categoryId: s(fd, "categoryId"),
      targetPriceCents: parseEuro(s(fd, "target")),
    });
    const price = wish.best ? ` voor ${new Intl.NumberFormat("nl-NL", { style: "currency", currency: "EUR" }).format(wish.best.priceCents / 100)} bij ${wish.best.shop}` : "";
    return `${wish.title} staat erop${price}.${warning ? ` ${warning}` : ""}`;
  });
}

export async function saveWishAction(id: string, _: WishResult | null, fd: FormData): Promise<WishResult> {
  return attempt(async () => {
    await updateWish(id, {
      title: s(fd, "title") ?? undefined,
      area: (s(fd, "area") as "prive" | "zakelijk" | null) ?? undefined,
      categoryId: s(fd, "categoryId"),
      targetPriceCents: parseEuro(s(fd, "target")),
      ean: s(fd, "ean"),
      notes: s(fd, "notes"),
    });
    return "Opgeslagen.";
  });
}

export async function setWishStatusAction(id: string, status: WishStatus, boughtPrice?: string) {
  return attempt(async () => {
    await updateWish(id, { status, ...(boughtPrice !== undefined ? { boughtPriceCents: parseEuro(boughtPrice) } : {}) });
  });
}

export async function deleteWishAction(id: string) {
  await requireSession();
  await deleteWish(id);
  revalidatePath("/verlanglijst", "layout");
  redirect("/verlanglijst");
}

/** Verwijderen zonder door te sturen (vegen met "Ongedaan maken"). */
export async function removeWishAction(id: string) {
  await requireSession();
  await deleteWish(id);
  revalidatePath("/verlanglijst", "layout");
}

export async function moveWishAction(id: string, categoryId: string | null, orderedIds: string[]) {
  return attempt(() => moveWish(id, categoryId, orderedIds));
}

export async function addOfferAction(wishId: string, _: WishResult | null, fd: FormData): Promise<WishResult> {
  return attempt(async () => {
    const o = await addWishOffer(wishId, s(fd, "url") ?? "", { priceCents: parseEuro(s(fd, "price")) });
    return o.priceCents == null ? `${o.shop} toegevoegd, maar de prijs kon niet gelezen worden. Vul hem met de hand in.` : `${o.shop} toegevoegd.`;
  });
}

export async function setOfferPriceAction(offerId: string, price: string) {
  return attempt(() => setOfferPrice(offerId, parseEuro(price)).then(() => undefined));
}

export async function deleteOfferAction(offerId: string) {
  return attempt(() => deleteWishOffer(offerId));
}

export async function checkPricesAction(wishId?: string) {
  return attempt(async () => {
    const r = await checkAllOffers({ wishId });
    return `${r.checked} ${r.checked === 1 ? "winkel" : "winkels"} gelezen${r.changes.length ? `, ${r.changes.length} ${r.changes.length === 1 ? "prijs" : "prijzen"} veranderd` : ""}${r.errors ? `, ${r.errors} niet gelukt` : ""}.`;
  });
}

export async function addCategoryAction(_: WishResult | null, fd: FormData): Promise<WishResult> {
  return attempt(async () => {
    await addWishCategory(s(fd, "name") ?? "");
  });
}

export async function renameCategoryAction(id: string, name: string) {
  return attempt(() => renameWishCategory(id, name).then(() => undefined));
}

export async function deleteCategoryAction(id: string) {
  return attempt(() => deleteWishCategory(id));
}

export async function reorderCategoriesAction(ids: string[]) {
  return attempt(() => reorderWishCategories(ids));
}
