import Link from "next/link";
import { PageHeader } from "@/components/brand";
import { KpiTiles, Panel, type Tile } from "@/components/cockpit";
import { FinBars } from "@/components/money-charts";
import { MoneySwitch } from "@/components/money-switch";
import { formatShort, today } from "@/lib/dates";
import { monthLabel, privateOverview, shiftMonth } from "@/lib/finance";
import { formatEuro, formatEuroRound } from "@/lib/money";

export const dynamic = "force-dynamic";

const monthRe = /^\d{4}-\d{2}$/;
const whenFmt = new Intl.DateTimeFormat("nl-NL", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Amsterdam" });

/**
 * Privégeld (1 december): inkomsten, uitgaven en vermogen uit het Huishoudboekje (Firefly III).
 * De Mac stuurt de gegevens elke ochtend door (scripts/firefly-mac.sh); hier alleen lezen.
 */
export default async function PrivateMoneyPage({ searchParams }: { searchParams: Promise<{ maand?: string }> }) {
  const sp = await searchParams;
  const current = today().slice(0, 7);
  const month = sp.maand && monthRe.test(sp.maand) && sp.maand <= current ? sp.maand : current;
  const fin = await privateOverview(month);
  const isCurrent = month === current;
  const link = (m: string) => (m === current ? "/geld/prive" : `/geld/prive?maand=${m}`);

  const savedPct = fin.income ? Math.round((fin.saved / fin.income) * 100) : null;
  const tiles: Tile[] = [
    { key: "in", label: "Inkomsten", value: formatEuroRound(fin.income), sub: isCurrent ? "deze maand tot nu" : monthLabel(month) },
    { key: "uit", label: "Uitgaven", value: formatEuroRound(fin.expenses), sub: "zonder overboekingen" },
    { key: "over", label: "Over", value: formatEuroRound(fin.saved), sub: savedPct == null ? "inkomsten min uitgaven" : `${savedPct}% van de inkomsten`, alert: fin.income > 0 && fin.saved < 0 },
    { key: "vermogen", label: "Nettovermogen", value: formatEuroRound(fin.netWorth), sub: fin.debtCents ? `schulden ${formatEuroRound(fin.debtCents)}` : "saldo van alle rekeningen" },
  ];

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Privé · Huishoudboekje" title="Geld">
        <MoneySwitch active="prive" />
      </PageHeader>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1">
          <Link href={link(shiftMonth(month, -1))} className="btn-ghost" aria-label="Vorige maand">←</Link>
          <span className="hud-mono min-w-32 text-center text-sm font-bold text-nacht">
            {monthLabel(month)}
            {isCurrent && <span className="ml-1.5 font-normal text-steen">loopt nog</span>}
          </span>
          {!isCurrent && <Link href={link(shiftMonth(month, 1))} className="btn-ghost" aria-label="Volgende maand">→</Link>}
          {!isCurrent && <Link href={link(current)} className="btn-ghost text-sm">Nu</Link>}
        </div>
        {fin.sync && (
          <p className="text-xs text-steen">
            Uit Firefly · bijgewerkt {whenFmt.format(new Date(fin.sync.at))}
            {fin.uncategorized ? ` · ${fin.uncategorized} zonder categorie (60 dagen)` : ""}
          </p>
        )}
      </div>

      {!fin.hasData ? (
        <div className="card p-4 text-sm">
          <p className="font-bold text-nacht">Het Huishoudboekje is nog niet gekoppeld</p>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-grafiet">
            <li>Maak in Firefly (Opties → Profiel → OAuth → Personal Access Tokens) een nieuwe token.</li>
            <li>Zet hem op de Mac in de <code>.env</code> van de map marc-os als <code>FIREFLY_TOKEN=...</code> (of draai <code>bash scripts/mac-install.sh</code>, dat vraagt erom).</li>
            <li>Haal de Marc OS-repo op de Mac bij (<code>git pull</code>). Het ochtendscript stuurt dan elke dag de rekeningen en boekingen door; de eerste keer vanaf oktober.</li>
          </ol>
          <p className="mt-2 text-xs text-steen">Direct proberen: <code>bash scripts/firefly-mac.sh --alles</code> in de repo op de Mac.</p>
        </div>
      ) : (
        <>
          <KpiTiles kpis={tiles} />

          <Panel title="Laatste 6 maanden" aside={<span>inkomsten, uitgaven en wat over bleef</span>}>
            <div className="p-4">
              <FinBars
                format={formatEuroRound}
                names={["Inkomsten", "Uitgaven", "Over"]}
                bars={fin.series.map((s) => ({
                  label: monthLabel(s.month, true),
                  revenue: s.income,
                  expenses: s.expenses,
                  profit: s.income - s.expenses,
                  empty: s.income === 0 && s.expenses === 0,
                  current: s.month === current,
                }))}
              />
            </div>
          </Panel>

          <div className="grid gap-6 lg:grid-cols-2">
            <Panel title="Uitgaven per categorie" aside={<span>tegen gemiddelde 3 maanden</span>}>
              {fin.categories.length ? (
                <ul className="divide-y divide-lijn">
                  {fin.categories.slice(0, 14).map((c) => {
                    const max = Math.max(fin.categories[0]!.cents, 1);
                    const diff = c.avgPrev ? Math.round(((c.cents - c.avgPrev) / c.avgPrev) * 100) : null;
                    return (
                      <li key={c.name} className="px-4 py-2 text-sm">
                        <div className="flex items-baseline justify-between gap-3">
                          <span className="min-w-0 truncate text-grafiet">{c.name}</span>
                          <span className="shrink-0 tabular-nums text-nacht">
                            {formatEuroRound(c.cents)}
                            <span className={`ml-2 text-xs ${diff != null && diff > 15 && !isCurrent ? "font-bold text-nacht" : "text-steen"}`}>
                              {c.avgPrev ? `gem. ${formatEuroRound(c.avgPrev)}` : "nieuw"}
                            </span>
                          </span>
                        </div>
                        <div className="mt-1 h-1 overflow-hidden rounded-[1px] bg-parel">
                          <div className="h-full bg-nacht/70" style={{ width: `${Math.round((c.cents / max) * 100)}%` }} />
                        </div>
                      </li>
                    );
                  })}
                  {fin.categories.length > 14 && <li className="px-4 py-2 text-xs text-steen">en nog {fin.categories.length - 14} categorieën</li>}
                </ul>
              ) : (
                <p className="p-4 text-sm text-steen">Geen uitgaven in deze maand.</p>
              )}
            </Panel>

            <Panel title="Rekeningen" aside={<span>{formatEuroRound(fin.assetCents)} op de rekeningen</span>}>
              {fin.accounts.length ? (
                <ul className="divide-y divide-lijn">
                  {fin.accounts.map((a) => (
                    <li key={a.id} className="flex items-baseline justify-between gap-3 px-4 py-2 text-sm">
                      <span className="min-w-0 truncate text-grafiet">
                        {a.name}
                        <span className="text-xs text-steen">
                          {a.type === "liabilities" ? " · schuld" : ""}
                          {a.ibanTail ? ` · …${a.ibanTail}` : ""}
                        </span>
                      </span>
                      <span className={`shrink-0 tabular-nums ${a.type === "liabilities" ? "text-steen" : "text-nacht"}`}>{formatEuro(a.balanceCents)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="p-4 text-sm text-steen">Nog geen rekeningen binnen.</p>
              )}
            </Panel>
          </div>

          {fin.topCounterparties.length > 0 && (
            <Panel title="Waar het geld heen ging" aside={<span>grootste ontvangers</span>}>
              <ul className="grid divide-y divide-lijn sm:grid-cols-2 sm:divide-y-0">
                {fin.topCounterparties.map((c) => (
                  <li key={c.name} className="flex items-baseline justify-between gap-3 px-4 py-2 text-sm sm:border-b sm:border-lijn">
                    <span className="min-w-0 truncate text-grafiet">{c.name}</span>
                    <span className="shrink-0 tabular-nums text-nacht">{formatEuroRound(c.cents)}</span>
                  </li>
                ))}
              </ul>
            </Panel>
          )}

          <Panel title="Boekingen" aside={<span>{fin.transactions.length} in {monthLabel(month)}</span>}>
            {fin.transactions.length ? (
              <ul className="divide-y divide-lijn">
                {fin.transactions.slice(0, 150).map((t) => (
                  <li key={t.id} className="flex items-baseline gap-3 px-4 py-2 text-sm">
                    <span className="hud-mono w-14 shrink-0 text-xs text-steen">{formatShort(t.date)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-grafiet">{t.counterparty ?? t.description}</span>
                      <span className="block truncate text-xs text-steen">
                        {t.type === "transfer" ? `overboeking · ${t.account} → ${t.toAccount}` : [t.category ?? "zonder categorie", t.account].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                    <span className={`shrink-0 tabular-nums ${t.type === "transfer" ? "text-steen" : t.cents > 0 ? "font-bold text-nacht" : "text-nacht"}`}>
                      {t.cents > 0 ? "+" : ""}
                      {formatEuro(t.cents)}
                    </span>
                  </li>
                ))}
                {fin.transactions.length > 150 && <li className="px-4 py-2 text-xs text-steen">en nog {fin.transactions.length - 150} oudere boekingen</li>}
              </ul>
            ) : (
              <p className="p-4 text-sm text-steen">Geen boekingen in deze maand.</p>
            )}
          </Panel>
        </>
      )}
    </div>
  );
}
