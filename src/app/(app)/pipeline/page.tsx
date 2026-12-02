import Link from "next/link";
import { PageHeader } from "@/components/brand";
import { Empty, Kpi, KpiRow, Panel, Tabs } from "@/components/ui";
import { LeadCard, LeadLine, NewLeadForm, QuoteRows } from "@/components/pipeline-parts";
import { formatShort } from "@/lib/dates";
import { listLeads, listQuotes, pipelineOverview } from "@/lib/data";
import { LEAD_STATUS, OPEN_LEAD_STATUSES } from "@/lib/labels";
import { formatEuroRound } from "@/lib/money";
import { getOptions } from "@/lib/options";

const TABS = [
  { key: undefined, label: "Open" },
  { key: "gewonnen", label: "Gewonnen" },
  { key: "verloren", label: "Verloren" },
  { key: "offertes", label: "Alle offertes" },
] as const;

export default async function PipelinePage({ searchParams }: { searchParams: Promise<{ toon?: string; nieuw?: string }> }) {
  const { toon, nieuw } = await searchParams;
  const [overview, leads, options, sentQuotes] = await Promise.all([
    pipelineOverview(),
    listLeads(),
    getOptions(),
    listQuotes(toon === "offertes" ? {} : { status: ["sent", "draft"] }),
  ]);
  const open = leads.filter((l) => l.open);
  const due = open.filter((l) => l.nextStepDue);

  const closed = (st: "won" | "lost") => leads.filter((l) => l.status === st).slice(0, 4);
  const columns = [
    ...OPEN_LEAD_STATUSES.map((st) => ({ key: st, label: st === "quoted" ? "Offerte" : LEAD_STATUS[st], rows: open.filter((l) => l.status === st) })),
    { key: "won", label: LEAD_STATUS.won, rows: closed("won") },
    { key: "lost", label: LEAD_STATUS.lost, rows: closed("lost") },
  ];

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Leads en offertes · bedragen excl. btw" title="Pipeline" sub={`Open waarde ${formatEuroRound(overview.pipelineCents)} · ${overview.openLeads} ${overview.openLeads === 1 ? "lead" : "leads"}`}>
        <Link href="/pipeline?nieuw=1#nieuw" className="btn-primary">Nieuwe lead</Link>
      </PageHeader>

      <KpiRow>
        <Kpi label="Open leads" value={overview.openLeads} sub={`${formatEuroRound(overview.pipelineCents)} totaal`} />
        <Kpi label="Gewogen pipeline" value={formatEuroRound(overview.weightedCents)} sub="waarde x kans" />
        <Kpi label="Openstaande offertes" value={overview.openQuotes.count} sub={`${formatEuroRound(overview.openQuotes.cents)}${overview.openQuotes.monthlyCents ? ` · ${formatEuroRound(overview.openQuotes.monthlyCents)} p/m` : ""}`} />
        <Kpi label="Gewonnen dit jaar" value={overview.wonThisYear.count} tone="ok" sub={`${formatEuroRound(overview.wonThisYear.cents)}${overview.winRatePct != null ? ` · ${overview.winRatePct}% gewonnen` : ""}`} />
      </KpiRow>

      {due.length > 0 && (
        <Panel accent label="Volgende stap nu aan de beurt" aside={due.length} bodyClassName="py-1">
          {due.map((l) => (
            <div key={l.id} className="flex items-center justify-between gap-3 border-b border-lijn py-3 last:border-b-0">
              <div className="min-w-0">
                <p className="truncate text-[15px] font-bold text-nacht">{l.clientName ?? l.companyName}</p>
                <p className="truncate text-xs text-steen">{[l.nextStep, l.nextStepDate && formatShort(l.nextStepDate)].filter(Boolean).join(" · ")}</p>
              </div>
              <Link href={`/pipeline/${l.id}`} className="btn btn-sm">Open</Link>
            </div>
          ))}
        </Panel>
      )}

      <Tabs
        variant="line"
        active={toon ? `/pipeline?toon=${toon}` : "/pipeline"}
        items={TABS.map((t) => ({ href: t.key ? `/pipeline?toon=${t.key}` : "/pipeline", label: t.key ? t.label : "Bord" }))}
      />

      {!toon && (
        <div className="-mx-4 overflow-x-auto px-4 md:mx-0 md:px-0">
          <div className="grid min-w-[880px] grid-cols-5 items-start gap-3">
            {columns.map((c) => {
              return (
                <section key={c.key} className="rounded-md border border-lijn bg-vlak p-3">
                  <header className="mb-3 flex items-baseline justify-between gap-2 px-1">
                    <h3 className="text-xs uppercase tracking-[0.18em] text-steen">{c.label}</h3>
                    <span className="text-xs tabular-nums text-steen">{c.rows.length}</span>
                  </header>
                  {c.rows.length === 0 && <p className="px-1 text-sm text-steen">Niets hier</p>}
                  <div className="space-y-2">{c.rows.map((l) => <LeadCard key={l.id} l={l} />)}</div>
                </section>
              );
            })}
          </div>
        </div>
      )}

      {(toon === "gewonnen" || toon === "verloren") && (
        <Panel bodyClassName="p-0">
          {(() => {
            const rows = leads.filter((l) => l.status === (toon === "gewonnen" ? "won" : "lost"));
            return rows.length ? <ul className="divide-y divide-lijn">{rows.map((l) => <LeadLine key={l.id} l={l} />)}</ul> : <div className="px-5 py-3"><Empty>Nog niets.</Empty></div>;
          })()}
        </Panel>
      )}

      {toon === "offertes" && <Panel label="Alle offertes" bodyClassName="p-0"><QuoteRows rows={sentQuotes} showCompany /></Panel>}

      {toon !== "offertes" && (
        <Panel label="Lopende offertes" aside={sentQuotes.length} bodyClassName="p-0">
          <QuoteRows rows={sentQuotes} showCompany empty="Geen verstuurde of concept-offertes." />
        </Panel>
      )}

      <div id="nieuw" className="scroll-mt-8">
        <NewLeadForm clients={options.clients} open={nieuw === "1"} />
      </div>
    </div>
  );
}
