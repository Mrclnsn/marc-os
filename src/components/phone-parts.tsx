"use client";

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { approvePlanAction, finishFocusTaskAction, rejectMoveAction, startFocusAction, stopFocusAction } from "@/app/day-actions";

/* Telefoonschermen uit design v3 (1 december): dagplan goedkeuren en het focusscherm. */

/** Vaste knop onderaan het dagplan: alle verplaatsingen van Hermes in één keer uitvoeren. */
export function ApprovePlanButton({ count }: { count: number }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  if (!count && !msg) return null;
  return (
    <div className="fixed inset-x-0 bottom-[calc(3.25rem+env(safe-area-inset-bottom))] z-20 px-5 pb-3 md:bottom-0 md:left-60 md:pb-6">
      <div className="mx-auto max-w-xl">
        {msg && <p role="status" className="mb-2 rounded-sm bg-[var(--vlak)] px-3 py-2 text-center text-sm text-nacht shadow-lg">{msg}</p>}
        {count > 0 && (
          <button
            type="button"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const r = await approvePlanAction();
                setMsg(r.failed ? `${r.executed} gelukt, ${r.failed} niet gelukt: ${r.errors[0]}` : `Plan goedgekeurd: ${r.executed} ${r.executed === 1 ? "taak" : "taken"} verplaatst.`);
              })
            }
            className="w-full rounded-sm bg-diep px-4 py-3.5 text-base font-bold text-op-nacht shadow-lg transition-opacity hover:opacity-90 disabled:opacity-60"
          >
            {pending ? "Bezig…" : `Plan goedkeuren (${count})`}
          </button>
        )}
      </div>
    </div>
  );
}

export function RejectMoveButton({ id }: { id: string }) {
  const [pending, start] = useTransition();
  return (
    <button type="button" disabled={pending} onClick={() => start(() => rejectMoveAction(id))} className="btn-ghost text-xs">
      {pending ? "…" : "Niet doen"}
    </button>
  );
}

/* ---------------- Focus ---------------- */

type FocusTask = { id: string; title: string; meta: string | null };

const pad = (n: number) => String(n).padStart(2, "0");
function clock(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600);
  return h ? `${h}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}` : `${pad(Math.floor(s / 60))}:${pad(s % 60)}`;
}

/** Ring met de resterende tijd. Diep (indigo) voor wat nu telt. */
function Ring({ startedAt, until }: { startedAt: string; until: string }) {
  // Pas na het laden de klok lezen (anders verschillen server en browser een seconde)
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const t = setInterval(tick, 1000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, []);
  const total = new Date(until).getTime() - new Date(startedAt).getTime();
  const left = now == null ? total : new Date(until).getTime() - now;
  const frac = total > 0 ? Math.min(1, Math.max(0, left / total)) : 0;
  const r = 104;
  const c = 2 * Math.PI * r;
  const end = new Intl.DateTimeFormat("nl-NL", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Amsterdam" }).format(new Date(until));
  return (
    <div className="relative mx-auto aspect-square w-full max-w-[260px]">
      <svg viewBox="0 0 240 240" className="h-full w-full -rotate-90">
        <circle cx="120" cy="120" r={r} fill="none" stroke="var(--lijn)" strokeWidth="8" />
        <circle cx="120" cy="120" r={r} fill="none" stroke="var(--diep)" strokeWidth="8" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - frac)} style={{ transition: "stroke-dashoffset 1s linear" }} />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-[11px] uppercase tracking-[0.18em] text-steen">{left > 0 ? "nog" : "klaar"}</span>
        <span className="text-5xl font-bold tabular-nums text-nacht" role="timer" aria-live="off">{now == null ? "--:--" : clock(left)}</span>
        <span className="mt-1 text-xs text-steen">tot {end}</span>
      </div>
    </div>
  );
}

