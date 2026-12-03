"use client";

import { Swipe } from "./swipe";
import Link from "next/link";
import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import {
  addItemsAction,
  chooseProductAction,
  clearCheckedAction,
  deleteRecipeAction,
  recipeToListAction,
  removeItemAction,
  saveRecipeAction,
  setQtyAction,
  syncPricesAction,
  toggleItemAction,
  type GroceryResult,
} from "@/app/grocery-actions";

/* Boodschappen en recepten (1 december): lijst met prijzen per winkel, keuzes en recepten. */

export type ShopKey = "ah" | "jumbo" | "lidl";
export const SHOP_LABEL: Record<ShopKey, string> = { ah: "AH", jumbo: "Jumbo", lidl: "Lidl" };
const SHOPS: ShopKey[] = ["ah", "jumbo", "lidl"];

export type SlimProduct = { name: string; link: string; priceCents: number; sizeText: string; perUnit: string | null };
export type SlimPick = { product: SlimProduct; chosen: boolean; sameFormat: boolean; alternatives: SlimProduct[] } | null;
export type SlimRow = {
  id: string;
  name: string;
  amount: string | null;
  qty: number;
  checked: boolean;
  recipe: string | null;
  shops: Record<ShopKey, SlimPick>;
  cheapest: ShopKey | null;
};

const eur = (c: number) => new Intl.NumberFormat("nl-NL", { style: "currency", currency: "EUR" }).format(c / 100);

function Msg({ state }: { state: GroceryResult | null }) {
  if (!state || (state.ok && !state.message)) return null;
  return <p className={`text-sm ${state.ok ? "text-steen" : "font-bold text-rood"}`} role="status">{state.ok ? state.message : state.error}</p>;
}

export function AddItemsForm({ listId = null, placeholder = "Halfvolle melk, 2x brood, Amstel pils" }: { listId?: string | null; placeholder?: string }) {
  const [state, action, pending] = useActionState(addItemsAction, null);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state?.ok) {
      ref.current?.reset();
      ref.current?.querySelector("input")?.focus();
    }
  }, [state]);
  return (
    <form ref={ref} action={action} className="space-y-2">
      <div className="flex gap-2">
        {listId && <input type="hidden" name="listId" value={listId} />}
        <input name="q" placeholder={placeholder} aria-label="Op de lijst zetten" autoComplete="off" className="input w-full" />
        <button className="btn-primary shrink-0" disabled={pending}>{pending ? "…" : "Erop"}</button>
      </div>
      <Msg state={state} />
    </form>
  );
}

export function ShoppingRow({ row }: { row: SlimRow }) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  // Meteen afgevinkt tonen, niet pas na de server
  const [checked, setChecked] = useState(row.checked);
  const [prev, setPrev] = useState(row.checked);
  if (prev !== row.checked) {
    setPrev(row.checked);
    setChecked(row.checked);
  }
  return (
    <li className={`${pending ? "opacity-60" : ""}`}>
      <Swipe label={row.name} onDelete={() => removeItemAction(row.id)}>
      <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 px-3 py-2 md:grid-cols-[auto_minmax(0,1fr)_repeat(3,84px)_auto]">
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => {
            const v = e.target.checked;
            setChecked(v);
            start(() => toggleItemAction(row.id, v));
          }}
          aria-label={`${row.name} afvinken`}
          className="h-5 w-5 accent-[var(--diep)]"
        />
        <button type="button" onClick={() => setOpen(!open)} className="min-w-0 text-left" aria-expanded={open}>
          <span className={`block truncate text-sm font-bold ${checked ? "text-steen line-through" : "text-nacht"}`}>
            {row.qty > 1 ? `${row.qty}× ` : ""}
            {row.name}
          </span>
          <span className="block truncate text-xs text-steen">
            {[row.amount, row.recipe ? `voor ${row.recipe}` : null].filter(Boolean).join(" · ") || (row.cheapest ? `goedkoopst bij ${SHOP_LABEL[row.cheapest]}` : "niet gevonden")}
            {/* Telefoon: alleen de goedkoopste prijs */}
            {row.cheapest && <span className="md:hidden"> · {eur(row.shops[row.cheapest]!.product.priceCents * row.qty)}</span>}
          </span>
        </button>
        {SHOPS.map((s) => {
          const p = row.shops[s];
          return (
            <span
              key={s}
              title={p && !p.sameFormat ? "Ander formaat dan bij de andere winkels" : undefined}
              className={`hidden text-right text-sm tabular-nums md:block ${!p ? "text-lijn" : s === row.cheapest ? "font-bold text-ok" : p.sameFormat ? "text-grafiet" : "text-steen line-through decoration-lijn"}`}
            >
              {p ? eur(p.product.priceCents * row.qty) : "–"}
            </span>
          );
        })}
        <button type="button" onClick={() => setOpen(!open)} className="btn-ghost px-1.5 text-xs" aria-label="Details">{open ? "▴" : "▾"}</button>
      </div>
      </Swipe>
      {open && (
        <div className="space-y-3 border-t border-lijn bg-parel/40 px-3 py-3 md:pl-11">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-steen">Aantal</span>
            <button type="button" className="btn-ghost px-2 text-sm" onClick={() => start(() => setQtyAction(row.id, row.qty - 1))} disabled={row.qty <= 1}>−</button>
            <span className="w-5 text-center tabular-nums">{row.qty}</span>
            <button type="button" className="btn-ghost px-2 text-sm" onClick={() => start(() => setQtyAction(row.id, row.qty + 1))}>+</button>
            <button type="button" className="btn-ghost ml-auto text-xs" onClick={() => start(() => removeItemAction(row.id))}>Weghalen</button>
          </div>
          <div className="grid gap-3 md:grid-cols-3">
            {SHOPS.map((s) => (
              <ShopChoice key={s} shop={s} query={row.name} pick={row.shops[s]} cheapest={s === row.cheapest} />
            ))}
          </div>
        </div>
      )}
    </li>
  );
}

