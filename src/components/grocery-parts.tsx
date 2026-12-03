"use client";

import { pickerView } from "@/lib/grocery-lists";
import { DeleteButton } from "./delete-button";
import { Swipe } from "./swipe";
import Link from "next/link";
import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import {
  addItemsAction,
  addPickedAction,
  chooseProductAction,
  clearCheckedAction,
  deleteRecipeAction,
  editItemAction,
  recipeToListAction,
  removeItemAction,
  saveRecipeAction,
  searchPickAction,
  setItemShopAction,
  setQtyAction,
  syncPricesAction,
  toggleItemAction,
  type GroceryResult,
} from "@/app/grocery-actions";

/* Boodschappen en recepten (1 december): lijst met prijzen per winkel, keuzes en recepten. */

export type ShopKey = "ah" | "jumbo" | "lidl";
export const SHOP_LABEL: Record<ShopKey, string> = { ah: "AH", jumbo: "Jumbo", lidl: "Lidl" };
const SHOPS: ShopKey[] = ["ah", "jumbo", "lidl"];

export type SlimOffer = { label: string; until: string | null; applied: boolean; regularCents: number; hint: string | null };
export type SlimProduct = { name: string; link: string; priceCents: number; lineCents?: number | null; sizeText: string; perUnit: string | null; offer?: SlimOffer | null };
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
  /** Waar Marc het koopt (zijn keuze), null is automatisch de goedkoopste */
  shop: ShopKey | null;
  productName: string | null;
};

const eur = (c: number) => new Intl.NumberFormat("nl-NL", { style: "currency", currency: "EUR" }).format(c / 100);
/** Wat het aantal op de lijst kost: met een actie het bedrag aan de kassa. */
const lineOf = (p: SlimProduct, qty: number) => p.lineCents ?? p.priceCents * qty;

/** Label bij een actie: "1+1 gratis · t/m 7 dec"; vaag als de actie pas bij meer stuks geldt. */
export function OfferBadge({ offer }: { offer: SlimOffer }) {
  return (
    <span
      title={offer.hint ?? undefined}
      className={`inline-block whitespace-nowrap rounded-sm px-1.5 py-px text-[10px] font-bold uppercase tracking-[0.08em] ${offer.applied ? "bg-diep text-nacht" : "border border-diep/60 text-diep"}`}
    >
      {offer.label}
      {offer.until ? <span className="font-normal normal-case tracking-normal"> · {offer.until}</span> : null}
    </span>
  );
}

function Msg({ state }: { state: GroceryResult | null }) {
  if (!state || (state.ok && !state.message)) return null;
  return <p className={`text-sm ${state.ok ? "text-steen" : "font-bold text-rood"}`} role="status">{state.ok ? state.message : state.error}</p>;
}

/**
 * Toevoegen (3 december): bij het intikken van één product verschijnt een zoeklijst met het assortiment van AH,
 * Jumbo en Lidl. Kies je daar een product, dan ligt ook de winkel vast. Enter (of Erop) zet het erop zonder keuze:
 * dan zoekt Marc OS per winkel het best passende product en de goedkoopste winkel. Meerdere dingen tegelijk
 * ("melk, 2x brood") gaan altijd automatisch.
 */
