"use client";

import { useActionState, useState, useTransition } from "react";
import { deleteJournalAction, saveJournalAction } from "@/app/journal-actions";
import { ENERGY, MOODS } from "@/lib/journal-shared";

/* Dagboek (1 december): stemming, energie, tekst, dankbaar en labels. */

type Entry = { mood: number | null; energy: number | null; body: string | null; gratitude: string | null; tags: string[] } | null;

export function JournalForm({ date, entry, label }: { date: string; entry: Entry; label: string }) {
  const [state, action, pending] = useActionState(saveJournalAction.bind(null, date), null);
  const [mood, setMood] = useState<number | null>(entry?.mood ?? null);
  const [energy, setEnergy] = useState<number | null>(entry?.energy ?? null);
  const [, start] = useTransition();
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="mood" value={mood ?? ""} />
      <input type="hidden" name="energy" value={energy ?? ""} />
      <fieldset>
        <legend className="label">Hoe voel je je? ({label})</legend>
        <div className="grid grid-cols-5 gap-2">
          {MOODS.map((m) => (
            <button
              key={m.value}
              type="button"
              aria-pressed={mood === m.value}
              onClick={() => setMood(mood === m.value ? null : m.value)}
              className={`flex flex-col items-center gap-1 rounded-sm border px-1 py-2.5 text-xs transition-colors ${mood === m.value ? "border-diep bg-diep-zacht font-bold text-diep" : "border-lijn text-steen hover:border-nacht/40"}`}
            >
              <span className="text-2xl leading-none" aria-hidden>{m.face}</span>
              {m.label}
            </button>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="label">Energie</legend>
        <div className="flex gap-1">
          {ENERGY.map((e, i) => (
            <button
              key={e}
              type="button"
              aria-pressed={energy === i + 1}
              title={e}
              onClick={() => setEnergy(energy === i + 1 ? null : i + 1)}
              className={`h-8 flex-1 rounded-sm border text-[11px] transition-colors ${energy != null && i < energy ? "border-nacht bg-nacht text-op-nacht" : "border-lijn text-steen"}`}
            >
              {e}
            </button>
          ))}
        </div>
      </fieldset>
      <label className="block">
        <span className="label">Wat gebeurde er, wat zit je dwars, wat ging goed?</span>
        <textarea name="body" rows={6} defaultValue={entry?.body ?? ""} className="input w-full text-[15px] leading-relaxed" />
      </label>
      <label className="block">
        <span className="label">Waar ben je dankbaar voor?</span>
        <textarea name="gratitude" rows={2} defaultValue={entry?.gratitude ?? ""} className="input w-full" />
      </label>
      <label className="block">
        <span className="label">Labels, met spaties of komma&apos;s</span>
        <input name="tags" defaultValue={entry?.tags.join(", ") ?? ""} placeholder="familie, klant, sport" className="input w-full" autoComplete="off" />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-primary" disabled={pending}>{pending ? "Bezig…" : "Opslaan"}</button>
        {state && <span role="status" className={`text-sm ${state.ok ? "text-steen" : "font-bold text-rood"}`}>{state.ok ? state.message : state.error}</span>}
        {entry && (
          <button
            type="button"
            className="btn-ghost ml-auto text-xs"
            onClick={() => {
              if (confirm("Deze dag uit je dagboek weghalen?")) start(() => deleteJournalAction(date));
            }}
          >
            Weghalen
          </button>
        )}
      </div>
    </form>
  );
}
