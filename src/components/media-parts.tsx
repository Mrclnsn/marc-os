"use client";

import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { addMediaAction, deleteMediaAction, rateMediaAction, saveMediaAction, setMediaProgressAction, setMediaStatusAction, type MediaResult } from "@/app/media-actions";
import { MEDIA_KINDS, MEDIA_STATUS, statusLabel } from "@/lib/media-shared";

/* Media en lezen (1 december): formulieren, sterren en knoppen. */

function Msg({ state }: { state: MediaResult | null }) {
  if (!state || (state.ok && !state.message)) return null;
  return <p className={`text-sm ${state.ok ? "text-steen" : "font-bold text-rood"}`} role="status">{state.ok ? state.message : state.error}</p>;
}

export function AddMediaForm({ defaultKind = "book" }: { defaultKind?: string }) {
  const [state, action, pending] = useActionState(addMediaAction, null);
  const ref = useRef<HTMLFormElement>(null);
  const [kind, setKind] = useState(defaultKind);
  useEffect(() => {
    if (state?.ok) ref.current?.reset();
  }, [state]);
  const unit = MEDIA_KINDS[kind as keyof typeof MEDIA_KINDS]?.unit;
  return (
    <form ref={ref} action={action} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-[minmax(0,1fr)_200px_130px_150px_110px]">
        <label className="block">
          <span className="label">Titel</span>
          <input name="title" required placeholder="Wat wil je lezen, kijken of luisteren?" className="input w-full" autoComplete="off" />
        </label>
        <label className="block">
          <span className="label">{kind === "book" || kind === "article" ? "Auteur" : "Maker"}</span>
          <input name="creator" className="input w-full" autoComplete="off" />
        </label>
        <label className="block">
          <span className="label">Soort</span>
          <select name="kind" value={kind} onChange={(e) => setKind(e.target.value)} className="input w-full">
            {Object.entries(MEDIA_KINDS).map(([k, v]) => (
              <option key={k} value={k}>{v.label}</option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="label">Status</span>
          <select name="status" defaultValue="want" className="input w-full">
            {Object.keys(MEDIA_STATUS).map((k) => (
              <option key={k} value={k}>{statusLabel(k, kind)}</option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="label">{unit === "blz" ? "Bladzijden" : unit ? "Afleveringen" : "Totaal"}</span>
          <input name="progressTotal" type="number" min={1} disabled={!unit} className="input w-full" />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-primary" disabled={pending}>{pending ? "Bezig…" : "Toevoegen"}</button>
        <Msg state={state} />
      </div>
    </form>
  );
}

export function Stars({ id, rating, size = "text-lg" }: { id: string; rating: number | null; size?: string }) {
  const [pending, start] = useTransition();
  const [hover, setHover] = useState<number | null>(null);
  const shown = hover ?? rating ?? 0;
  return (
    <span className={`inline-flex ${pending ? "opacity-60" : ""}`} onMouseLeave={() => setHover(null)} role="radiogroup" aria-label="Beoordeling">
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={rating === n}
          aria-label={`${n} van 5`}
          disabled={pending}
          onMouseEnter={() => setHover(n)}
          onClick={() => start(() => rateMediaAction(id, rating === n ? null : n))}
          className={`${size} leading-none transition-colors ${n <= shown ? "text-diep" : "text-lijn"}`}
        >
          ★
        </button>
      ))}
    </span>
  );
}

export function StatusActions({ id, status, kind }: { id: string; status: string; kind: string }) {
  const [pending, start] = useTransition();
  const btn = (to: string, label: string, primary = false) => (
    <button key={to} type="button" disabled={pending} onClick={() => start(() => setMediaStatusAction(id, to))} className={primary ? "btn text-xs" : "btn-ghost text-xs"}>
      {label}
    </button>
  );
  const read = kind === "book" || kind === "article";
  return (
    <div className={`flex flex-wrap gap-1.5 ${pending ? "opacity-60" : ""}`}>
      {status === "want" && btn("busy", read ? "Begonnen" : "Gestart", true)}
      {status === "busy" && btn("done", read ? "Uitgelezen" : "Klaar", true)}
      {status === "busy" && btn("dropped", "Wegleggen")}
      {(status === "done" || status === "dropped") && btn("busy", "Opnieuw")}
      {status === "dropped" && btn("want", "Terug op de lijst")}
    </div>
  );
}

/** Snel de bladzijde of aflevering bijwerken. */
export function ProgressInput({ id, progress, total, unit }: { id: string; progress: number | null; total: number | null; unit: string }) {
  const [pending, start] = useTransition();
  const [v, setV] = useState(progress == null ? "" : String(progress));
  return (
    <form
      className={`flex items-center gap-1.5 text-xs text-steen ${pending ? "opacity-60" : ""}`}
      onSubmit={(e) => {
        e.preventDefault();
        const n = Number(v);
        if (Number.isFinite(n)) start(() => setMediaProgressAction(id, n));
      }}
    >
      <input value={v} onChange={(e) => setV(e.target.value)} inputMode="numeric" aria-label={unit === "blz" ? "Bladzijde" : "Aflevering"} className="input h-7 w-16 px-2 py-0 text-xs" />
      <span>{total ? `van ${total} ${unit}` : unit}</span>
      {v !== (progress == null ? "" : String(progress)) && <button className="btn-ghost text-xs" disabled={pending}>Opslaan</button>}
    </form>
  );
}

export type MediaFormValue = {
  id: string;
  title: string;
  kind: string;
  creator: string | null;
  status: string;
  startedAt: string | null;
  finishedAt: string | null;
  progress: number | null;
  progressTotal: number | null;
  recommendedBy: string | null;
  url: string | null;
  notes: string | null;
};

export function MediaForm({ item }: { item: MediaFormValue }) {
  const [state, action, pending] = useActionState(saveMediaAction.bind(null, item.id), null);
  const [kind, setKind] = useState(item.kind);
  const [, start] = useTransition();
  const unit = MEDIA_KINDS[kind as keyof typeof MEDIA_KINDS]?.unit;
  return (
    <form action={action} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block sm:col-span-2">
          <span className="label">Titel</span>
          <input name="title" required defaultValue={item.title} className="input w-full" />
        </label>
        <label className="block">
          <span className="label">{kind === "book" || kind === "article" ? "Auteur" : "Maker"}</span>
          <input name="creator" defaultValue={item.creator ?? ""} className="input w-full" />
        </label>
        <label className="block">
          <span className="label">Soort</span>
          <select name="kind" value={kind} onChange={(e) => setKind(e.target.value)} className="input w-full">
            {Object.entries(MEDIA_KINDS).map(([k, v]) => (
              <option key={k} value={k}>{v.label}</option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="label">Status</span>
          <select name="status" defaultValue={item.status} className="input w-full">
            {Object.keys(MEDIA_STATUS).map((k) => (
              <option key={k} value={k}>{statusLabel(k, kind)}</option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="label">Aangeraden door</span>
          <input name="recommendedBy" defaultValue={item.recommendedBy ?? ""} className="input w-full" />
        </label>
        <label className="block">
          <span className="label">Begonnen</span>
          <input name="startedAt" type="date" defaultValue={item.startedAt ?? ""} className="input w-full" />
        </label>
        <label className="block">
          <span className="label">Klaar</span>
          <input name="finishedAt" type="date" defaultValue={item.finishedAt ?? ""} className="input w-full" />
        </label>
        {unit && (
          <>
            <label className="block">
              <span className="label">{unit === "blz" ? "Bij bladzijde" : "Bij aflevering"}</span>
              <input name="progress" type="number" min={0} defaultValue={item.progress ?? ""} className="input w-full" />
            </label>
            <label className="block">
              <span className="label">{unit === "blz" ? "Bladzijden" : "Afleveringen"}</span>
              <input name="progressTotal" type="number" min={1} defaultValue={item.progressTotal ?? ""} className="input w-full" />
            </label>
          </>
        )}
        <label className="block sm:col-span-2">
          <span className="label">Link</span>
          <input name="url" type="url" defaultValue={item.url ?? ""} placeholder="https://" className="input w-full" />
        </label>
      </div>
      <label className="block">
        <span className="label">Notities, quotes en wat je ervan vond</span>
        <textarea name="notes" rows={8} defaultValue={item.notes ?? ""} className="input w-full text-[15px] leading-relaxed" />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-primary" disabled={pending}>{pending ? "Bezig…" : "Opslaan"}</button>
        <Msg state={state} />
        <button
          type="button"
          className="btn-ghost ml-auto text-sm"
          onClick={() => {
            if (confirm(`${item.title} weghalen?`)) start(() => deleteMediaAction(item.id));
          }}
        >
          Weghalen
        </button>
      </div>
    </form>
  );
}
