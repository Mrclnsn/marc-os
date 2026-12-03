"use client";

import { useActionState, useEffect, useState, useTransition } from "react";
import { closeListAction, copyListAction, createListAction, deleteListAction, reopenListAction, updateListAction, type GroceryResult } from "@/app/grocery-actions";

/* Meerdere boodschappenlijsten (3 december): nieuwe lijst, Deze lijst en Eerdere lijsten. */

export type ListOption = { id: string; name: string; count: number };

function Msg({ state }: { state: GroceryResult | null }) {
  if (!state || (state.ok && !state.message)) return null;
  return <p className={`text-sm ${state.ok ? "text-steen" : "font-bold text-rood"}`} role="status">{state.ok ? state.message : state.error}</p>;
}

/** Knop "+ Nieuwe lijst" met het venster (Mac) of blad van onderen (telefoon). */
export function NewListButton({ earlier, recipes, compact = false }: { earlier: ListOption[]; recipes: { id: string; title: string }[]; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center whitespace-nowrap rounded-sm border border-dashed border-lijn px-3.5 py-2 text-sm font-bold text-diep hover:border-diep">
        {compact ? "+ Nieuw" : "+ Nieuwe lijst"}
      </button>
      {open && <NewListDialog earlier={earlier} recipes={recipes} onClose={() => setOpen(false)} />}
    </>
  );
}