function ShopChoice({ shop, query, pick, cheapest }: { shop: ShopKey; query: string; pick: SlimPick; cheapest: boolean }) {
  const [pending, start] = useTransition();
  const [more, setMore] = useState(false);
  return (
    <div className={`rounded-sm border bg-[var(--vlak)] p-2.5 ${cheapest ? "border-ok" : "border-lijn"} ${pending ? "opacity-60" : ""}`}>
      <p className="flex items-baseline justify-between text-[11px] uppercase tracking-[0.14em]">
        <span className={cheapest ? "font-bold text-ok" : "text-steen"}>{SHOP_LABEL[shop]}{cheapest ? " · goedkoopst" : ""}</span>
        {pick?.chosen && (
          <button type="button" className="normal-case tracking-normal text-steen underline" onClick={() => start(() => chooseProductAction(query, shop, null, ""))}>
            automatisch
          </button>
        )}
      </p>
      {pick ? (
        <>
          <a href={pick.product.link} target="_blank" rel="noreferrer" className="mt-1 block text-sm leading-snug text-nacht hover:underline">{pick.product.name}</a>
          <p className="text-xs tabular-nums text-steen">
            <b className="text-nacht">{eur(pick.product.priceCents)}</b> · {pick.product.sizeText || "inhoud onbekend"}
            {pick.product.perUnit ? ` · ${pick.product.perUnit}` : ""}
            {pick.chosen ? " · jouw keuze" : ""}
          </p>
          {!pick.sameFormat && <p className="text-xs text-steen">Ander formaat dan bij de andere winkels: vergelijk op prijs per eenheid.</p>}
          {pick.alternatives.length > 0 && (
            <button type="button" className="mt-1.5 text-xs text-diep hover:underline" onClick={() => setMore(!more)}>
              {more ? "Minder" : `Ander product kiezen (${pick.alternatives.length})`}
            </button>
          )}
          {more && (
            <ul className="mt-1.5 space-y-1">
              {pick.alternatives.map((a) => (
                <li key={a.link} className="flex items-start justify-between gap-2 text-xs">
                  <span className="min-w-0">
                    <span className="block text-grafiet">{a.name}</span>
                    <span className="tabular-nums text-steen">{eur(a.priceCents)} · {a.sizeText}{a.perUnit ? ` · ${a.perUnit}` : ""}</span>
                  </span>
                  <button type="button" className="btn-ghost shrink-0 px-2 text-xs" onClick={() => start(() => chooseProductAction(query, shop, a.link, a.name))}>Kies</button>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : (
        <p className="mt-1 text-xs text-steen">Niet gevonden. Probeer een andere omschrijving.</p>
      )}
    </div>
  );
}

export function ClearCheckedButton({ count, listId = null }: { count: number; listId?: string | null }) {
  const [pending, start] = useTransition();
  if (!count) return null;
  return (
    <button type="button" className="btn-ghost text-xs" disabled={pending} onClick={() => start(() => clearCheckedAction(listId))}>
      {pending ? "Bezig…" : `${count} afgevinkt weghalen`}
    </button>
  );
}

export function SyncPricesButton({ label = "Prijzen nu bijwerken" }: { label?: string }) {
  const [state, action, pending] = useActionState(syncPricesAction, null);
  return (
    <form action={action} className="flex flex-wrap items-center gap-3">
      <button className="btn text-xs" disabled={pending}>{pending ? "Ophalen… (kan een halve minuut duren)" : label}</button>
      <Msg state={state} />
    </form>
  );
}

/* ---------------- Recepten ---------------- */

export type RecipeFormValue = {
  id: string;
  title: string;
  servings: number;
  ingredients: string;
  method: string | null;
  prepMinutes: number | null;
  tags: string[];
  url: string | null;
  notes: string | null;
  favorite: boolean;
};

export function RecipeForm({ recipe }: { recipe?: RecipeFormValue }) {
  const [state, action, pending] = useActionState(saveRecipeAction.bind(null, recipe?.id ?? null), null);
  const [, start] = useTransition();
  return (
    <form action={action} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_110px_120px]">
        <label className="block">
          <span className="label">Naam</span>
          <input name="title" required defaultValue={recipe?.title} placeholder="Pasta pesto met kip" className="input w-full" />
        </label>
        <label className="block">
          <span className="label">Personen</span>
          <input name="servings" type="number" min={1} max={50} defaultValue={recipe?.servings ?? 2} className="input w-full" />
        </label>
        <label className="block">
          <span className="label">Minuten</span>
          <input name="prepMinutes" type="number" min={0} defaultValue={recipe?.prepMinutes ?? ""} className="input w-full" />
        </label>
      </div>
      <label className="block">
        <span className="label">Ingrediënten, één per regel (bijv. 500 g kipfilet)</span>
        <textarea name="ingredients" rows={8} defaultValue={recipe?.ingredients ?? ""} placeholder={"300 g spaghetti\n500 g kipfilet\n1 potje groene pesto\n150 g cherrytomaten"} className="input w-full font-mono text-sm" />
      </label>
      <label className="block">
        <span className="label">Bereiding</span>
        <textarea name="method" rows={8} defaultValue={recipe?.method ?? ""} className="input w-full text-[15px] leading-relaxed" />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="label">Labels</span>
          <input name="tags" defaultValue={recipe?.tags.join(", ") ?? ""} placeholder="pasta, snel, doordeweeks" className="input w-full" />
        </label>
        <label className="block">
          <span className="label">Link naar het origineel</span>
          <input name="url" type="url" defaultValue={recipe?.url ?? ""} placeholder="https://" className="input w-full" />
        </label>
      </div>
      <label className="block">
        <span className="label">Notities</span>
        <textarea name="notes" rows={2} defaultValue={recipe?.notes ?? ""} className="input w-full" />
      </label>
      <label className="flex items-center gap-2 text-sm text-grafiet">
        <input type="checkbox" name="favorite" defaultChecked={recipe?.favorite} className="h-4 w-4 accent-[var(--diep)]" /> Favoriet
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-primary" disabled={pending}>{pending ? "Bezig…" : recipe ? "Opslaan" : "Recept bewaren"}</button>
        <Msg state={state} />
        {recipe && (
          <button
            type="button"
            className="btn-ghost ml-auto text-sm"
            onClick={() => {
              if (confirm(`${recipe.title} weghalen?`)) start(() => deleteRecipeAction(recipe.id));
            }}
          >
            Weghalen
          </button>
        )}
      </div>
    </form>
  );
}

export function RecipeToList({ id, servings, lists = [] }: { id: string; servings: number; lists?: { id: string; name: string }[] }) {
  const [n, setN] = useState(servings);
  const [listId, setListId] = useState(lists[0]?.id ?? "");
  const [state, action, pending] = useActionState(async () => recipeToListAction(id, n, listId || null), null as GroceryResult | null);
  return (
    <form action={action} className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-sm text-grafiet">
          Voor
          <input type="number" min={1} max={50} value={n} onChange={(e) => setN(Number(e.target.value) || 1)} className="input w-16" />
          personen
        </label>
        {lists.length > 1 && (
          <label className="flex items-center gap-2 text-sm text-grafiet">
            op
            <select value={listId} onChange={(e) => setListId(e.target.value)} className="input" aria-label="Lijst">
              {lists.map((l) => (
                <option key={l.id} value={l.id}>{l.name}</option>
              ))}
            </select>
          </label>
        )}
        <button className="btn-primary" disabled={pending}>{pending ? "Bezig…" : "Op de boodschappenlijst"}</button>
      </div>
      <Msg state={state} />
      {state?.ok && <Link href={listId ? `/boodschappen?lijst=${listId}` : "/boodschappen"} className="text-sm font-bold text-diep hover:underline">Naar de lijst →</Link>}
    </form>
  );
}
