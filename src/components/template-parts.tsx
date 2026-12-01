"use client";

import { useActionState, useEffect, useRef, useTransition } from "react";
import { applyTemplateAction, deleteTemplateAction, saveTemplateAction, type TemplateResult } from "@/app/template-actions";
import { ClientSelect, ProjectSelect, type Option } from "./forms";

/* Taaksjablonen (1 december): maken, aanpassen en gebruiken. */

type Tpl = { id: string; name: string; title: string; area: string; estimateMin: number | null; notes: string | null; subtasks: string[] };

function Msg({ state }: { state: TemplateResult | null }) {
  if (!state || (state.ok && !state.message)) return null;
  return <p role="status" className={`text-sm ${state.ok ? "text-steen" : "font-bold text-rood"}`}>{state.ok ? state.message : state.error}</p>;
}

export function TemplateForm({ tpl }: { tpl?: Tpl }) {
  const [state, action, pending] = useActionState(saveTemplateAction.bind(null, tpl?.id ?? null), null);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state?.ok && !tpl) ref.current?.reset();
  }, [state, tpl]);
  return (
    <form ref={ref} action={action} className="space-y-3">
      <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_130px_110px]">
        <label className="block">
          <span className="label">Naam</span>
          <input name="name" required defaultValue={tpl?.name} placeholder="Nieuwe websiteklant" className="input w-full" />
        </label>
        <label className="block">
          <span className="label">Titel van de taak</span>
          <input name="title" defaultValue={tpl?.title} placeholder="Onboarding {klant}" className="input w-full" />
        </label>
        <label className="block">
          <span className="label">Gebied</span>
          <select name="area" defaultValue={tpl?.area ?? "zakelijk"} className="input w-full">
            <option value="zakelijk">Zakelijk</option>
            <option value="prive">Privé</option>
          </select>
        </label>
        <label className="block">
          <span className="label">Inschatting</span>
          <input name="estimate" defaultValue={tpl?.estimateMin ? `${tpl.estimateMin}m` : ""} placeholder="2u" className="input w-full" />
        </label>
      </div>
      <label className="block">
        <span className="label">Subtaken, één per regel</span>
        <textarea name="subtasks" rows={5} defaultValue={tpl?.subtasks.join("\n")} placeholder={"Intakegesprek plannen\nToegang tot hosting vragen\nOfferte sturen"} className="input w-full" />
      </label>
      <p className="text-xs text-steen">In de titel en subtaken worden {"{klant}"}, {"{maand}"} en {"{jaar}"} ingevuld als je het sjabloon gebruikt.</p>
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-primary" disabled={pending}>{tpl ? "Opslaan" : "Sjabloon maken"}</button>
        <Msg state={state} />
      </div>
    </form>
  );
}

export function TemplateUse({ id, clients, projects, today }: { id: string; clients: Option[]; projects: Option[]; today: string }) {
  const [state, action, pending] = useActionState(applyTemplateAction.bind(null, id), null);
  return (
    <form action={action} className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-[140px_minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
        <label className="block">
          <span className="label">Plannen op</span>
          <input type="date" name="planDate" defaultValue={today} className="input w-full" />
        </label>
        <label className="block">
          <span className="label">Klant</span>
          <ClientSelect clients={clients} />
        </label>
        <label className="block">
          <span className="label">Project</span>
          <ProjectSelect projects={projects} />
        </label>
        <button className="btn-primary" disabled={pending}>{pending ? "Bezig…" : "Gebruiken"}</button>
      </div>
      <Msg state={state} />
    </form>
  );
}

export function DeleteTemplateButton({ id, name }: { id: string; name: string }) {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      className="btn-ghost text-xs"
      disabled={pending}
      onClick={() => {
        if (confirm(`Sjabloon "${name}" weghalen? Taken die je ermee maakte, blijven staan.`)) start(() => void deleteTemplateAction(id));
      }}
    >
      Weghalen
    </button>
  );
}
