"use client";

import Link from "next/link";
import { useActionState, useEffect, useState, useTransition } from "react";
import { captureFullAction } from "@/app/attachment-actions";
import { Beeldmerk } from "./brand";
import { approvePlanAction, finishFocusTaskAction, rejectMoveAction, startFocusAction, stopFocusAction } from "@/app/day-actions";

/* Telefoonschermen uit design v3 (1 december): dagplan goedkeuren en het focusscherm. */

/** Vaste knop onderaan het dagplan: alle verplaatsingen van Hermes in één keer uitvoeren. */
export function ApprovePlanButton({ count, inline = false }: { count: number; inline?: boolean }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  if (!count && !msg) return null;
  const run = () =>
    start(async () => {
      const r = await approvePlanAction();
      setMsg(r.failed ? `${r.executed} gelukt, ${r.failed} niet gelukt: ${r.errors[0]}` : `Plan goedgekeurd: ${r.executed} ${r.executed === 1 ? "taak" : "taken"} verplaatst.`);
    });
  if (inline)
    return msg ? (
      <span role="status" className="self-center text-sm text-ok">
        {msg}
      </span>
    ) : (
      <button type="button" disabled={pending} onClick={run} className="btn-primary">
        {pending ? "Bezig…" : `Plan accepteren · ${count} ${count === 1 ? "wijziging" : "wijzigingen"}`}
      </button>
    );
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
function Countdown({ startedAt, until }: { startedAt: string; until: string }) {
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
  const done = total > 0 ? Math.min(1, Math.max(0, 1 - left / total)) : 1;
  const end = new Intl.DateTimeFormat("nl-NL", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Amsterdam" }).format(new Date(until));
  return (
    <div className="text-center">
      <p className="text-[88px] font-bold leading-none tabular-nums tracking-tight text-nacht md:text-[120px]" role="timer" aria-live="off">
        {now == null ? "--:--" : left > 0 ? clock(left) : "0:00"}
      </p>
      <p className="mt-4 text-sm text-steen">{left > 0 ? `van ${clock(total)} · tot ${end}` : "Tijd is om. Mooi gewerkt."}</p>
      <div className="mx-auto mt-6 h-1.5 max-w-md overflow-hidden rounded-full bg-lijn">
        <div className="h-full rounded-full bg-diep" style={{ width: `${done * 100}%`, transition: "width 1s linear" }} />
      </div>
    </div>
  );
}

/** Gedachte parkeren tijdens focus: één regel, enter, naar de inbox. */
function ParkThought() {
  const [state, action, pending] = useActionState(captureFullAction, null);
  return (
    <form action={action} className="mx-auto max-w-md">
      <div className="relative">
        <input name="text" placeholder="Gedachte parkeren in de inbox..." className="input w-full pr-10" autoComplete="off" />
        <button disabled={pending} className="absolute inset-y-0 right-0 px-3 text-steen hover:text-nacht" aria-label="Naar inbox">
          ↵
        </button>
      </div>
      {state && <p className={`mt-2 text-center text-xs ${state.ok ? "text-ok" : "text-rood"}`}>{state.ok ? state.message : state.error}</p>}
    </form>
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
        <section className="rounded-md border border-diep/50 bg-vlak p-5">
          <p className="text-xs uppercase tracking-[0.18em] text-diep">{block ? (block.deep ? "Nu: diep werk" : "Nu in je dagritme") : "Geen blok nu"}</p>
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
          <button type="button" disabled={pending} onClick={() => start(() => startFocusAction(minutes, taskId || null, block?.title ?? null))} className="btn-primary w-full py-3.5 text-base">
            Focus starten
          </button>
        </section>
        <HeldList held={held} time={time} />
      </div>
    );
  }

  return (
    <div className={`space-y-8 py-6 md:py-12 ${pending ? "opacity-60" : ""}`}>
      <div className="text-center">
        <p className="flex items-center justify-center gap-2 text-xs uppercase tracking-[0.18em] text-steen">
          <Beeldmerk className="h-3.5 w-auto" color="#fff" strokeWidth={26} />
          Focus{active.blockTitle ? ` · ${active.blockTitle}` : ""}
        </p>
        {current ? (
          <>
            <Link href={`/taken/${current.id}`} className="mt-5 block text-3xl font-bold leading-tight text-nacht hover:underline md:text-4xl">
              {current.title}
            </Link>
            {current.meta && <p className="mt-3 text-sm text-sub">{current.meta}</p>}
          </>
        ) : (
          <p className="mt-5 text-2xl font-bold text-nacht">Vrij werken</p>
        )}
      </div>
      <Countdown startedAt={active.startedAt} until={active.until} />
      <div className="flex flex-wrap justify-center gap-2">
        {current && (
          <button type="button" disabled={pending} onClick={() => start(() => finishFocusTaskAction(current.id, next?.id ?? null))} className="btn-primary">
            Klaar met taak
          </button>
        )}
        <button type="button" disabled={pending} onClick={() => start(() => stopFocusAction())} className="px-3 py-2 text-sm font-bold text-diep hover:underline">
          Stoppen
        </button>
      </div>
      {next && <p className="text-center text-xs text-steen">Daarna: {next.title}</p>}
      <ParkThought />
      <div className="mx-auto max-w-md">
        <HeldList held={held} time={time} active />
      </div>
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
