import Link from "next/link";
import { getISOWeek, parseISO } from "date-fns";
import { PageHeader } from "@/components/brand";
import { Panel } from "@/components/cockpit";
import { Markdown } from "@/components/markdown";
import { KpiTiles } from "@/components/cockpit";
import { Tabs } from "@/components/ui";
import { completedBetween, listReviews } from "@/lib/data";
import { addDaysIso, formatLong, formatShort, today, weekStart } from "@/lib/dates";
import { fmtSleep } from "@/lib/health-shared";
import { healthSnapshot } from "@/lib/health";
import { saveOwnReviewAction } from "../../actions";

const KIND = { day: "Dag", week: "Week", month: "Maand" } as const;

/**
 * Reviews (design 2 december): links de review van deze week of maand met de cijfers en drie vragen,
 * rechts eerdere reviews. Briefings en dagafsluitingen van je chief of staff staan er ook tussen.
 */
export default async function ReviewsPage({ searchParams }: { searchParams: Promise<{ soort?: string; id?: string }> }) {
  const sp = await searchParams;
  const kind: "week" | "month" = sp.soort === "maand" ? "month" : "week";
  const t = today();
  const period = kind === "week" ? weekStart(t) : `${t.slice(0, 8)}01`;
  const end = kind === "week" ? addDaysIso(period, 6) : t;
  const [rows, done, health] = await Promise.all([listReviews(undefined, 60), completedBetween(period, end), healthSnapshot(t).catch(() => null)]);
  const shown = sp.id ? rows.find((r) => r.id === sp.id) : null;
  const own = rows.find((r) => r.kind === kind && r.periodDate === period);
  const month = new Intl.DateTimeFormat("nl-NL", { month: "long" }).format(new Date(`${t}T12:00:00`));
  const title = kind === "week" ? `Weekreview · week ${getISOWeek(parseISO(t))}` : `Maandreview · ${month}`;
  const base = kind === "week" ? "/reviews" : "/reviews?soort=maand";

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Terugkijken en vooruitkijken" title="Reviews">
        <Tabs
          active={base}
          items={[
            { href: "/reviews", label: "Week" },
            { href: "/reviews?soort=maand", label: "Maand" },
          ]}
        />
      </PageHeader>

      <div className="-mt-2 grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-6">
          {shown ? (
            <Panel title={`${KIND[shown.kind]} · ${formatLong(shown.periodDate)}`} accent aside={<Link href={base} className="hover:text-nacht">sluiten</Link>}>
              <div className="px-5 py-4">
                <Markdown text={shown.body} className="text-[15px] leading-relaxed" />
              </div>
            </Panel>
          ) : (
            <Panel title={title} accent aside={`${formatShort(period)} tot ${formatShort(end)}`}>
              <div className="space-y-5 px-5 py-5">
                <KpiTiles
                  kpis={[
                    { key: "af", label: "Taken af", value: done.length },
                    { key: "sport", label: "Sport", value: health ? `${health.week.sessions} van ${health.week.goal}` : "–", sub: "deze week" },
                    { key: "stappen", label: "Stappen", value: health?.week.avgSteps ? Math.round(health.week.avgSteps).toLocaleString("nl-NL") : "–", sub: "gemiddeld per dag" },
                    { key: "slaap", label: "Slaap", value: health?.week.avgSleepMin ? fmtSleep(health.week.avgSleepMin) : "–", sub: "gemiddeld" },
                  ]}
                />
                {own && (
                  <div className="rounded-md border border-lijn bg-veld px-4 py-3">
                    <p className="mb-2 text-xs uppercase tracking-[0.18em] text-steen">Al geschreven</p>
                    <Markdown text={own.body} className="text-sm leading-relaxed" />
                  </div>
                )}
                <form action={saveOwnReviewAction.bind(null, kind, period)} className="space-y-4">
                  {[
                    { key: "goed", label: "Wat ging goed?" },
                    { key: "beter", label: "Wat kan beter?" },
                    { key: "focus", label: kind === "week" ? "Focus volgende week" : "Focus volgende maand" },
                  ].map((q) => (
                    <label key={q.key} className="block">
                      <span className="mb-2 block text-xs uppercase tracking-[0.18em] text-steen">{q.label}</span>
                      <textarea name={q.key} rows={3} placeholder="Schrijf hier..." className="input w-full" />
                    </label>
                  ))}
                  <div className="flex flex-wrap gap-2">
                    <button className="btn-primary">Opslaan</button>
                    <Link href="/hermes?tab=chat&thread=nieuw" className="btn">
                      Laat chief of staff een opzet maken
                    </Link>
                  </div>
                </form>
              </div>
            </Panel>
          )}
        </div>

        <Panel title="Eerdere reviews" aside={`${rows.length}`}>
          {rows.length === 0 ? (
            <p className="px-5 py-4 text-sm text-steen">Nog geen reviews. Je chief of staff schrijft ze hier weg (Chief of staff → Routines).</p>
          ) : (
            <ul className="max-h-[720px] overflow-y-auto px-5">
              {rows.map((r) => (
                <li key={r.id} className="border-b border-lijn last:border-b-0">
                  <Link href={`${base}${base.includes("?") ? "&" : "?"}id=${r.id}`} className="group block py-3">
                    <span className={`block text-[15px] group-hover:underline ${r.id === shown?.id ? "font-bold text-nacht" : "text-nacht"}`}>
                      {r.kind === "week" ? `Week ${getISOWeek(parseISO(r.periodDate))}` : r.kind === "month" ? new Intl.DateTimeFormat("nl-NL", { month: "long", year: "numeric" }).format(new Date(`${r.periodDate}T12:00:00`)) : formatLong(r.periodDate)}
                    </span>
                    <span className="block truncate text-xs text-steen">
                      {KIND[r.kind].toLowerCase()} · {r.body.replace(/[#*>\-]/g, "").trim().split("\n")[0]}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}
