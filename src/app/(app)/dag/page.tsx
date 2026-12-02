import Link from "next/link";
import { Beeldmerk } from "@/components/brand";
import { ProposalCard } from "@/components/hermes-parts";
import { PhoneShell } from "@/components/phone-shell";
import { TaskList } from "@/components/task-row";
import { KIND_COLOR } from "@/components/dashboard";
import { toView } from "@/app/hermes-actions";
import * as agent from "@/lib/agent";
import { getCockpit } from "@/lib/cockpit";
import { addDaysIso, formatLong } from "@/lib/dates";
import { formatDuration } from "@/lib/duration";
import { planMoves } from "@/lib/dayplan";
import { getFocus, isActive } from "@/lib/focus";
import { getEntry } from "@/lib/journal";
import { MOODS } from "@/lib/journal-shared";

export const metadata = { title: "Mijn dag" };

/**
 * Mijn dag (design v3, telefoon): de briefing van Hermes, drie kleine cijfers, wat er vandaag nog komt
 * en wat om jou vraagt (voorstellen, achterstallig, signalen). Vanuit hier naar Dagplan en Focus.
 */
export default async function DayPage() {
  const [c, pending, moves, focus] = await Promise.all([getCockpit(), agent.listProposals({ status: "pending", limit: 20 }), planMoves(), getFocus()]);
  const journal = await getEntry(c.date);
  const others = await Promise.all(pending.filter((p) => p.tool !== "plan_task").map(toView));
  const hour = Number(new Intl.DateTimeFormat("nl-NL", { hour: "numeric", hour12: false, timeZone: "Europe/Amsterdam" }).format(new Date()));
  const hello = hour < 6 ? "Goedenacht" : hour < 12 ? "Goedemorgen" : hour < 18 ? "Goedemiddag" : "Goedenavond";
  const open = c.focus.length + c.rest.length;
  const coming = c.day.filter((b) => !b.past);
  const alerts = c.signals.filter((s) => s.level === "alert" && s.group !== "Taken");
  const asks = others.length + c.overdue.length + alerts.length + (moves.length ? 1 : 0);
  const focusOn = isActive(focus);

  return (
    <PhoneShell active="dag">
      <header>
        <p className="eyebrow capitalize">{formatLong(c.date)}</p>
        <h1 className="mt-1 text-3xl font-bold leading-tight text-nacht">{hello}, Marc</h1>
      </header>

      {/* Hero: de briefing */}
      <section className="relative overflow-hidden rounded-sm p-5 text-white" style={{ background: "linear-gradient(150deg, #1d1640 0%, #2b2170 100%)" }}>
        <Beeldmerk className="pointer-events-none absolute -right-8 -top-6 h-36 w-auto opacity-[0.08]" color="#fff" strokeWidth={14} />
        <p className="relative flex items-center gap-2 text-[11px] uppercase tracking-[0.18em] text-white/60">
          <Beeldmerk className="h-3 w-auto" color="#fff" strokeWidth={26} />
          Chief of staff · {c.briefing ? `${(c.briefing.heading ?? "briefing").toLowerCase()}${c.briefingAt ? ` ${c.briefingAt}` : ""}` : "je dag in het kort"}
        </p>
        <p className="relative mt-3 whitespace-pre-wrap text-[16px] leading-relaxed text-white/90">{c.briefing?.body ?? c.autoBriefing}</p>
      </section>

      {/* Mini-cijfers */}
      <div className="grid grid-cols-3 gap-2">
        {[
          { label: "Open", value: String(open), sub: c.overdue.length ? `${c.overdue.length} te laat` : `${c.doneCount} af` , alert: c.overdue.length > 0 },
          { label: "Vrij", value: c.timeline.dayOver || c.timeline.freeMin == null ? "–" : formatDuration(c.timeline.freeMin), sub: c.timeline.work ? `tot ${c.timeline.work.end}` : "geen werkdag", alert: false },
          { label: "Sport", value: c.training ? `${c.training.sessions}/${c.training.goal}` : "–", sub: "deze week", alert: false },
        ].map((s) => (
          <div key={s.label} className="card relative overflow-hidden px-3 pb-2.5 pt-3">
            <span aria-hidden className={`absolute inset-x-0 top-0 h-[3px] ${s.alert ? "bg-rood" : "bg-nacht"}`} />
            <p className="text-[10px] uppercase tracking-[0.14em] text-steen">{s.label}</p>
            <p className="mt-1 text-2xl font-bold tabular-nums leading-none text-nacht">{s.value}</p>
            <p className={`mt-1 truncate text-[11px] ${s.alert ? "font-bold text-rood" : "text-steen"}`}>{s.sub}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-2">
        <Link href="/focus" className="rounded-sm bg-diep px-4 py-3 text-center text-sm font-bold text-op-nacht">{focusOn ? "Naar je focus" : "Focus starten"}</Link>
        <Link href="/dag/plan" className="btn py-3">{moves.length ? `Dagplan (${moves.length})` : "Dagplan"}</Link>
      </div>

      {/* Dagboek: 's avonds even stilstaan */}
      {hour >= 17 && (
        <Link href="/dagboek" className="card flex items-center justify-between gap-3 px-4 py-3">
          <span className="min-w-0">
            <span className="block text-sm font-bold text-nacht">{journal?.mood ? `Vandaag: ${MOODS[journal.mood - 1]!.label.toLowerCase()} ${MOODS[journal.mood - 1]!.face}` : "Hoe was je dag?"}</span>
            <span className="block text-xs text-steen">{journal ? "Je dagboek van vandaag aanvullen" : "Stemming en twee zinnen in je dagboek"}</span>
          </span>
          <span className="shrink-0 text-sm font-bold text-diep">Dagboek →</span>
        </Link>
      )}

      {/* Vandaag */}
      <section>
        <h2 className="label">Vandaag{c.rhythm.name ? ` · ${c.rhythm.name}` : ""}</h2>
        {coming.length === 0 ? (
          <p className="text-sm text-steen">{c.day.length ? "Je dagritme zit erop." : "Geen dagritme vandaag."}</p>
        ) : (
          <ul className="space-y-1.5">
            {coming.slice(0, 6).map((b) => (
              <li key={b.id} className={`flex gap-3 rounded-sm px-3 py-2 ${b.current ? "border border-diep bg-diep-zacht" : "card"}`}>
                <span aria-hidden className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: KIND_COLOR[b.kind] ?? "var(--lijn)" }} />
                <div className="min-w-0 flex-1">
                  <p className="flex justify-between gap-2 text-sm">
                    <span className={`truncate font-bold ${b.current ? "text-diep" : "text-nacht"}`}>{b.title}</span>
                    <span className="shrink-0 tabular-nums text-xs text-steen">{b.current ? `nu · tot ${b.end}` : `${b.start} tot ${b.end}`}</span>
                  </p>
                  {b.tasks.length > 0 && <p className="truncate text-xs text-steen">{b.tasks.join(" · ")}</p>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Vraagt om jou */}
      <section className="space-y-3">
        <h2 className="label">Vraagt om jou{asks ? ` (${asks})` : ""}</h2>
        {asks === 0 && <p className="text-sm text-steen">Niets. Alles staat op zijn plek.</p>}
        {moves.length > 0 && (
          <Link href="/dag/plan" className="card flex items-center justify-between gap-3 border-diep/40 px-4 py-3">
            <span className="min-w-0">
              <span className="block text-sm font-bold text-nacht">Dagplan van je chief of staff</span>
              <span className="block truncate text-xs text-steen">{moves.length} {moves.length === 1 ? "taak" : "taken"} op een nieuwe plek: {moves.map((m) => m.title).join(", ")}</span>
            </span>
            <span className="shrink-0 text-sm font-bold text-diep">Bekijken →</span>
          </Link>
        )}
        {others.map((p) => (
          <ProposalCard key={p.id} proposal={p} compact />
        ))}
        {c.overdue.length > 0 && (
          <div className="card">
            <p className="border-b border-lijn px-4 py-2 text-xs font-bold text-rood">Achterstallig</p>
            <TaskList tasks={c.overdue} today={c.date} tomorrow={addDaysIso(c.date, 1)} empty="" />
          </div>
        )}
        {alerts.map((s, i) => (
          <Link key={i} href={s.href} className="card block px-4 py-2.5">
            <span className="text-[11px] uppercase tracking-[0.14em] text-rood">{s.group}</span>
            <span className="block text-sm font-bold text-nacht">{s.title}</span>
            {s.detail && <span className="block truncate text-xs text-steen">{s.detail}</span>}
          </Link>
        ))}
      </section>
    </PhoneShell>
  );
}
