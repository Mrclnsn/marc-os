"use client";

import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import {
  addCategoryAction,
  addOfferAction,
  addWishAction,
  checkPricesAction,
  deleteCategoryAction,
  deleteOfferAction,
  deleteWishAction,
  renameCategoryAction,
  reorderCategoriesAction,
  saveWishAction,
  setOfferPriceAction,
  setWishStatusAction,
  type WishResult,
} from "@/app/wish-actions";
import { DragHandle, SortableList } from "./sortable";

/* Verlanglijst (1 december): formulieren en knoppen. */

type Cat = { id: string; name: string };
const euroInput = (c: number | null | undefined) => (c == null ? "" : (c / 100).toFixed(2).replace(".", ","));

function Msg({ state }: { state: WishResult | null }) {
  if (!state || (state.ok && !state.message)) return null;
  return <p className={`text-sm ${state.ok ? "text-steen" : "font-bold text-nacht"}`} role="status">{state.ok ? state.message : state.error}</p>;
}

/** Snelle invoer: plak een link of typ wat je wilt. */
export function AddWishForm({ categories }: { categories: Cat[] }) {
  const [state, action, pending] = useActionState(addWishAction, null);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state?.ok) ref.current?.reset();
  }, [state]);
  return (
    <form ref={ref} action={action} className="space-y-3">
      <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_170px_150px_130px_auto] md:items-end">
        <label className="block">
          <span className="label">Link of omschrijving</span>
          <input name="q" required placeholder="Plak een productlink, of typ bijv. Sony WH-1000XM6" className="input w-full" />
        </label>
        <label className="block">
          <span className="label">Categorie</span>
          <select name="categoryId" defaultValue="" className="input w-full">
            <option value="">Zonder categorie</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="label">Voor</span>
          <select name="area" defaultValue="prive" className="input w-full">
            <option value="prive">Privé</option>
            <option value="zakelijk">Zakelijk (MLC)</option>
          </select>
        </label>
        <label className="block">
          <span className="label">Doelprijs</span>
          <input name="target" inputMode="decimal" placeholder="€" className="input w-full" />
        </label>
        <button className="btn-primary" disabled={pending}>{pending ? "Bezig…" : "Toevoegen"}</button>
      </div>
      <Msg state={state} />
    </form>
  );
}

/** Categorieën: toevoegen, hernoemen, weghalen en op volgorde slepen. */
export function CategoryManager({ categories }: { categories: Cat[] }) {
  const [state, action, pending] = useActionState(addCategoryAction, null);
  const ref = useRef<HTMLFormElement>(null);
  const [, start] = useTransition();
  useEffect(() => {
    if (state?.ok) ref.current?.reset();
  }, [state]);
  return (
    <div className="space-y-3">
      {categories.length > 0 && (
        <SortableList
          items={categories}
          onReorder={(ids) => start(() => void reorderCategoriesAction(ids))}
          className="divide-y divide-lijn border-y border-lijn"
          renderItem={(c, handle) => (
            <div className="flex items-center gap-2 py-1.5 pl-2">
              <DragHandle handle={handle} label={`Verslepen: ${c.name}`} />
              <CategoryName cat={c} />
              <button
                type="button"
                className="btn-ghost text-xs"
                onClick={() => {
                  if (confirm(`Categorie "${c.name}" weghalen? De wensen blijven, zonder categorie.`)) start(() => void deleteCategoryAction(c.id));
                }}
              >
                Weghalen
              </button>
            </div>
          )}
        />
      )}
      <form ref={ref} action={action} className="flex gap-2">
        <input name="name" required placeholder="Nieuwe categorie, bijv. Kantoor" className="input min-w-0 flex-1" />
        <button className="btn-ghost" disabled={pending}>Toevoegen</button>
      </form>
      <Msg state={state} />
    </div>
  );
}

function CategoryName({ cat }: { cat: Cat }) {
  const [name, setName] = useState(cat.name);
  const [, start] = useTransition();
  return (
    <input
      aria-label="Naam van de categorie"
      value={name}
      onChange={(e) => setName(e.target.value)}
      onBlur={() => name.trim() && name !== cat.name && start(() => void renameCategoryAction(cat.id, name))}
      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
      autoComplete="off"
      className="min-w-0 flex-1 bg-transparent py-1 text-sm text-nacht outline-none focus:underline"
    />
  );
}

/** Alle prijzen nu opnieuw lezen (anders elke ochtend vanzelf). */
export function CheckPricesButton({ wishId, label = "Prijzen nu controleren" }: { wishId?: string; label?: string }) {
  const [pending, start] = useTransition();
  const [state, setState] = useState<WishResult | null>(null);
  return (
    <span className="flex flex-wrap items-center gap-2">
      <button type="button" className="btn-ghost text-sm" disabled={pending} onClick={() => start(async () => setState(await checkPricesAction(wishId)))}>
        {pending ? "Bezig met lezen…" : label}
      </button>
      {state && <span className={`text-xs ${state.ok ? "text-steen" : "font-bold text-nacht"}`} role="status">{state.ok ? state.message : state.error}</span>}
    </span>
  );
}

