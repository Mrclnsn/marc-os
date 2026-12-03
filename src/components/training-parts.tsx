"use client";

import { DeleteButton } from "./delete-button";
import { Swipe } from "./swipe";
import { useActionState, useEffect, useRef, useTransition } from "react";
import {
  addScheduleItemAction,
  deleteScheduleItemAction,
  deleteWorkoutPlanAction,
  planWorkoutAction,
  setWorkoutPlanStatusAction,
  type TrainingResult,
} from "@/app/training-actions";
import { PLAN_KINDS } from "@/lib/training-shared";

/* Trainingsplan (1 december): vooruit plannen, weekschema en afvinken. */

const WEEKDAYS = ["ma", "di", "wo", "do", "vr", "za", "zo"];

function Msg({ state, ok }: { state: TrainingResult | null; ok: string }) {
  if (!state) return null;
  return <p className={`text-sm ${state.ok ? "text-steen" : "font-bold text-nacht"}`} role="status">{state.ok ? ok : state.error}</p>;
}

function KindSelect({ defaultValue = "kracht" }: { defaultValue?: string }) {
  return (
    <select name="kind" defaultValue={defaultValue} className="input w-full">
      {Object.entries(PLAN_KINDS).map(([k, v]) => (
        <option key={k} value={k}>{v}</option>
      ))}
    </select>
  );
}

/** Knoppen bij een geplande training: afvinken, overslaan of terugzetten, verwijderen. */
export function PlanActions({ id, title, state, status, matched }: { id: string; title: string; state: "done" | "open" | "missed" | "skipped"; status: string; matched: boolean }) {
  const [pending, start] = useTransition();
  const set = (s: "planned" | "done" | "skipped") => start(() => void setWorkoutPlanStatusAction(id, s));
  return (
    <span className={`flex flex-wrap items-center gap-1 ${pending ? "opacity-60" : ""}`}>
      {state !== "done" && state !== "skipped" && (
        <button type="button" className="btn-ghost text-xs" onClick={() => set("done")}>Gedaan</button>
      )}
      {state === "done" && status === "done" && !matched && (
        <button type="button" className="btn-ghost text-xs" onClick={() => set("planned")}>Toch niet</button>
      )}
      {(state === "open" || state === "missed") && (
        <button type="button" className="btn-ghost text-xs" onClick={() => set("skipped")}>Overslaan</button>
      )}
      {state === "skipped" && (
        <button type="button" className="btn-ghost text-xs" onClick={() => set("planned")}>Terugzetten</button>
      )}
      <DeleteButton label={title} confirm={`"${title}" uit de planning halen?`} onDelete={() => start(() => void deleteWorkoutPlanAction(id))} />
    </span>
  );
}

/** Eén training vooruit plannen. */
export function PlanWorkoutForm({ date }: { date: string }) {
  const [state, action, pending] = useActionState(planWorkoutAction, null);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state?.ok) ref.current?.reset();
  }, [state]);
  return (
    <form ref={ref} action={action} className="space-y-3">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <label className="block">
          <span className="label">Datum</span>
          <input type="date" name="date" defaultValue={date} min={date} className="input w-full" required />
        </label>
        <label className="block">
          <span className="label">Soort</span>
          <KindSelect />
        </label>
        <label className="block">
          <span className="label">Tijd</span>
          <input type="time" name="time" className="input w-full" />
        </label>
        <label className="block">
          <span className="label">Minuten</span>
          <input name="durationMin" type="number" min={5} max={600} defaultValue={45} className="input w-full" />
        </label>
      </div>
      <label className="block">
        <span className="label">Omschrijving (mag leeg)</span>
        <input name="title" placeholder="Bijv. Benen bij Virtuagym" className="input w-full" />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-primary" disabled={pending}>Plannen</button>
        <Msg state={state} ok="Gepland." />
      </div>
    </form>
  );
}

export type ScheduleItemView = { id: string; weekday: number; kind: string; label: string; durationMin: number; time: string | null };

/** Vast weekschema: elke week dezelfde trainingen, automatisch twee weken vooruit gepland. */
export function ScheduleEditor({ items }: { items: ScheduleItemView[] }) {
  const [state, action, pending] = useActionState(addScheduleItemAction, null);
  const [removing, start] = useTransition();
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state?.ok) ref.current?.reset();
  }, [state]);
  return (
    <div className="space-y-4">
      {items.length ? (
        <ul className={`divide-y divide-lijn border-y border-lijn text-sm ${removing ? "opacity-60" : ""}`}>
          {items.map((s) => (
            <li key={s.id}>
              <Swipe label={`${s.label} op ${WEEKDAYS[s.weekday - 1]}`} onDelete={() => deleteScheduleItemAction(s.id)}>
                <div className="group flex items-center gap-3 py-2">
                  <span className="w-8 font-bold uppercase text-nacht">{WEEKDAYS[s.weekday - 1]}</span>
                  <span className="min-w-0 flex-1 truncate text-grafiet">
                    {s.label}
                    <span className="text-steen"> · {s.time ? `${s.time}, ` : ""}{s.durationMin} min</span>
                  </span>
                  <DeleteButton
                    label={`${s.label} op ${WEEKDAYS[s.weekday - 1]}`}
                    confirm={`${s.label} op ${WEEKDAYS[s.weekday - 1]} uit het weekschema halen? Open planningen vanaf vandaag gaan mee.`}
                    onDelete={() => start(() => void deleteScheduleItemAction(s.id))}
                  />
                </div>
              </Swipe>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-steen">Nog geen weekschema. Kies hieronder dagen en een soort; Marc OS plant ze dan steeds twee weken vooruit.</p>
      )}
      <form ref={ref} action={action} className="space-y-3">
        <fieldset>
          <legend className="label">Dagen</legend>
          <div className="flex flex-wrap gap-1.5">
            {WEEKDAYS.map((d, i) => (
              <label key={d} className="chip cursor-pointer has-[:checked]:bg-diep has-[:checked]:text-op-nacht">
                <input type="checkbox" name="weekday" value={i + 1} className="sr-only" />
                {d}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid grid-cols-3 gap-3">
          <label className="block">
            <span className="label">Soort</span>
            <KindSelect />
          </label>
          <label className="block">
            <span className="label">Tijd</span>
            <input type="time" name="time" className="input w-full" />
          </label>
          <label className="block">
            <span className="label">Minuten</span>
            <input name="durationMin" type="number" min={5} max={600} defaultValue={45} className="input w-full" />
          </label>
        </div>
        <label className="block">
          <span className="label">Omschrijving (mag leeg)</span>
          <input name="title" placeholder="Bijv. Kracht bovenlichaam" className="input w-full" />
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <button className="btn-primary" disabled={pending}>Toevoegen aan schema</button>
          <Msg state={state} ok="Toegevoegd en ingepland." />
        </div>
      </form>
    </div>
  );
}
