"use client";

import { useState, useTransition } from "react";
import { addProjectMilestoneAction, deleteProjectMilestoneAction, toggleProjectMilestoneAction } from "@/app/actions";
import type { ProjectMilestone } from "@/db/schema";

const nlDate = new Intl.DateTimeFormat("nl-NL", { day: "numeric", month: "short", year: "numeric" });
const fmt = (iso: string) => nlDate.format(new Date(`${iso}T12:00:00`));

/** Mijlpalen als tijdlijn: afvinken, verwijderen en toevoegen. */
export function ProjectMilestones({ projectId, items, today }: { projectId: string; items: ProjectMilestone[]; today: string }) {
  const [list, setList] = useState(items);
  const [seen, setSeen] = useState(items);
  if (seen !== items) {
    setSeen(items);
    setList(items);
  }
  const [pending, start] = useTransition();
  const nextId = list.find((m) => !m.done)?.id;

  return (
    <div className="card px-4 py-3">
      {list.length === 0 ? (
        <p className="py-1 text-sm text-steen">Nog geen mijlpalen. Een mijlpaal is een tussenstap met een datum, zoals „ontwerp akkoord” of „livegang”.</p>
      ) : (
        <ol className="relative ml-1.5 border-l-2 border-lijn">
          {list.map((m) => {
            const late = !m.done && m.dueDate != null && m.dueDate < today;
            return (
              <li key={m.id} className="group/ms relative flex items-start gap-3 py-2 pl-5">
                <button
                  type="button"
                  aria-label={m.done ? `Heropenen: ${m.title}` : `Afvinken: ${m.title}`}
                  onClick={() => {
                    setList((l) => l.map((x) => (x.id === m.id ? { ...x, done: !m.done } : x)));
                    start(() => toggleProjectMilestoneAction(m.id, !m.done));
                  }}
                  className={`absolute -left-[9px] top-[11px] h-4 w-4 rotate-45 border-2 transition-colors ${
                    m.done ? "border-nacht bg-nacht" : m.id === nextId ? "border-nacht bg-vlak" : "border-steen bg-vlak hover:border-nacht"
                  }`}
                />
                <div className="min-w-0 flex-1">
                  <p className={`text-sm ${m.done ? "text-steen line-through" : m.id === nextId ? "font-bold text-nacht" : "text-grafiet"}`}>{m.title}</p>
                  {m.dueDate && (
                    <p className={`text-xs ${late ? "font-bold text-nacht" : "text-steen"}`}>
                      {late ? "Te laat: " : ""}
                      {fmt(m.dueDate)}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setList((l) => l.filter((x) => x.id !== m.id));
                    start(() => deleteProjectMilestoneAction(m.id));
                  }}
                  aria-label={`Verwijderen: ${m.title}`}
                  className="btn-ghost px-1.5 py-0 text-xs md:opacity-0 md:group-hover/ms:opacity-100"
                >
                  ✕
                </button>
              </li>
            );
          })}
        </ol>
      )}
      <form
        action={(fd) => start(() => addProjectMilestoneAction(projectId, fd))}
        className="mt-2 flex flex-wrap gap-2 border-t border-lijn pt-3"
      >
        <input name="title" required placeholder="Nieuwe mijlpaal..." className="input min-w-40 flex-1" aria-label="Mijlpaal" />
        <input type="date" name="dueDate" className="input" aria-label="Datum mijlpaal" />
        <button className="btn" disabled={pending}>Toevoegen</button>
      </form>
    </div>
  );
}
