import Link from "next/link";
import { PhoneShell } from "@/components/phone-shell";
import { ApprovePlanButton, RejectMoveButton } from "@/components/phone-parts";
import { KIND_COLOR } from "@/components/dashboard";
import { listTasks } from "@/lib/data";
import { planMoves, type PlanMove } from "@/lib/dayplan";
import { formatDuration } from "@/lib/duration";
import { today } from "@/lib/dates";
import { dayRhythm, nowMinutes } from "@/lib/rhythm";
import { toMin } from "@/lib/rhythm-shared";

export const metadata = { title: "Dagplan" };

/**
 * Dagplan van je chief of staff (design v3, telefoon): de blokken van vandaag met wat erin staat, en wat Hermes
 * wil verplaatsen ("Verplaatst"). Plan goedkeuren voert alle plan_task-voorstellen in één keer uit.
 */
export default async function DayPlanPage() {
  const t = today();
  const [r, tasks, moves] = await Promise.all([dayRhythm(t), listTasks({ view: "today" }), planMoves()]);
  const now = nowMinutes();
  const movedIds = new Set(moves.map((m) => m.taskId));
  const intoToday = moves.filter((m) => m.date === t);
  const elsewhere = moves.filter((m) => m.date !== t);
  const blocks = [...r.blocks].sort((a, b) => a.startTime.localeCompare(b.startTime));
  const loose = tasks.filter((x) => x.planDate === t && !x.planBlockId && !movedIds.has(x.id));
  const looseMoves = intoToday.filter((m) => !m.blockId);

  return (
    <PhoneShell active="plan">
      <header>
        <p className="eyebrow">Chief of staff · voorstel</p>
        <h1 className="mt-1 text-3xl font-bold leading-tight text-nacht">Dagplan</h1>
        <p className="mt-1 text-sm text-steen">
          {moves.length
            ? `Je chief of staff stelt ${moves.length} ${moves.length === 1 ? "wijziging" : "wijzigingen"} voor. Keur ze in één keer goed, of zeg per taak "niet doen".`
            : "Geen voorstellen open. Zo staat je dag nu."}
        </p>
      </header>

      {blocks.length === 0 && <p className="text-sm text-steen">Vandaag staat er geen dagritme.</p>}

      <ol className="relative space-y-2">
        <span aria-hidden className="absolute bottom-2 left-[3.05rem] top-2 w-px bg-lijn" />
        {blocks.map((b) => {
          const from = toMin(b.startTime);
          const to = toMin(b.endTime);
          const current = from <= now && to > now;
          const past = to <= now;
          const inBlock = tasks.filter((x) => x.planDate === t && x.planBlockId === b.id);
          const incoming = intoToday.filter((m) => m.blockId === b.id);
          const planned = [...inBlock.filter((x) => !movedIds.has(x.id)).map((x) => x.estimateMin ?? 0), ...incoming.map((m) => m.estimateMin ?? 0)].reduce((s, n) => s + n, 0);
          const tight = planned > to - from;
          return (
            <li key={b.id} className={`relative flex gap-3 ${past && !incoming.length ? "opacity-50" : ""}`}>
              <span className="w-10 shrink-0 pt-2.5 text-right text-xs tabular-nums text-steen">{b.startTime}</span>
              <span aria-hidden className="relative z-[1] mt-[13px] h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: KIND_COLOR[b.kind] ?? "var(--lijn)" }} />
              <div className={`min-w-0 flex-1 rounded-sm px-3 py-2 ${current ? "border border-diep bg-diep-zacht" : "card"}`}>
                <p className="flex items-baseline justify-between gap-2">
                  <span className={`truncate text-sm font-bold ${current ? "text-diep" : "text-nacht"}`}>{b.title}</span>
                  <span className={`shrink-0 text-[11px] tabular-nums ${tight ? "font-bold text-rood" : "text-steen"}`}>
                    {planned ? `${formatDuration(planned)} van ${formatDuration(to - from)}` : `tot ${b.endTime}`}
                  </span>
                </p>
                {(inBlock.length > 0 || incoming.length > 0) && (
                  <ul className="mt-1 space-y-1">
                    {inBlock.map((x) => (
                      <li key={x.id} className={`text-sm ${movedIds.has(x.id) ? "text-steen line-through" : "text-grafiet"}`}>
                        <Link href={`/taken/${x.id}`} className="hover:underline">{x.title}</Link>
                        {movedIds.has(x.id) && <span className="ml-1 text-[11px] no-underline">gaat weg</span>}
                      </li>
                    ))}
                    {incoming.map((m) => (
                      <MoveRow key={m.proposalId} m={m} />
                    ))}
                  </ul>
                )}
              </div>
            </li>
          );
        })}
      </ol>

      {(loose.length > 0 || looseMoves.length > 0) && (
        <section>
          <h2 className="label">Vandaag, zonder blok</h2>
          <ul className="card space-y-1 px-3 py-2">
            {loose.map((x) => (
              <li key={x.id} className="text-sm text-grafiet">{x.title}</li>
            ))}
            {looseMoves.map((m) => (
              <MoveRow key={m.proposalId} m={m} />
            ))}
          </ul>
        </section>
      )}

      {elsewhere.length > 0 && (
        <section>
          <h2 className="label">Naar een andere dag</h2>
          <ul className="card space-y-1 px-3 py-2">
            {elsewhere.map((m) => (
              <MoveRow key={m.proposalId} m={m} showTo />
            ))}
          </ul>
        </section>
      )}

      <ApprovePlanButton count={moves.length} />
    </PhoneShell>
  );
}

function MoveRow({ m, showTo = false }: { m: PlanMove; showTo?: boolean }) {
  return (
    <li className="flex items-start justify-between gap-2 border-l-2 border-diep py-0.5 pl-2">
      <span className="min-w-0">
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="rounded-sm bg-diep-zacht px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.08em] text-diep">{m.from === "niet gepland" ? "Ingepland" : "Verplaatst"}</span>
          <span className="text-sm font-bold text-nacht">{m.title}</span>
          {m.estimateMin ? <span className="text-xs text-steen">{formatDuration(m.estimateMin)}</span> : null}
        </span>
        <span className="block text-xs text-steen">
          {showTo ? `${m.from} → ${m.to}` : `was: ${m.from}${m.time ? ` · om ${m.time}` : ""}`}
          {m.reason ? ` · ${m.reason}` : ""}
        </span>
      </span>
      <RejectMoveButton id={m.proposalId} />
    </li>
  );
}
