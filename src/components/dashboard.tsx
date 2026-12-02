import Link from "next/link";
import type { Cockpit, GoalCard } from "@/lib/cockpit";
import { formatDuration } from "@/lib/duration";
import { Beeldmerk } from "./brand";
import { StatusChip } from "./goal-view";
import { Panel } from "./cockpit";

/*
 * Vandaag volgens design v3 (1 december): briefingstrook van Hermes, vier cijfers, doelenrij
 * en drie kolommen (dagritme, klanten en projecten, inbox). Eén accent: Diep (indigo) voor wat nu telt.
 */

/* ---------------- Briefingstrook ---------------- */

/** Altijd donker (Nacht naar indigo), ook in de lichte stand: Hermes is de stem bovenaan. */
export function HermesStrip({ briefing, auto, at, pending }: { briefing: Cockpit["briefing"]; auto: string; at: string | null; pending: number }) {
  const body = briefing?.body ?? auto;
  const first = body.split(/\n+/).find((l) => l.trim())?.replace(/^[#*\-\s]+/, "") ?? "";
  return (
    <section className="relative overflow-hidden rounded-sm text-white" style={{ background: "linear-gradient(115deg, #16112b 0%, #16112b 45%, #2b2170 100%)" }}>
      <Beeldmerk className="pointer-events-none absolute -right-6 -top-4 h-40 w-auto opacity-[0.07]" color="#fff" strokeWidth={14} />
      <div className="relative flex flex-col gap-4 p-5 md:flex-row md:items-center md:gap-6 md:px-6">
        <div className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-white/25">
          <Beeldmerk className="w-6" color="#fff" strokeWidth={24} />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] uppercase tracking-[0.18em] text-white/55">
            Chief of staff · {briefing ? `${(briefing.heading ?? "briefing").toLowerCase()}${at ? ` ${at}` : ""}` : "je dag in het kort"}
          </p>
          <p className="mt-1 line-clamp-2 text-[15px] leading-snug text-white/90 md:text-base">{first}</p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <a href="#briefing" className="inline-flex items-center rounded-sm border border-white/30 px-3.5 py-2 text-sm font-bold text-white transition-colors hover:bg-white/10">
            Lees briefing
          </a>
          {pending > 0 ? (
            <Link href="/hermes?tab=akkoord" className="inline-flex items-center gap-2 rounded-sm bg-white px-3.5 py-2 text-sm font-bold text-[#16112b] transition-opacity hover:opacity-90">
              Plan goedkeuren <span className="rounded-sm bg-[#5a4bd1] px-1.5 text-xs text-white">{pending}</span>
            </Link>
          ) : (
            <Link href="/hermes" className="inline-flex items-center rounded-sm bg-white px-3.5 py-2 text-sm font-bold text-[#16112b] transition-opacity hover:opacity-90">
              Vraag je chief of staff
            </Link>
          )}
        </div>
      </div>
      <div id="briefing" className="relative hidden scroll-mt-24 border-t border-white/10 px-5 py-4 target:block md:px-6">
        <p className="max-w-3xl whitespace-pre-wrap text-[15px] leading-relaxed text-white/85">{body}</p>
        {!briefing && <p className="mt-2 text-xs text-white/50">Automatisch samengesteld. Op werkdagen schrijft je chief of staff hier om 07:30 je ochtendbriefing.</p>}
        <a href="#" className="mt-3 inline-block text-xs text-white/60 hover:text-white">Inklappen</a>
      </div>
    </section>
  );
}

/* ---------------- Vier cijfers ---------------- */

type Stat = { label: string; value: string; sub: string; href?: string; tone?: "alert" | "ok" };

export function StatRow({ c }: { c: Cockpit }) {
  const open = c.focus.length + c.rest.length;
  const t = c.timeline;
  const stats: Stat[] = [
    { label: "Open taken", value: String(open), sub: c.overdue.length ? `${c.overdue.length} achterstallig` : `${c.doneCount} afgerond vandaag`, href: "#taken", tone: c.overdue.length ? "alert" : undefined },
    {
      label: "Vrije werktijd",
      value: t.dayOver || t.freeMin == null ? "–" : formatDuration(t.freeMin),
      sub: !t.work ? "geen werkdag" : t.dayOver ? "werkdag voorbij" : t.plannedMin ? `${formatDuration(t.plannedMin)} ingeschat` : `tot ${t.work.end}`,
      href: "/planning",
      tone: t.freeMin != null && t.plannedMin > t.freeMin ? "alert" : undefined,
    },
    c.habitTotals.total
      ? { label: "Gewoontes vandaag", value: `${c.habitTotals.done}/${c.habitTotals.total}`, sub: c.habitTotals.weekPct != null ? `${c.habitTotals.weekPct}% deze week` : "vandaag", href: "#gewoontes", tone: c.habitTotals.done >= c.habitTotals.total ? "ok" : undefined }
      : { label: "Gewoontes vandaag", value: "–", sub: "nog geen gewoontes", href: "/planning/gewoontes" },
    c.training
      ? {
          label: "Trainingen deze week",
          value: `${c.training.sessions}/${c.training.goal}`,
          sub: c.training.today.length ? `vandaag: ${c.training.today.join(", ")}` : c.training.sessions >= c.training.goal ? "weekdoel gehaald" : `nog ${c.training.goal - c.training.sessions} te gaan`,
          href: "/gezondheid",
          tone: c.training.sessions >= c.training.goal ? "ok" : undefined,
        }
      : { label: "Trainingen deze week", value: "–", sub: "Apple Health niet gekoppeld", href: "/gezondheid" },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {stats.map((s) => (
        <StatTile key={s.label} s={s} />
      ))}
    </div>
  );
}

function StatTile({ s }: { s: Stat }) {
  const inner = (
    <>
      <span aria-hidden className={`accent absolute inset-x-0 top-0 h-[3px] ${s.tone === "alert" ? "bg-rood" : "bg-nacht"}`} />
      <span className="hud-mono block text-[11px] uppercase tracking-[0.14em] text-steen">{s.label}</span>
      <span className="glow hud-mono mt-2 block text-3xl font-bold leading-none tabular-nums text-nacht">{s.value}</span>
      <span className={`mt-1.5 block truncate text-xs ${s.tone === "alert" ? "font-bold text-rood" : s.tone === "ok" ? "text-ok" : "text-steen"}`}>{s.sub}</span>
    </>
  );
  const cls = "card hoeken relative block min-w-0 overflow-hidden px-4 pb-3.5 pt-4";
  return s.href ? (
    <Link href={s.href} className={`${cls} transition-colors hover:border-nacht/50`}>{inner}</Link>
  ) : (
    <div className={cls}>{inner}</div>
  );
}

/* ---------------- Doelenrij ---------------- */

export function GoalRowCards({ goals }: { goals: GoalCard[] }) {
  if (!goals.length) {
    return (
      <Link href="/doelen" className="card block px-4 py-3 text-sm text-steen hover:border-nacht/50">
        Nog geen lopende doelen. Stel er een in op <span className="font-bold text-nacht">Doelen</span>, bijvoorbeeld omzet of vier keer per week sporten.
      </Link>
    );
  }
  return (
    <div className="-mx-5 flex snap-x gap-3 overflow-x-auto px-5 pb-1 md:mx-0 md:grid md:grid-cols-2 md:overflow-visible md:px-0 xl:grid-cols-4">
      {goals.map((g) => (
        <GoalTile key={g.id} g={g} />
      ))}
    </div>
  );
}

function GoalTile({ g }: { g: GoalCard }) {
  return (
    <Link
      href={`/doelen/${g.id}`}
      className={`card relative block w-[78vw] max-w-sm shrink-0 snap-start overflow-hidden px-4 pb-3.5 pt-3.5 transition-colors hover:border-nacht/50 md:w-auto md:max-w-none ${g.featured ? "border-diep/40 bg-diep-vlak" : ""}`}
    >
      {g.featured && <span aria-hidden className="absolute inset-x-0 top-0 h-[3px] bg-diep" />}
      <div className="flex items-center justify-between gap-2">
        <span className={`truncate text-[11px] uppercase tracking-[0.14em] ${g.featured ? "font-bold text-diep" : "text-steen"}`}>{g.featured ? "Hoofddoel" : g.areaLabel}</span>
        <StatusChip status={g.status} />
      </div>
      <p className="mt-1.5 line-clamp-1 text-sm font-bold text-nacht">{g.title}</p>
      <p className="mt-1 text-2xl font-bold leading-none tabular-nums text-nacht">
        {g.valueLabel}
        <span className="text-sm font-normal text-steen"> / {g.targetLabel}</span>
      </p>
      <div className="relative mt-3 h-1.5 rounded-[2px] bg-parel">
        <div className={`h-full rounded-[2px] ${g.featured ? "bg-diep" : "bg-nacht"}`} style={{ width: `${Math.min(100, g.pct)}%` }} />
        {g.expectedPct != null && g.expectedPct > 0 && g.expectedPct < 100 && (
          <span aria-hidden title={`Verwacht rond deze tijd: ${g.expectedPct}%`} className="absolute -bottom-1 -top-1 w-[2px] bg-steen" style={{ left: `calc(${g.expectedPct}% - 1px)` }} />
        )}
      </div>
      <p className="mt-2 line-clamp-1 text-xs text-steen">{g.hint}</p>
    </Link>
  );
}

/* ---------------- Dagritme ---------------- */

/** Kleur per soort blok (design v3): diep werk in het accent, klantwerk Nacht, de rest in tinten. */
export const KIND_COLOR: Record<string, string> = {
  diep_werk: "var(--diep)",
  klantwerk: "var(--nacht)",
  sport: "#5f5a75",
  administratie: "#aaa7b8",
  prive: "#aaa7b8",
  leren: "#8a8796",
  dagstart: "#8a8796",
  dagafsluiting: "#8a8796",
  weekreview: "#8a8796",
  pauze: "var(--lijn)",
  overig: "var(--lijn)",
};

export function DayRhythm({ day, name }: { day: Cockpit["day"]; name: string | null }) {
  return (
    <Panel title="Dagritme" aside={<Link href="/planning" className="hover:text-nacht">{name ? `${name} · planning` : "Planning"}</Link>}>
      {day.length === 0 ? (
        <p className="px-4 py-5 text-sm text-steen">
          Vandaag staat er geen dagritme. <Link href="/planning/dagritme" className="font-bold text-nacht hover:underline">Stel er een in</Link>.
        </p>
      ) : (
        <ol className="relative px-4 py-3">
          <span aria-hidden className="absolute bottom-4 left-[4.35rem] top-4 w-px bg-lijn" />
          {day.map((b) => (
            <li key={b.id} className={`relative flex gap-3 py-1 ${b.past ? "opacity-50" : ""}`}>
              <span className="w-11 shrink-0 pt-2 text-right text-xs tabular-nums text-steen">{b.start}</span>
              <span aria-hidden className="relative z-[1] mt-[11px] h-2.5 w-2.5 shrink-0 rounded-full border-2 border-vlak" style={{ background: KIND_COLOR[b.kind] ?? "var(--lijn)" }} />
              <div className={`min-w-0 flex-1 rounded-sm px-2.5 py-1.5 ${b.current ? "border border-diep bg-diep-zacht" : ""}`}>
                <p className="flex items-baseline justify-between gap-2">
                  <span className={`truncate text-sm ${b.current ? "font-bold text-diep" : "font-bold text-nacht"}`}>{b.title}</span>
                  <span className="shrink-0 text-[11px] tabular-nums text-steen">{b.current ? `nu · tot ${b.end}` : `tot ${b.end}`}</span>
                </p>
                {b.tasks.length > 0 && <p className="truncate text-xs text-steen">{b.tasks.join(" · ")}</p>}
                {b.current && b.kind === "diep_werk" && (
                  <Link href="/focus" className="mt-1 inline-block text-xs font-bold text-diep hover:underline">Focus starten →</Link>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}

/* ---------------- Klanten en projecten ---------------- */

export function ProjectsPanel({ projects }: { projects: Cockpit["projects"] }) {
  return (
    <Panel title="Klanten en projecten" aside={<Link href="/projecten" className="hover:text-nacht">Alle projecten</Link>}>
      {projects.length === 0 ? (
        <p className="px-4 py-5 text-sm text-steen">Geen lopende projecten.</p>
      ) : (
        <ul className="divide-y divide-lijn">
          {projects.map((p) => (
            <li key={p.id}>
              <Link href={`/projecten/${p.id}`} className="block px-4 py-2.5 transition-colors hover:bg-parel">
                <p className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0 truncate text-sm font-bold text-nacht">{p.title}</span>
                  <span className="shrink-0 text-xs tabular-nums text-steen">{p.pct}%</span>
                </p>
                <p className="truncate text-xs text-steen">{[p.client ?? "Eigen bedrijf", p.next ? `volgende: ${p.next}` : `${p.open} open`].join(" · ")}</p>
                <div className="mt-1.5 h-1 rounded-[2px] bg-parel">
                  <div className="h-full rounded-[2px] bg-nacht" style={{ width: `${p.pct}%` }} />
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/* ---------------- Inbox ---------------- */

export function InboxPanel({ inbox, children }: { inbox: Cockpit["inbox"]; children: React.ReactNode }) {
  return (
    <Panel title="Inbox" aside={<Link href="/inbox" className="hover:text-nacht">{inbox.count ? `${inbox.count} te verwerken` : "leeg"}</Link>}>
      <div className="border-b border-lijn p-3">{children}</div>
      {inbox.items.length === 0 ? (
        <p className="px-4 py-4 text-sm text-steen">Niets te verwerken. Wat je hierboven vastlegt, komt in de inbox.</p>
      ) : (
        <ul className="divide-y divide-lijn">
          {inbox.items.map((n) => (
            <li key={n.id}>
              <Link href={`/notities/${n.id}`} className="block truncate px-4 py-2 text-sm text-grafiet transition-colors hover:bg-parel hover:text-nacht">
                {n.title}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
