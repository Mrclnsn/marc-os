import Link from "next/link";
import { PageHeader } from "@/components/brand";
import { KpiTiles, Panel, type Tile } from "@/components/cockpit";
import { ContractForm, DocumentForm } from "@/components/contract-parts";
import { formatNear } from "@/lib/dates";
import { formatEuro, formatEuroRound } from "@/lib/money";
import { CONTRACT_KINDS, CONTRACT_PERIODS, CONTRACT_STATUS, DOC_KINDS, fixedCostsOverview, listContracts, listDocuments, relDays, type ContractView } from "@/lib/contracts";

export const dynamic = "force-dynamic";
export const metadata = { title: "Vaste lasten" };

const kindLabel = (k: string) => CONTRACT_KINDS[k as keyof typeof CONTRACT_KINDS] ?? k;
const periodLabel = (p: string) => CONTRACT_PERIODS[p as keyof typeof CONTRACT_PERIODS] ?? "";

function cancelText(c: ContractView) {
  if (c.status !== "active") return CONTRACT_STATUS[c.status as keyof typeof CONTRACT_STATUS] ?? c.status;
  if (c.endsItself) return `stopt ${formatNear(c.termEnd)}`;
  if (c.cancelBy) return `opzeggen vóór ${formatNear(c.cancelBy)}`;
  return c.noticeDays ? `opzegbaar, ${c.noticeDays} dagen` : "altijd opzegbaar";
}

/**
 * Vaste lasten en documenten (1 december): wat er elke maand afgaat, wanneer je moet opzeggen,
 * en bonnen, garanties, polissen en paspoort met het bestand erbij.
 */
