import Link from "next/link";
import { PageHeader } from "@/components/brand";
import { Empty, Kpi, KpiRow, Panel, Tabs } from "@/components/ui";
import { AgreementCard, InstallmentRows, NewAgreementForm } from "@/components/agreement-parts";
import { hourlyBudgets, listAgreements, listInstallments, listWebsites, revenueOverview } from "@/lib/data";
import { formatDate } from "@/lib/dates";
import { AGREEMENT_WARNING_DAYS, SERVICE_KIND } from "@/lib/labels";
import { formatEuro, formatEuroRound } from "@/lib/money";
import { getOptions } from "@/lib/options";

const monthName = new Intl.DateTimeFormat("nl-NL", { month: "short", year: "2-digit" });

const TABS = [
  { key: undefined, label: "Lopend" },
  { key: "concept", label: "Concept" },
  { key: "beeindigd", label: "Beëindigd" },
  { key: "alle", label: "Alle" },
] as const;

export default async function AgreementsPage({ searchParams }: { searchParams: Promise<{ toon?: string }> }) {
  const { toon } = await searchParams;
  const status =
    toon === "concept" ? (["draft"] as const) : toon === "beeindigd" ? (["ended"] as const) : toon === "alle" ? undefined : (["active", "cancelled"] as const);

  const [overview, rows, installments, sites, options, budgets] = await Promise.all([
    revenueOverview(),
    listAgreements({ status: status ? [...status] : undefined }),
    listInstallments(),
    listWebsites(),
    getOptions(),
    hourlyBudgets(),
  ]);
  const ready = installments.filter((i) => i.status === "ready");
  const invoiced = installments.filter((i) => i.status === "draft" || i.status === "sent");
  const planned = installments.filter((i) => i.status === "planned");
  const websiteOpts = sites.map(({ website, clientName }) => ({ id: website.id, name: `${website.domain} (${clientName})` }));
  const maxMonth = Math.max(1, ...overview.forecast.map((m) => m.totalCents));

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Werk · bedragen excl. btw" title="Afspraken en termijnen" sub="Diensten per klant, termijnen, MRR en verwachte omzet.">
        <a href="#nieuw" className="btn-primary">Nieuwe afspraak</a>
      </PageHeader>

      <KpiRow>
        <Kpi label="MRR" value={formatEuroRound(overview.mrrCents)} sub={`${overview.activeRecurring} vaste afspraken · ${formatEuroRound(overview.arrCents)} per jaar`} />
        <Kpi label="Te factureren" value={formatEuroRound(overview.ready.cents)} sub={`${overview.ready.count} ${overview.ready.count === 1 ? "termijn" : "termijnen"} klaar`} tone={overview.ready.count ? "diep" : undefined} />
        <Kpi label="Openstaand" value={formatEuroRound(overview.invoicedOpen.cents)} sub={`${overview.invoicedOpen.count} gefactureerd, niet betaald`} />
        <Kpi label="Eindigt binnenkort" value={overview.ending.length} sub={`binnen ${AGREEMENT_WARNING_DAYS} dagen`} tone={overview.ending.length ? "rood" : undefined} />
      </KpiRow>

      {ready.length > 0 && (
        <Panel accent label="Klaar om te factureren" aside={ready.length} bodyClassName="p-0">
          <InstallmentRows rows={ready} showClient />
        </Panel>
      )}

      {overview.ending.length > 0 && (
        <Panel label={`Eindigt binnen ${AGREEMENT_WARNING_DAYS} dagen`} aside={overview.ending.length} bodyClassName="py-1">
          {overview.ending.map((a) => (
            <Link key={a.id} href={`/klanten/${a.clientId}`} className="block border-b border-lijn py-3 last:border-b-0 hover:[&_span:first-child]:underline">
              <span className="block text-[15px] font-bold text-nacht">{a.label}</span>
              <span className="block text-xs text-rood">{a.clientName} · tot {formatDate(a.endDate)}</span>
            </Link>
          ))}
        </Panel>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel label="Verwachte omzet" aside="per maand gefactureerd">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wider text-steen">
                <th className="py-1 font-normal">Maand</th>
                <th className="py-1 text-right font-normal">Vast</th>
                <th className="py-1 text-right font-normal">Termijnen</th>
                <th className="py-1 text-right font-normal">Totaal</th>
                <th className="w-1/3 py-1" aria-hidden />
              </tr>
            </thead>
            <tbody className="divide-y divide-lijn">
              {overview.forecast.map((m) => (
                <tr key={m.month} title={`${monthName.format(new Date(m.month))}: ${formatEuro(m.totalCents)}`}>
                  <td className="py-1.5 capitalize">{monthName.format(new Date(m.month))}</td>
                  <td className="py-1.5 text-right tabular-nums text-steen">{formatEuroRound(m.recurringCents)}</td>
                  <td className="py-1.5 text-right tabular-nums text-steen">{m.installmentsCents ? formatEuroRound(m.installmentsCents) : "–"}</td>
                  <td className="py-1.5 text-right font-bold tabular-nums text-nacht">{formatEuroRound(m.totalCents)}</td>
                  <td className="py-1.5 pl-3" aria-hidden>
                    <div className="h-1.5 rounded-full bg-diep" style={{ width: `${(m.totalCents / maxMonth) * 100}%` }} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-steen">
            Eerste maand inclusief achterstallige en klaarstaande termijnen. Kwartaalafspraken in jan/apr/jul/okt, jaarafspraken in de startmaand.
            {overview.undatedInstallmentsCents > 0 && ` Plus ${formatEuroRound(overview.undatedInstallmentsCents)} aan termijnen zonder datum (bij akkoord of oplevering).`}
            {overview.hourly.length > 0 && ` Uurtarief-afspraken tellen hier niet mee (${overview.hourly.length}); die volgen uit de uren (zie Uren).`}
          </p>
        </Panel>

        <div className="space-y-6">
          <Panel label="MRR per dienst">
            <dl className="divide-y divide-lijn text-sm">
              {overview.byKind.length === 0 && <Empty>Nog geen lopende vaste afspraken.</Empty>}
              {overview.byKind.map((k) => (
                <div key={k.kind} className="flex justify-between py-1.5">
                  <dt>{SERVICE_KIND[k.kind]} <span className="text-steen">({k.count})</span></dt>
                  <dd className="tabular-nums font-bold text-nacht">{formatEuro(k.mrrCents)}</dd>
                </div>
              ))}
            </dl>
          </Panel>
          <Panel label="Per klant" aside="MRR">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wider text-steen">
                  <th className="py-1 font-normal">Klant</th>
                  <th className="py-1 text-right font-normal">MRR</th>
                  <th className="py-1 text-right font-normal">Open termijnen</th>
                  <th className="py-1 text-right font-normal">Betaald dit jaar</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-lijn">
                {overview.byClient.map((c) => (
                  <tr key={c.clientId}>
                    <td className="py-1.5"><Link href={`/klanten/${c.clientId}`} className="hover:text-nacht">{c.clientName}</Link></td>
                    <td className="py-1.5 text-right tabular-nums">{formatEuro(c.mrrCents)}</td>
                    <td className="py-1.5 text-right tabular-nums">{c.openInstallmentsCents ? formatEuro(c.openInstallmentsCents) : "–"}</td>
                    <td className="py-1.5 text-right tabular-nums">{c.paidThisYearCents ? formatEuro(c.paidThisYearCents) : "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
        </div>
      </div>

      <section className="space-y-4">
        <Tabs
          variant="line"
          active={toon ? `/afspraken?toon=${toon}` : "/afspraken"}
          items={TABS.map((t) => ({ href: t.key ? `/afspraken?toon=${t.key}` : "/afspraken", label: t.key ? t.label : "Lopende afspraken" }))}
        />
        {rows.length === 0 && <Empty>Geen afspraken in deze weergave.</Empty>}
        <div className="grid gap-3 md:grid-cols-2">
          {rows.map((a) => (
            <AgreementCard
              key={a.id}
              a={a}
              showClient
              installments={installments.filter((i) => i.agreementId === a.id)}
              websites={websiteOpts.filter((w) => sites.find((s) => s.website.id === w.id)?.website.clientId === a.clientId)}
              projects={options.projects.filter((p) => p.clientId === a.clientId)}
              budget={budgets.find((b) => b.agreementId === a.id)}
            />
          ))}
        </div>
        <div id="nieuw" className="scroll-mt-8">
          <NewAgreementForm clients={options.clients} websites={websiteOpts} projects={options.projects} />
        </div>
      </section>

      {(invoiced.length > 0 || planned.length > 0) && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Panel label="Gefactureerd, nog niet betaald" aside={invoiced.length} bodyClassName="p-0"><InstallmentRows rows={invoiced} showClient empty="Niets openstaand." /></Panel>
          <Panel label="Gepland" aside={planned.length} bodyClassName="p-0"><InstallmentRows rows={planned} showClient empty="Niets gepland." /></Panel>
        </div>
      )}
    </div>
  );
}