export function AddItemsForm({ listId = null, placeholder = "Halfvolle melk, 2x brood, Amstel pils" }: { listId?: string | null; placeholder?: string }) {
  const [state, action, pending] = useActionState(addItemsAction, null);
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ q: string; shops: Record<ShopKey, SlimProduct[]>; corrected: string | null } | null>(null);
  const [picked, setPicked] = useState<GroceryResult | null>(null);
  const [busy, start] = useTransition();
  const ref = useRef<HTMLFormElement>(null);
  const single = q.trim().length >= 2 && !/[,;\n]/.test(q);

  // Zoeken na een korte pauze in het typen; een oud antwoord overschrijft geen nieuwer
  useEffect(() => {
    if (!single) return;
    let live = true;
    const t = setTimeout(async () => {
      const r = await searchPickAction(q);
      if (live) setFound(r ? { q, ...r } : null);
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q, single]);

  const done = () => {
    setQ("");
    setFound(null);
    ref.current?.querySelector<HTMLInputElement>("input[name=q]")?.focus();
  };
  // Na "Erop" leegmaken (bijwerken tijdens renderen, zonder effect)
  const [seen, setSeen] = useState(state);
  if (state !== seen) {
    setSeen(state);
    if (state?.ok) {
      setQ("");
      setFound(null);
    }
  }

  const pick = (shop: ShopKey, p: SlimProduct) =>
    start(async () => {
      const r = await addPickedAction(listId, q, shop, p.link);
      setPicked(r);
      if (r.ok) done();
    });

  const show = single && found && found.q.trim() === q.trim();
  return (
    <form ref={ref} action={action} className="space-y-2" onKeyDown={(e) => e.key === "Escape" && setFound(null)}>
      <div className="flex gap-2">
        {listId && <input type="hidden" name="listId" value={listId} />}
        <input
          name="q"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setPicked(null);
          }}
          placeholder={placeholder}
          aria-label="Op de lijst zetten"
          aria-controls="zoeklijst"
          autoComplete="off"
          className="input w-full"
        />
        <button className="btn-primary shrink-0" disabled={pending || busy}>{pending ? "…" : "Erop"}</button>
      </div>
      {show && (
        <div id="zoeklijst" className={`rounded-sm border border-lijn bg-[var(--vlak)] ${busy ? "opacity-60" : ""}`}>
          {found.corrected && (
            <p className="border-b border-lijn px-3 py-2 text-sm text-nacht">
              Bedoelde je{" "}
              <button type="button" className="font-bold text-diep hover:underline" onClick={() => setQ(found.corrected!)}>
                {found.corrected}
              </button>
              ? Dit zijn de producten daarvoor.
            </p>
          )}
          <p className="border-b border-lijn px-3 py-2 text-xs text-steen">Kies het product, dan weet je meteen waar je het koopt. Of druk op Erop: dan kiest Marc OS de goedkoopste winkel.</p>
          <div className="grid divide-y divide-lijn md:grid-cols-3 md:divide-x md:divide-y-0">
            {SHOPS.map((s) => (
              <PickColumn key={`${s}|${found.q}`} shop={s} items={found.shops[s]} busy={busy} onPick={(p) => pick(s, p)} />
            ))}
          </div>
        </div>
      )}
      <Msg state={picked ?? state} />
    </form>
  );
}

