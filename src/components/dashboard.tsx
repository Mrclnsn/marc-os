import Link from "next/link";
import type { Cockpit, GoalCard } from "@/lib/cockpit";
import { STATUS_TONE } from "@/lib/goals-shared";
import { formatDuration } from "@/lib/duration";
import { StatusChip } from "./goal-view";
import { KpiTiles, Panel, type Tile } from "./cockpit";

/*
 * Vandaag volgens het design van 2 december (donker): briefing van de chief of staff, vier cijfers,
 * links focus, komende dagen en projecten; rechts hoofddoel, doelen, dagritme en signalen.
 * Eén accent: Diep (indigo) voor wat nu telt.
 */

/* ---------------- Briefing van de chief of staff ---------------- */

export function HermesStrip({ briefing, auto, at, pending }: { briefing: Cockpit["briefing"]; auto: string; at: string | null; pending: number }) {
  const body = briefing?.body ?? auto;
  const paras = body
    .split(/\n+/)
    .map((l) => l.replace(/^[#*\-\s]+/, "").trim())
    .filter(Boolean);
  const first = paras[0] ?? "";
  return (
    <section className="rounded-md border border-diep/70 bg-parel px-5 py-5 md:px-7 md:py-6">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs uppercase tracking-[0.18em] text-diep">
          Chief of staff · {briefing ? (briefing.heading ?? "briefing").toLowerCase() : "je dag in het kort"}
        </p>
        {at && <span className="shrink-0 text-xs text-steen">{at}</span>}
      </div>
      <p className="mt-3 max-w-5xl text-[16px] leading-relaxed text-nacht md:text-[17px]">{first}</p>
      {paras.length > 1 && (
        <div id="briefing" className="hidden max-w-5xl scroll-mt-24 space-y-2 pt-3 text-[15px] leading-relaxed text-grafiet target:block">
          {paras.slice(1).map((p, i) => (
            <p key={i}>{p}</p>
          ))}
          {!briefing && <p className="text-xs text-steen">Automatisch samengesteld. Op werkdagen schrijft je chief of staff hier om 07:30 je ochtendbriefing.</p>}
          <a href="#" className="inline-block text-xs text-steen hover:text-nacht">
            Inklappen
          </a>
        </div>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        {paras.length > 1 && (
          <a href="#briefing" className="btn-primary">
            Lees briefing
          </a>
        )}
        <Link href="/hermes" className={paras.length > 1 ? "btn" : "btn-primary"}>
          Vraag iets
        </Link>
        {pending > 0 && (
          <Link href="/hermes?tab=akkoord" className="btn">
            Plan goedkeuren <span className="text-diep">{pending}</span>
          </Link>
        )}
      </div>
    </section>
  );
}

/* ---------------- Vier cijfers ---------------- */

export function StatRow({ c }: { c: Cockpit }) {
  const open = c.focus.length + c.rest.length;
  const t = c.timeline;
  const openHabits = c.habits.filter((h) => h.due && !h.done).map((h) => h.title.toLowerCase());
  const tiles: Tile[] = [
    { key: "open", label: "Open taken", value: open, sub: c.overdue.length ? `${c.overdue.length} achterstallig` : `${c.doneCount} afgerond vandaag`, href: "#taken", alert: c.overdue.length > 0 },
    {
      key: "vrij",
      label: "Vrije werktijd",
      value: t.dayOver || t.freeMin == null ? "–" : formatDuration(t.freeMin),
      sub: !t.work ? "geen werkdag" : t.dayOver ? "werkdag voorbij" : t.plannedMin ? `${formatDuration(t.plannedMin)} ingeschat` : `tot ${t.work.end}`,
      href: "/planning",
      alert: t.freeMin != null && t.plannedMin > t.freeMin,
    },
    c.habitTotals.total
      ? {
          key: "gewoontes",
          label: "Gewoontes",
          value: `${c.habitTotals.done} van ${c.habitTotals.total}`,
          sub: openHabits.length ? `${openHabits.slice(0, 3).join(", ")} open` : "alles gedaan",
          href: "/planning/gewoontes",
        }
      : { key: "gewoontes", label: "Gewoontes", value: "–", sub: "nog geen gewoontes", href: "/planning/gewoontes" },
    c.training
      ? {
          key: "training",
          label: "Trainingen",
          value: `${c.training.sessions} / ${c.training.goal}`,
          sub: c.training.today.length ? `vandaag: ${c.training.today.join(", ")}` : "deze week",
          href: "/gezondheid",
        }
      : { key: "training", label: "Trainingen", value: "–", sub: "Apple Health niet gekoppeld", href: "/gezondheid" },
  ];
  return <KpiTiles kpis={tiles} />;
}

/* ---------------- Doelen ---------------- */

const toneOf = (g: GoalCard) => STATUS_TONE[g.status];

/** Hoofddoel: titel, groot getal, balk in Diep en wat er nog nodig is. */
export function MainGoalPanel({ goals }: { goals: GoalCard[] }) {
  const g = goals.find((x) => x.featured);
  if (!g) {
    return (
      <Panel title="Hoofddoel" accent>
        <p className="px-5 py-4 text-sm text-steen">
          Nog geen hoofddoel. Kies er een op{" "}
          <Link href="/doelen" className="font-bold text-nacht hover:underline">
            Doelen
          </Link>
          .
        </p>
      </Panel>
    );
  }
  return (
    <Panel title="Hoofddoel" aside={g.areaLabel} accent>
      <Link href={`/doelen/${g.id}`} className="block px-5 py-4">
        <p className="text-[15px] font-bold text-nacht">{g.title}</p>
        <p className="mt-2 text-[32px] font-bold leading-none tabular-nums text-nacht">
          {g.valueLabel}
          <span className="ml-1.5 text-sm font-normal text-steen">/ {g.targetLabel}</span>
        </p>
        <div className="relative mt-4 h-1 rounded-full bg-lijn">
          <div className="h-full rounded-full bg-diep" style={{ width: `${Math.min(100, g.pct)}%` }} />
          {g.expectedPct != null && g.expectedPct > 0 && g.expectedPct < 100 && (
            <span aria-hidden title={`Verwacht rond deze tijd: ${g.expectedPct}%`} className="absolute -bottom-1 -top-1 w-[2px] bg-steen" style={{ left: `calc(${g.expectedPct}% - 1px)` }} />
          )}
        </div>
        <p className="mt-3 text-xs text-steen">{g.hint}</p>
        <StatusChip status={g.status} className="mt-2.5" />
      </Link>
    </Panel>
  );
}

/** De andere lopende doelen als lijst met een bolletje per status. */
export function GoalsPanel({ goals }: { goals: GoalCard[] }) {
  const rest = goals.filter((g) => !g.featured);
  return (
    <Panel title="Doelen" aside={<Link href="/doelen" className="hover:text-nacht">{goals.length} lopend</Link>}>
      {rest.length === 0 ? (
        <p className="px-5 py-4 text-sm text-steen">Geen andere lopende doelen.</p>
      ) : (
        <ul className="px-5">
          {rest.map((g) => {
            const tone = toneOf(g);
            return (
              <li key={g.id} className="border-b border-lijn last:border-b-0">
                <Link href={`/doelen/${g.id}`} className="group flex items-start gap-3 py-3">
                  <span aria-hidden className={`mt-2 h-1.5 w-1.5 shrink-0 rounded-full ${tone === "good" ? "bg-ok" : tone === "bad" ? "bg-rood" : tone === "warn" ? "bg-diep" : "bg-steen"}`} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] text-nacht group-hover:underline">{g.title}</span>
                    <span className="block truncate text-xs text-steen">
                      {g.valueLabel} · {g.hint}
                    </span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

/** Oude doelenrij: blijft bestaan voor andere schermen. */
export function GoalRowCards({ goals }: { goals: GoalCard[] }) {
  return <GoalsPanel goals={goals} />;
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
    <Panel title="Dagritme" aside={<Link href="/planning" className="hover:text-nacht">{name ?? "planning"}</Link>}>
      {day.length === 0 ? (
        <p className="px-5 py-4 text-sm text-steen">
          Vandaag staat er geen dagritme.{" "}
          <Link href="/planning/dagritme" className="font-bold text-nacht hover:underline">
            Stel er een in
          </Link>
          .
        </p>
      ) : (
        <ol className="px-5">
          {day.map((b) => (
            <li key={b.id} className={`flex items-center gap-3 border-b border-lijn py-2.5 last:border-b-0 ${b.past ? "opacity-50" : ""}`}>
              <span className={`w-10 shrink-0 text-[13px] tabular-nums ${b.current ? "text-diep" : "text-steen"}`}>{b.start}</span>
              <span className="min-w-0 flex-1">
                <span className={`block truncate text-[15px] ${b.current ? "font-bold text-nacht" : "text-grafiet"}`}>
                  {b.title}
                  {b.current ? " · nu" : ""}
                </span>
                {b.tasks.length > 0 && <span className="block truncate text-xs text-steen">{b.tasks.join(" · ")}</span>}
              </span>
              {b.current && b.kind === "diep_werk" ? (
                <Link href="/focus" className="badge border-diep bg-diep text-op-nacht">
                  Focus
                </Link>
              ) : b.current ? (
                <span className="badge border-diep bg-diep text-op-nacht">Nu</span>
              ) : null}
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
    <Panel title="Klanten en projecten" aside={<Link href="/projecten" className="hover:text-nacht">alle projecten</Link>}>
      {projects.length === 0 ? (
        <p className="px-5 py-4 text-sm text-steen">Geen lopende projecten.</p>
      ) : (
        <ul className="px-5 py-1">
          {projects.map((p) => (
            <li key={p.id}>
              <Link href={`/projecten/${p.id}`} className="group block py-3">
                <p className="truncate text-[15px] font-bold text-nacht group-hover:underline">{p.title}</p>
                <p className="truncate text-xs text-steen">{[p.client ?? "eigen bedrijf", p.next ? `volgende: ${p.next}` : `${p.open} open`].join(" · ")}</p>
                <div className="mt-2 h-1 rounded-full bg-lijn">
                  <div className="h-full rounded-full bg-diep" style={{ width: `${p.pct}%` }} />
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
        <p className="px-5 py-4 text-sm text-steen">Niets te verwerken. Wat je hierboven vastlegt, komt in de inbox.</p>
      ) : (
        <ul className="divide-y divide-lijn">
          {inbox.items.map((n) => (
            <li key={n.id}>
              <Link href={`/notities/${n.id}`} className="block truncate px-5 py-2.5 text-sm text-grafiet transition-colors hover:bg-parel hover:text-nacht">
                {n.title}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