export function FocusScreen({
  active,
  block,
  tasks,
  held,
}: {
  active: { startedAt: string; until: string; taskId: string | null; blockTitle: string | null } | null;
  block: { title: string; end: string; minutesLeft: number; deep: boolean } | null;
  tasks: FocusTask[];
  held: { title: string; body: string; at: string }[];
}) {
  const [pending, start] = useTransition();
  const [minutes, setMinutes] = useState(block && block.minutesLeft >= 10 ? block.minutesLeft : 50);
  const [taskId, setTaskId] = useState(tasks[0]?.id ?? "");
  const current = active ? (tasks.find((t) => t.id === active.taskId) ?? tasks[0] ?? null) : null;
  const next = current ? (tasks.find((t) => t.id !== current.id) ?? null) : null;
  const time = (iso: string) => new Intl.DateTimeFormat("nl-NL", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Amsterdam" }).format(new Date(iso));

  if (!active) {
    const choices = [...new Set([block && block.minutesLeft >= 10 ? block.minutesLeft : null, 25, 50, 90].filter((x): x is number => !!x))];
    return (
      <div className={`space-y-6 ${pending ? "opacity-60" : ""}`}>
        <section className="card p-5">
          <p className="text-[11px] uppercase tracking-[0.18em] text-steen">{block ? (block.deep ? "Nu: diep werk" : "Nu in je dagritme") : "Geen blok nu"}</p>
          <p className="mt-1 text-xl font-bold text-nacht">{block ? `${block.title} tot ${block.end}` : "Kies zelf hoe lang"}</p>
          <p className="mt-1 text-sm text-steen">Tijdens je focus houdt Marc OS meldingen vast. Daarna krijg je ze in één bericht.</p>
        </section>
        <section className="space-y-3">
          <p className="label">Hoe lang</p>
          <div className="flex flex-wrap gap-2">
            {choices.map((m) => (
              <button key={m} type="button" onClick={() => setMinutes(m)} className={`rounded-sm border px-3 py-2 text-sm ${minutes === m ? "border-diep bg-diep-zacht font-bold text-diep" : "border-lijn text-grafiet"}`}>
                {block && m === block.minutesLeft ? `Tot ${block.end} (${m} min)` : `${m} min`}
              </button>
            ))}
          </div>
          {tasks.length > 0 && (
            <label className="block">
              <span className="label">Waaraan werk je</span>
              <select value={taskId} onChange={(e) => setTaskId(e.target.value)} className="input w-full">
                {tasks.map((t) => (
                  <option key={t.id} value={t.id}>{t.title}</option>
                ))}
              </select>
            </label>
          )}
          <button type="button" disabled={pending} onClick={() => start(() => startFocusAction(minutes, taskId || null, block?.title ?? null))} className="w-full rounded-sm bg-diep px-4 py-3.5 text-base font-bold text-op-nacht transition-opacity hover:opacity-90">
            Focus starten
          </button>
        </section>
        <HeldList held={held} time={time} />
      </div>
    );
  }

  return (
    <div className={`space-y-6 ${pending ? "opacity-60" : ""}`}>
      <p className="text-center text-[11px] uppercase tracking-[0.18em] text-diep">{active.blockTitle ?? "Focus"}</p>
      <Ring startedAt={active.startedAt} until={active.until} />
      {current ? (
        <section className="card border-diep/40 p-4">
          <p className="text-[11px] uppercase tracking-[0.18em] text-steen">Waar je nu aan werkt</p>
          <Link href={`/taken/${current.id}`} className="mt-1 block text-lg font-bold leading-snug text-nacht hover:underline">{current.title}</Link>
          {current.meta && <p className="text-xs text-steen">{current.meta}</p>}
          <button type="button" disabled={pending} onClick={() => start(() => finishFocusTaskAction(current.id, next?.id ?? null))} className="mt-3 w-full rounded-sm bg-diep px-4 py-3 text-sm font-bold text-op-nacht transition-opacity hover:opacity-90">
            Taak afronden
          </button>
          {next && <p className="mt-2 text-xs text-steen">Daarna: {next.title}</p>}
        </section>
      ) : (
        <p className="text-center text-sm text-steen">Geen taak gekozen. Werk vrij, of plan iets in voor vandaag.</p>
      )}
      <HeldList held={held} time={time} active />
      <button type="button" disabled={pending} onClick={() => start(() => stopFocusAction())} className="btn w-full">
        Focus stoppen
      </button>
    </div>
  );
}

function HeldList({ held, time, active = false }: { held: { title: string; body: string; at: string }[]; time: (iso: string) => string; active?: boolean }) {
  if (!held.length && !active) return null;
  return (
    <section>
      <p className="label">Vastgehouden meldingen{held.length ? ` (${held.length})` : ""}</p>
      {held.length === 0 ? (
        <p className="text-sm text-steen">Nog niets. Meldingen komen na je focus in één bericht.</p>
      ) : (
        <ul className="divide-y divide-lijn rounded-sm border border-lijn">
          {held.map((h, i) => (
            <li key={i} className="px-3 py-2">
              <p className="flex justify-between gap-2 text-sm">
                <span className="truncate font-bold text-nacht">{h.title}</span>
                <span className="shrink-0 text-xs tabular-nums text-steen">{time(h.at)}</span>
              </p>
              <p className="truncate text-xs text-steen">{h.body}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