/** Eén winkel in de zoeklijst: eerst de beste vijf, met "Meer" de rest (scrollt binnen de kolom). */
function PickColumn({ shop, items, busy, onPick }: { shop: ShopKey; items: SlimProduct[]; busy: boolean; onPick: (p: SlimProduct) => void }) {
  const [expanded, setExpanded] = useState(false);
  const { shown, hidden } = pickerView(items, expanded);
  return (
    <div className="p-2">
      <p className="px-1 pb-1 text-[11px] uppercase tracking-[0.14em] text-steen">
        {SHOP_LABEL[shop]}
        {items.length > 0 && <span className="normal-case tracking-normal"> · {items.length}{items.length >= 30 ? "+" : ""}</span>}
      </p>
      {items.length === 0 ? (
        <p className="px-1 text-xs text-steen">Niets gevonden.</p>
      ) : (
        <ul className={expanded ? "max-h-80 overflow-y-auto overscroll-contain" : ""}>
          {shown.map((p) => (
            <li key={p.link}>
              <button type="button" disabled={busy} onClick={() => onPick(p)} className="w-full rounded-sm px-1 py-1.5 text-left hover:bg-parel focus:bg-parel focus:outline-none">
                <span className="block text-sm leading-snug text-nacht">{p.name}</span>
                <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs tabular-nums text-steen">
                  <b className="text-nacht">{eur(p.priceCents)}</b>
                  {p.offer?.applied && <s>{eur(p.offer.regularCents)}</s>}
                  <span>{p.sizeText || "inhoud onbekend"}{p.perUnit ? ` · ${p.perUnit}` : ""}</span>
                  {p.offer && <OfferBadge offer={p.offer} />}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {(hidden > 0 || expanded) && (
        <button type="button" className="mt-1 px-1 text-xs font-bold text-diep hover:underline" onClick={() => setExpanded(!expanded)}>
          {expanded ? "Minder tonen" : `Meer van ${SHOP_LABEL[shop]} (${hidden})`}
        </button>
      )}
    </div>
  );
}

export function ShoppingRow({ row }: { row: SlimRow }) {
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState(false);
  const [pending, start] = useTransition();
  // Meteen afgevinkt tonen, niet pas na de server
  const [checked, setChecked] = useState(row.checked);
  const [prev, setPrev] = useState(row.checked);
  if (prev !== row.checked) {
    setPrev(row.checked);
    setChecked(row.checked);
  }
  // Waar Marc het koopt: zijn keuze, anders de goedkoopste
  const at = row.shop ?? row.cheapest;
  const atPick = at ? row.shops[at] : null;
  return (
    <li className={`${pending ? "opacity-60" : ""}`}>
      <Swipe label={row.name} onDelete={() => removeItemAction(row.id)}>
      <div className="group grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 px-3 py-2 md:grid-cols-[auto_minmax(0,1fr)_repeat(3,84px)_auto_auto] md:gap-x-3">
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
            {row.shop && <span className="ml-1.5 rounded-sm border border-diep/60 px-1 py-px align-middle text-[10px] font-bold uppercase tracking-[0.08em] text-diep">{SHOP_LABEL[row.shop]}</span>}
          </span>
          <span className="block truncate text-xs text-steen">
            {[row.amount, row.recipe ? `voor ${row.recipe}` : null, row.shop && row.productName ? row.productName : null].filter(Boolean).join(" · ") ||
              (row.shop ? `bij ${SHOP_LABEL[row.shop]}, jouw keuze` : row.cheapest ? `goedkoopst bij ${SHOP_LABEL[row.cheapest]}` : "niet gevonden")}
            {/* Telefoon: alleen de prijs waar je het koopt */}
            {atPick && <span className="md:hidden"> · {eur(lineOf(atPick.product, row.qty))}{atPick.product.offer?.applied ? " actie" : ""}</span>}
          </span>
        </button>
        {SHOPS.map((s) => {
          const p = row.shops[s];
          const mine = row.shop === s;
          return (
            <span
              key={s}
              title={p && !p.sameFormat ? "Ander formaat dan bij de andere winkels" : mine ? "Hier koop je het" : undefined}
              className={`hidden text-right text-sm tabular-nums md:block ${!p ? "text-lijn" : mine ? "font-bold text-diep" : s === row.cheapest ? "font-bold text-ok" : p.sameFormat ? "text-grafiet" : "text-steen line-through decoration-lijn"}`}
            >
              {mine && "● "}
              {p ? eur(lineOf(p.product, row.qty)) : "–"}
              {p?.product.offer?.applied && <span className="block text-[10px] font-normal uppercase tracking-[0.08em] text-diep">{p.product.offer.label}</span>}
            </span>
          );
        })}
        <button type="button" onClick={() => setOpen(!open)} className="btn-ghost w-7 justify-center px-0 text-xs" aria-label="Details">{open ? "▴" : "▾"}</button>
        {/* Verwijderen: prullenbakje op de Mac, vegen op de telefoon */}
        <DeleteButton label={row.name} disabled={pending} onDelete={() => start(() => removeItemAction(row.id))} />
      </div>
      </Swipe>
      {open && (
        <div className="space-y-3 border-t border-lijn bg-parel/40 px-3 py-3 md:pl-11">
          {edit ? (
            <EditItem row={row} onDone={() => setEdit(false)} />
          ) : (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-steen">Aantal</span>
              <button type="button" className="btn-ghost px-2 text-sm" onClick={() => start(() => setQtyAction(row.id, row.qty - 1))} disabled={row.qty <= 1}>−</button>
              <span className="w-5 text-center tabular-nums">{row.qty}</span>
              <button type="button" className="btn-ghost px-2 text-sm" onClick={() => start(() => setQtyAction(row.id, row.qty + 1))}>+</button>
              <button type="button" className="btn btn-sm ml-auto" onClick={() => setEdit(true)}>Bewerken</button>
              {row.shop && (
                <button type="button" className="btn-ghost text-xs" onClick={() => start(() => setItemShopAction(row.id, null))}>Winkel: automatisch</button>
              )}
              <button type="button" className="btn-ghost text-xs" onClick={() => start(() => removeItemAction(row.id))}>Weghalen</button>
            </div>
          )}
          <div className="grid gap-3 md:grid-cols-3">
            {SHOPS.map((s) => (
              <ShopChoice key={s} shop={s} row={row} pick={row.shops[s]} cheapest={s === row.cheapest} />
            ))}
          </div>
        </div>
      )}
    </li>
  );
}

/** Naam, hoeveelheid en aantal van een regel wijzigen. */
function EditItem({ row, onDone }: { row: SlimRow; onDone: () => void }) {
  const [state, action, pending] = useActionState(editItemAction.bind(null, row.id), null);
  // Na opslaan dicht; via een effect, want het sluiten verandert de bovenliggende regel
  useEffect(() => {
    if (state?.ok) onDone();
  }, [state, onDone]);
  return (
    <form action={action} className="grid gap-2 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_80px_auto]">
      <label className="block">
        <span className="label">Product</span>
        <input name="name" required maxLength={200} defaultValue={row.name} className="input w-full" autoFocus />
      </label>
      <label className="block">
        <span className="label">Hoeveelheid (mag leeg)</span>
        <input name="amount" maxLength={60} defaultValue={row.amount ?? ""} placeholder="500 g" className="input w-full" />
      </label>
      <label className="block">
        <span className="label">Aantal</span>
        <input name="qty" type="number" min={1} max={99} defaultValue={row.qty} className="input w-full" />
      </label>
      <div className="flex items-end gap-2">
        <button className="btn-primary btn-sm" disabled={pending}>{pending ? "Bezig…" : "Opslaan"}</button>
        <button type="button" className="btn btn-sm" onClick={onDone}>Annuleren</button>
      </div>
      <div className="md:col-span-4"><Msg state={state} /></div>
    </form>
  );
}

function ShopChoice({ shop, row, pick, cheapest }: { shop: ShopKey; row: SlimRow; pick: SlimPick; cheapest: boolean }) {
  const [pending, start] = useTransition();
  const [more, setMore] = useState(false);
  const mine = row.shop === shop;
  return (
    <div className={`rounded-sm border bg-[var(--vlak)] p-2.5 ${mine ? "border-diep" : cheapest ? "border-ok" : "border-lijn"} ${pending ? "opacity-60" : ""}`}>
      <p className="flex items-baseline justify-between gap-2 text-[11px] uppercase tracking-[0.14em]">
        <span className={mine ? "font-bold text-diep" : cheapest ? "font-bold text-ok" : "text-steen"}>
          {SHOP_LABEL[shop]}
          {mine ? " · hier koop je het" : cheapest ? " · goedkoopst" : ""}
        </span>
        {pick?.chosen && !mine && (
          <button type="button" className="normal-case tracking-normal text-steen underline" onClick={() => start(() => chooseProductAction(row.name, shop, null, ""))}>
            automatisch
          </button>
        )}
      </p>
      {pick ? (
        <>
          <a href={pick.product.link} target="_blank" rel="noreferrer" className="mt-1 block text-sm leading-snug text-nacht hover:underline">{pick.product.name}</a>
          <p className="text-xs tabular-nums text-steen">
            <b className="text-nacht">{eur(pick.product.priceCents)}</b>
            {pick.product.offer?.applied && <s className="ml-1">{eur(pick.product.offer.regularCents)}</s>} · {pick.product.sizeText || "inhoud onbekend"}
            {pick.product.perUnit ? ` · ${pick.product.perUnit}` : ""}
            {pick.chosen ? " · jouw keuze" : ""}
          </p>
          {pick.product.offer && (
            <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-steen">
              <OfferBadge offer={pick.product.offer} />
              {pick.product.offer.hint}
            </p>
          )}
          {!pick.sameFormat && <p className="text-xs text-steen">Ander formaat dan bij de andere winkels: vergelijk op prijs per eenheid.</p>}
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
            {!mine && (
              <button type="button" className="btn btn-sm" disabled={pending} onClick={() => start(() => setItemShopAction(row.id, shop, pick.product.link))}>
                Hier kopen
              </button>
            )}
            {pick.alternatives.length > 0 && (
              <button type="button" className="text-xs text-diep hover:underline" onClick={() => setMore(!more)}>
                {more ? "Minder" : `Ander product kiezen (${pick.alternatives.length})`}
              </button>
            )}
          </div>
          {more && (
            <ul className="mt-1.5 space-y-1">
              {pick.alternatives.map((a) => (
                <li key={a.link} className="flex items-start justify-between gap-2 text-xs">
                  <span className="min-w-0">
                    <span className="block text-grafiet">{a.name}</span>
                    <span className="tabular-nums text-steen">{eur(a.priceCents)} · {a.sizeText}{a.perUnit ? ` · ${a.perUnit}` : ""}</span>
                    {a.offer && <span className="ml-1.5"><OfferBadge offer={a.offer} /></span>}
                  </span>
                  <button type="button" className="btn-ghost shrink-0 px-2 text-xs" onClick={() => start(() => setItemShopAction(row.id, shop, a.link))}>Kies</button>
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