export function WishEditForm({ wish, categories }: { wish: { id: string; title: string; area: string; categoryId: string | null; targetPriceCents: number | null; ean: string | null; notes: string | null }; categories: Cat[] }) {
  const [state, action, pending] = useActionState(saveWishAction.bind(null, wish.id), null);
  return (
    <form action={action} className="space-y-3">
      <label className="block">
        <span className="label">Omschrijving</span>
        <input name="title" defaultValue={wish.title} required className="input w-full" />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className="label">Categorie</span>
          <select name="categoryId" defaultValue={wish.categoryId ?? ""} className="input w-full">
            <option value="">Zonder categorie</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="label">Voor</span>
          <select name="area" defaultValue={wish.area} className="input w-full">
            <option value="prive">Privé</option>
            <option value="zakelijk">Zakelijk (MLC)</option>
          </select>
        </label>
        <label className="block">
          <span className="label">Doelprijs</span>
          <input name="target" defaultValue={euroInput(wish.targetPriceCents)} inputMode="decimal" placeholder="€" className="input w-full" />
        </label>
        <label className="block">
          <span className="label">EAN of typenummer</span>
          <input name="ean" defaultValue={wish.ean ?? ""} className="input w-full" />
        </label>
      </div>
      <label className="block">
        <span className="label">Notitie</span>
        <textarea name="notes" defaultValue={wish.notes ?? ""} rows={3} placeholder="Welke kleur of maat, waarom, wanneer nodig…" className="input w-full" />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-primary" disabled={pending}>Opslaan</button>
        <Msg state={state} />
      </div>
    </form>
  );
}

/** Gekocht, afgevallen, terugzetten of verwijderen. */
export function WishStatusButtons({ id, title, status, bestCents }: { id: string; title: string; status: string; bestCents: number | null }) {
  const [pending, start] = useTransition();
  const [buying, setBuying] = useState(false);
  const [price, setPrice] = useState(euroInput(bestCents));
  return (
    <div className={`flex flex-wrap items-center gap-2 ${pending ? "opacity-60" : ""}`}>
      {status === "open" && !buying && (
        <>
          <button type="button" className="btn-primary" onClick={() => setBuying(true)}>Gekocht</button>
          <button type="button" className="btn-ghost" onClick={() => start(() => void setWishStatusAction(id, "dropped"))}>Hoeft niet meer</button>
        </>
      )}
      {buying && (
        <span className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-sm">
            Betaald
            <input value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" className="input w-28" aria-label="Betaalde prijs" />
          </label>
          <button type="button" className="btn-primary" onClick={() => start(async () => { await setWishStatusAction(id, "bought", price); setBuying(false); })}>Opslaan</button>
          <button type="button" className="btn-ghost" onClick={() => setBuying(false)}>Annuleren</button>
        </span>
      )}
      {status !== "open" && <button type="button" className="btn-ghost" onClick={() => start(() => void setWishStatusAction(id, "open"))}>Terug op de lijst</button>}
      <button
        type="button"
        className="btn-ghost"
        onClick={() => {
          if (confirm(`"${title}" verwijderen, met alle winkels en prijzen?`)) start(() => deleteWishAction(id));
        }}
      >
        Verwijderen
      </button>
    </div>
  );
}

export function AddOfferForm({ wishId }: { wishId: string }) {
  const [state, action, pending] = useActionState(addOfferAction.bind(null, wishId), null);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state?.ok) ref.current?.reset();
  }, [state]);
  return (
    <form ref={ref} action={action} className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_120px_auto] sm:items-end">
        <label className="block">
          <span className="label">Link naar dezelfde wens bij een andere winkel</span>
          <input name="url" type="url" required placeholder="https://…" className="input w-full" />
        </label>
        <label className="block">
          <span className="label">Prijs (mag leeg)</span>
          <input name="price" inputMode="decimal" placeholder="€" className="input w-full" />
        </label>
        <button className="btn-ghost" disabled={pending}>{pending ? "Lezen…" : "Winkel toevoegen"}</button>
      </div>
      <Msg state={state} />
    </form>
  );
}

/** Prijs met de hand en weghalen, bij één winkel. */
export function OfferActions({ id, shop, priceCents }: { id: string; shop: string; priceCents: number | null }) {
  const [pending, start] = useTransition();
  const [edit, setEdit] = useState(false);
  const [price, setPrice] = useState(euroInput(priceCents));
  return (
    <span className={`flex flex-wrap items-center justify-end gap-1 ${pending ? "opacity-60" : ""}`}>
      {edit ? (
        <>
          <input value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" aria-label={`Prijs bij ${shop}`} className="input h-7 w-24 py-0 text-xs" />
          <button type="button" className="btn-ghost text-xs" onClick={() => start(async () => { await setOfferPriceAction(id, price); setEdit(false); })}>Opslaan</button>
        </>
      ) : (
        <button type="button" className="btn-ghost text-xs" onClick={() => setEdit(true)}>Prijs invullen</button>
      )}
      <button
        type="button"
        className="btn-ghost text-xs"
        aria-label={`${shop} weghalen`}
        onClick={() => {
          if (confirm(`${shop} niet meer volgen?`)) start(() => void deleteOfferAction(id));
        }}
      >
        ✕
      </button>
    </span>
  );
}