function NewListDialog({ earlier, recipes, onClose }: { earlier: ListOption[]; recipes: { id: string; title: string }[]; onClose: () => void }) {
  const [state, action, pending] = useActionState(createListAction, null);
  const [start, setStart] = useState<"leeg" | "kopie" | "recept">("leeg");
  const [date, setDate] = useState("");
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const option = (value: typeof start, label: string, sub: string | null, disabled = false) => (
    <label className={`flex cursor-pointer items-center gap-3 rounded-sm border px-3 py-2.5 ${start === value ? "border-diep bg-parel" : "border-lijn bg-veld"} ${disabled ? "cursor-not-allowed opacity-50" : ""}`}>
      <input type="radio" name="start" value={value} checked={start === value} disabled={disabled} onChange={() => setStart(value)} className="accent-[var(--diep)]" />
      <span>
        <span className={`block text-sm ${start === value ? "font-bold text-nacht" : "text-nacht"}`}>{label}</span>
        {sub && <span className="block text-xs text-steen">{sub}</span>}
      </span>
    </label>
  );
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/60 md:items-start md:pt-[12vh]" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Nieuwe lijst"
        className="max-h-[92dvh] w-full overflow-y-auto rounded-t-xl border border-lijn bg-vlak p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] md:max-w-[480px] md:rounded-md"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-4 h-1 w-9 rounded-full bg-lijn md:hidden" />
        <h2 className="text-[26px] font-bold leading-tight text-nacht">Nieuwe lijst</h2>
        <p className="mt-1 text-sm text-grafiet">Voor een feest, weekend weg of grote inkoop. Weekboodschappen blijft je vaste lijst.</p>
        <div className="rule mt-4" />
        <form action={action} className="mt-5 space-y-4">
          <label className="block">
            <span className="label">Naam</span>
            <input name="name" required maxLength={80} placeholder="Verjaardag Marc" autoFocus className="input w-full" />
          </label>
          <label className="block">
            <span className="label">Voor wanneer (mag leeg)</span>
            <input name="forDate" type="date" value={date} onChange={(e) => setDate(e.target.value)} className="input w-full" />
          </label>
          <fieldset className="space-y-2">
            <legend className="label">Begin met</legend>
            {option("leeg", "Lege lijst", null)}
            {option("kopie", "Kopie van een eerdere lijst", earlier.length ? null : "nog geen eerdere lijsten", !earlier.length)}
            {start === "kopie" && (
              <select name="copyFrom" className="input w-full" aria-label="Lijst om te kopiëren" defaultValue={earlier[0]?.id}>
                {earlier.map((l) => (
                  <option key={l.id} value={l.id}>{l.name} · {l.count} {l.count === 1 ? "product" : "producten"}</option>
                ))}
              </select>
            )}
            {option("recept", "Van een recept", recipes.length ? "kies een of meer recepten" : "nog geen recepten", !recipes.length)}
            {start === "recept" && (
              <div className="max-h-40 space-y-1 overflow-y-auto rounded-sm border border-lijn bg-veld p-2">
                {recipes.map((r) => (
                  <label key={r.id} className="flex items-center gap-2 text-sm text-nacht">
                    <input type="checkbox" name="recipeIds" value={r.id} className="accent-[var(--diep)]" />
                    {r.title}
                  </label>
                ))}
              </div>
            )}
          </fieldset>
          <label className={`flex items-center gap-2.5 text-sm ${date ? "text-nacht" : "text-steen"}`}>
            <input type="checkbox" name="remind" defaultChecked disabled={!date} className="h-4 w-4 accent-[var(--diep)]" />
            Herinner me de dag ervoor om 17:00
          </label>
          <Msg state={state} />
          <div className="flex justify-end gap-2">
            <button type="button" className="btn" onClick={onClose}>Annuleren</button>
            <button className="btn-primary" disabled={pending}>{pending ? "Bezig…" : "Lijst maken"}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

/** Paneel "Deze lijst": naam, datum en herinnering wijzigen, kopie maken, afsluiten. */
export function ListSettings({ list }: { list: { id: string; name: string; forDate: string | null; remind: boolean; dateLabel: string | null } }) {
  const [edit, setEdit] = useState(false);
  const [state, action, pending] = useActionState(updateListAction.bind(null, list.id), null);
  const [busy, start] = useTransition();
  const [date, setDate] = useState(list.forDate ?? "");
  // Na opslaan terug naar de weergave (bijwerken tijdens renderen, zonder effect)
  const [seen, setSeen] = useState(state);
  if (state !== seen) {
    setSeen(state);
    if (state?.ok) setEdit(false);
  }
  if (edit) {
    return (
      <form action={action} className="space-y-3 p-4">
        <label className="block">
          <span className="label">Naam</span>
          <input name="name" required maxLength={80} defaultValue={list.name} className="input w-full" />
        </label>
        <label className="block">
          <span className="label">Voor wanneer (mag leeg)</span>
          <input name="forDate" type="date" value={date} onChange={(e) => setDate(e.target.value)} className="input w-full" />
        </label>
        <label className={`flex items-center gap-2.5 text-sm ${date ? "text-nacht" : "text-steen"}`}>
          <input type="checkbox" name="remind" defaultChecked={list.remind} disabled={!date} className="h-4 w-4 accent-[var(--diep)]" />
          Herinner me de dag ervoor om 17:00
        </label>
        <Msg state={state} />
        <div className="flex gap-2">
          <button className="btn-primary btn-sm" disabled={pending}>{pending ? "Bezig…" : "Opslaan"}</button>
          <button type="button" className="btn btn-sm" onClick={() => setEdit(false)}>Annuleren</button>
        </div>
      </form>
    );
  }
  const row = (label: string, value: string) => (
    <div className="flex items-baseline justify-between gap-3 border-b border-lijn py-2.5 text-sm">
      <span className="text-steen">{label}</span>
      <span className="text-right text-nacht">{value}</span>
    </div>
  );
  return (
    <div className={`px-4 pb-4 pt-1 ${busy ? "opacity-60" : ""}`}>
      {row("Naam", list.name)}
      {row("Voor", list.dateLabel ?? "geen datum")}
      {row("Herinnering", list.forDate && list.remind ? "de dag ervoor, 17:00" : "uit")}
      <div className="flex flex-wrap gap-2 pt-3.5">
        <button type="button" className="btn btn-sm" onClick={() => setEdit(true)}>Wijzigen</button>
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => start(() => copyListAction(list.id))}>Kopie maken</button>
        <button
          type="button"
          className="btn btn-sm"
          disabled={busy}
          onClick={() => {
            if (confirm(`${list.name} afsluiten? Je vindt hem terug bij Eerdere lijsten.`)) start(() => closeListAction(list.id));
          }}
        >
          Afsluiten
        </button>
      </div>
    </div>
  );
}

/** Acties bij een afgesloten lijst: opnieuw gebruiken (kopie), weer openen of weghalen. */
export function EarlierListActions({ id, name }: { id: string; name: string }) {
  const [busy, start] = useTransition();
  return (
    <span className={`flex shrink-0 flex-wrap gap-1.5 ${busy ? "opacity-60" : ""}`}>
      <button type="button" className="btn btn-sm" disabled={busy} onClick={() => start(() => copyListAction(id))}>Opnieuw gebruiken</button>
      <button type="button" className="btn-ghost text-xs" disabled={busy} onClick={() => start(() => reopenListAction(id))}>Openen</button>
      <button
        type="button"
        className="btn-ghost text-xs"
        disabled={busy}
        onClick={() => {
          if (confirm(`${name} met alles erop definitief weghalen?`)) start(() => deleteListAction(id));
        }}
      >
        Weghalen
      </button>
    </span>
  );
}
