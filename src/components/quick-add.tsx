"use client";

import { useMemo, useState } from "react";
import { createTaskAction } from "@/app/actions";
import { parseQuickTask } from "@/lib/quick-parse";
import { AreaSelect, ClientSelect, ProjectSelect, type Option } from "./forms";

type Defaults = {
  area?: "zakelijk" | "prive";
  clientId?: string | null;
  projectId?: string | null;
  planDate?: string | null;
};

const todayIso = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam" }).format(new Date());

/**
 * Snel een taak toevoegen, ook in gewone taal (1 december): "Offerte Vobis morgen 14:00 1u !1 @Vobis".
 * Onder het veld staat wat er herkend is. Extra velden zitten achter "Meer"; wat je typt gaat voor.
 */
export function QuickAddTask({ clients, projects, defaults = {}, placeholder = "Nieuwe taak... (bijv. offerte Vobis morgen 14:00 1u !1)" }: { clients: Option[]; projects: Option[]; defaults?: Defaults; placeholder?: string }) {
  const [text, setText] = useState("");
  const [key, setKey] = useState(0);
  const parsed = useMemo(() => (text.trim() ? parseQuickTask(text, todayIso(), { clients, projects }) : null), [text, clients, projects]);
  return (
    <form
      key={key}
      action={async (fd) => {
        await createTaskAction(fd);
        setText("");
        setKey((k) => k + 1);
      }}
      className="card p-2"
    >
      <input type="hidden" name="quick" value="1" />
      <div className="flex gap-2">
        <input name="title" required value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder} className="input flex-1 border-0 focus:border-0" autoComplete="off" aria-label="Nieuwe taak" />
        <button className="btn-primary">Toevoegen</button>
      </div>
      {parsed && parsed.chips.length > 0 && (
        <p className="flex flex-wrap items-center gap-1.5 px-3 pb-1 pt-1.5 text-xs text-steen" aria-live="polite">
          <span className="font-bold text-nacht">{parsed.title}</span>
          {parsed.chips.map((c) => (
            <span key={c} className="rounded-sm bg-diep-zacht px-1.5 py-0.5 text-diep">{c}</span>
          ))}
        </p>
      )}
      <details className="mt-1 px-1">
        <summary className="cursor-pointer select-none text-xs text-steen">Meer</summary>
        <div className="mt-2 grid grid-cols-2 gap-2 md:grid-cols-4">
          <AreaSelect value={defaults.area} />
          <ClientSelect clients={clients} value={defaults.clientId} />
          <ProjectSelect projects={projects} value={defaults.projectId} />
          <input type="date" name="planDate" defaultValue={defaults.planDate ?? ""} className="input" title="Wanneer doe je het" />
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-steen">
          Typ gewoon: <b>morgen</b>, <b>vrijdag</b>, <b>15 dec</b>, <b>om 14:00</b>, <b>voor vrijdag</b> (deadline), <b>30m</b> of <b>1u</b>, <b>!1</b> (hoog), <b>#privé</b>, <b>@klant</b> of <b>@project</b>, <b>wacht op Jan</b>, <b>elke week</b>.
        </p>
      </details>
    </form>
  );
}