export default async function FixedCostsPage({ searchParams }: { searchParams: Promise<{ tab?: string; alles?: string }> }) {
  const sp = await searchParams;
  const tab = sp.tab === "documenten" ? "documenten" : "lasten";
  const [o, contracts, docs] = await Promise.all([fixedCostsOverview(), listContracts({ status: "all" }), listDocuments()]);
  const active = contracts.filter((c) => c.status === "active").sort((a, b) => b.monthlyCents - a.monthlyCents);
  const stopped = contracts.filter((c) => c.status !== "active");

  const tiles: Tile[] = [
    { key: "maand", label: "Per maand", value: formatEuroRound(o.monthlyCents), sub: `${o.activeCount} vaste ${o.activeCount === 1 ? "last" : "lasten"}` },
    { key: "jaar", label: "Per jaar", value: formatEuroRound(o.yearlyCents), sub: o.zakelijk ? `privé ${formatEuroRound(o.prive)}, zakelijk ${formatEuroRound(o.zakelijk)} p/m` : "alles privé" },
    { key: "komend", label: "Komende maand", value: formatEuroRound(o.paymentsCents), sub: `${o.payments.length} afschrijvingen` },
    {
      key: "opzeggen",
      label: "Opzeggen",
      value: String(o.cancelSoon.length),
      sub: o.cancelSoon[0] ? `${o.cancelSoon[0].name} ${relDays(o.cancelSoon[0].cancelInDays!)}` : "niets binnen 60 dagen",
      alert: o.cancelSoon.some((c) => c.cancelInDays! <= 14),
    },
  ];

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Leven" title="Vaste lasten">
        <div className="flex flex-wrap items-center gap-4">
          <Link href="/vaste-lasten" className={tab === "lasten" ? "tab-active" : "tab"}>Vaste lasten</Link>
          <Link href="/vaste-lasten?tab=documenten" className={tab === "documenten" ? "tab-active" : "tab"}>Documenten en garanties</Link>
        </div>
      </PageHeader>

      {tab === "lasten" ? (
        <>
          <KpiTiles kpis={tiles} />

          {(o.cancelSoon.length > 0 || o.warrantySoon.length > 0 || o.expiringSoon.length > 0) && (
            <Panel title="Let op">
              <ul className="divide-y divide-lijn">
                {o.cancelSoon.map((c) => (
                  <li key={c.id} className="flex items-baseline justify-between gap-3 px-4 py-2.5 text-sm">
                    <Link href={`/vaste-lasten/${c.id}`} className="min-w-0 truncate font-bold text-nacht hover:underline">Opzeggen: {c.name}</Link>
                    <span className={`shrink-0 tabular-nums ${c.cancelInDays! <= 14 ? "font-bold text-rood" : "text-steen"}`}>vóór {formatNear(c.cancelBy)} ({relDays(c.cancelInDays!)})</span>
                  </li>
                ))}
                {o.warrantySoon.map((d) => (
                  <li key={d.id} className="flex items-baseline justify-between gap-3 px-4 py-2.5 text-sm">
                    <Link href={`/vaste-lasten/documenten/${d.id}`} className="min-w-0 truncate font-bold text-nacht hover:underline">Garantie: {d.title}</Link>
                    <span className="shrink-0 tabular-nums text-steen">tot {formatNear(d.warrantyUntil)} ({relDays(d.warrantyInDays!)})</span>
                  </li>
                ))}
                {o.expiringSoon.map((d) => (
                  <li key={d.id} className="flex items-baseline justify-between gap-3 px-4 py-2.5 text-sm">
                    <Link href={`/vaste-lasten/documenten/${d.id}`} className="min-w-0 truncate font-bold text-nacht hover:underline">Verloopt: {d.title}</Link>
                    <span className={`shrink-0 tabular-nums ${d.expiresInDays! < 0 ? "font-bold text-rood" : "text-steen"}`}>{formatNear(d.expiresAt)} ({relDays(d.expiresInDays!)})</span>
                  </li>
                ))}
              </ul>
            </Panel>
          )}

          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
            <Panel title="Lopend" aside={`${formatEuro(o.monthlyCents)} per maand`}>
              {active.length === 0 ? (
                <p className="px-4 py-4 text-sm text-steen">Nog niets. Voeg hieronder je eerste abonnement of vaste last toe.</p>
              ) : (
                <ul className="divide-y divide-lijn">
                  {active.map((c) => (
                    <li key={c.id}>
                      <Link href={`/vaste-lasten/${c.id}`} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 px-4 py-2.5 hover:bg-parel/60">
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-bold text-nacht">{c.name}</span>
                          <span className="block truncate text-xs text-steen">
                            {kindLabel(c.kind)}
                            {c.area === "zakelijk" ? " · zakelijk" : ""}
                            {c.nextPay ? ` · afschrijving ${formatNear(c.nextPay)}` : ""} · <span className={c.cancelInDays != null && c.cancelInDays <= 14 ? "font-bold text-rood" : ""}>{cancelText(c)}</span>
                          </span>
                        </span>
                        <span className="text-right">
                          <span className="block text-sm font-bold tabular-nums text-nacht">{formatEuro(c.amountCents)}</span>
                          <span className="block text-xs tabular-nums text-steen">{c.period === "month" ? "per maand" : `${periodLabel(c.period)} · ${formatEuro(c.monthlyCents)} p/m`}</span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>

            <aside className="space-y-5">
              {o.byKind.length > 0 && (
                <Panel title="Per soort">
                  <ul className="space-y-2.5 px-4 py-3">
                    {o.byKind.map((k) => (
                      <li key={k.kind} className="text-sm">
                        <p className="flex justify-between gap-2"><span className="truncate text-grafiet">{k.label}</span><span className="tabular-nums text-nacht">{formatEuroRound(k.monthlyCents)}</span></p>
                        <div className="mt-1 h-1.5 rounded-[2px] bg-lijn"><div className="h-full rounded-[2px] bg-diep" style={{ width: `${o.monthlyCents ? Math.round((k.monthlyCents / o.monthlyCents) * 100) : 0}%` }} /></div>
                      </li>
                    ))}
                  </ul>
                </Panel>
              )}
              {o.payments.length > 0 && (
                <Panel title="Komende maand">
                  <ul className="divide-y divide-lijn">
                    {o.payments.slice(0, 10).map((p) => (
                      <li key={p.id} className="flex justify-between gap-2 px-4 py-2 text-sm">
                        <span className="truncate"><span className="tabular-nums text-steen">{formatNear(p.date)}</span> {p.name}</span>
                        <span className="shrink-0 tabular-nums text-nacht">{formatEuro(p.amountCents)}</span>
                      </li>
                    ))}
                  </ul>
                </Panel>
              )}
            </aside>
          </div>

          <Panel title="Toevoegen">
            <div className="p-4">
              <ContractForm />
            </div>
          </Panel>

          {stopped.length > 0 && (
            <details className="card px-4 py-3">
              <summary className="cursor-pointer text-sm text-steen">Opgezegd en gestopt ({stopped.length})</summary>
              <ul className="mt-2 divide-y divide-lijn">
                {stopped.map((c) => (
                  <li key={c.id} className="flex justify-between gap-3 py-2 text-sm">
                    <Link href={`/vaste-lasten/${c.id}`} className="truncate text-grafiet hover:underline">{c.name}</Link>
                    <span className="shrink-0 text-steen">{cancelText(c)}{c.cancelledAt ? ` op ${formatNear(c.cancelledAt)}` : ""}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      ) : (
        <>
          {Object.entries(DOC_KINDS).map(([k, label]) => {
            const list = docs.filter((d) => d.kind === k);
            if (!list.length) return null;
            return (
              <Panel key={k} title={label} aside={String(list.length)}>
                <ul className="divide-y divide-lijn">
                  {list.map((d) => {
                    const days = d.warrantyInDays ?? d.expiresInDays;
                    const date = d.warrantyUntil ?? d.expiresAt;
                    return (
                      <li key={d.id}>
                        <Link href={`/vaste-lasten/documenten/${d.id}`} className="flex items-baseline justify-between gap-3 px-4 py-2.5 hover:bg-parel/60">
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-bold text-nacht">{d.title}</span>
                            <span className="block truncate text-xs text-steen">
                              {[d.shop, d.purchaseDate ? `gekocht ${formatNear(d.purchaseDate)}` : null, d.priceCents != null ? formatEuro(d.priceCents) : null, d.files ? `${d.files} ${d.files === 1 ? "bestand" : "bestanden"}` : "geen bestand"].filter(Boolean).join(" · ")}
                            </span>
                          </span>
                          {date && (
                            <span className={`shrink-0 text-xs tabular-nums ${days! < 0 ? "text-steen line-through" : days! <= 30 ? "font-bold text-rood" : "text-steen"}`}>
                              {d.warrantyUntil ? "garantie tot" : "verloopt"} {formatNear(date)}
                            </span>
                          )}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </Panel>
            );
          })}
          {docs.length === 0 && <p className="text-sm text-steen">Nog geen documenten. Maak een foto van een bon of sleep een pdf in het vak hieronder.</p>}
          <details className="card group" open={docs.length === 0}>
            <summary className="cursor-pointer list-none px-4 py-3 text-xs font-bold uppercase tracking-[0.16em] text-nacht">+ Document toevoegen</summary>
            <div className="border-t border-lijn p-4">
              <DocumentForm contracts={active.map((c) => ({ id: c.id, name: c.name }))} />
            </div>
          </details>
        </>
      )}
    </div>
  );
}
