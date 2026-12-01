import Link from "next/link";
import { after } from "next/server";
import { PageHeader } from "@/components/brand";
import { KpiTiles, Panel, type Tile } from "@/components/cockpit";
import { FinBars } from "@/components/money-charts";
import { SyncButton } from "@/components/money-parts";
import { MoneySwitch } from "@/components/money-switch";
import { today } from "@/lib/dates";
import { formatEuroRound } from "@/lib/money";
import {
  FIN_VIEWS,
  finOverview,
  monthLabel,
  monthsToSync,
  pctChange,
  periodLabel,
  periodStart,
  shiftPeriod,
  syncMoneybird,
  type FinView,
} from "@/lib/moneybird";

export const dynamic = "force-dynamic";

const isoRe = /^\d{4}-\d{2}-\d{2}$/;
const whenFmt = new Intl.DateTimeFormat("nl-NL", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Amsterdam" });

/**
 * Geld (1 december): omzet, kosten en winst van MLC uit Moneybird, per maand, kwartaal of jaar.
 * Alleen lezen. Ontbrekende of verouderde maanden worden na het tonen op de achtergrond opgehaald.
 */
export default async function MoneyPage({ searchParams }: { searchParams: Promise<{ weergave?: string; datum?: string }> }) {
  const sp = await searchParams;
  const t = today();
  const view: FinView = FIN_VIEWS.some((v) => v.key === sp.weergave) ? (sp.weergave as FinView) : "maand";
  const anchor = sp.datum && isoRe.test(sp.datum) && sp.datum <= t ? sp.datum : t;
  const [fin, toSync] = await Promise.all([finOverview(view, anchor), monthsToSync(view, anchor)]);
  if (toSync.length) after(() => syncMoneybird(toSync));

  const { period, totals, prevTotals, lastYearTotals } = fin;
  const prevP = shiftPeriod(period, -1);
  const nextP = shiftPeriod(period, 1);
  const isCurrent = periodStart(nextP) > t;
  const link = (v: FinView, d: string) => `/geld?weergave=${v}${d === t ? "" : `&datum=${d}`}`;
  const margin = totals.revenue ? Math.round((totals.profit / totals.revenue) * 100) : null;
  // Lopende periode: geen percentage tegen een hele periode, maar dezelfde maanden vorig jaar als bedrag
  const yearLabel = view === "jaar" ? String(fin.lastYear.year) : periodLabel(fin.lastYear, true);
  const vs = (key: "revenue" | "expenses" | "profit", fallback: string) => {
    if (fin.running) {
      const ly = fin.lastYearToDate;
      return ly.months ? `${yearLabel}: ${formatEuroRound(ly[key])}` : fallback;
    }
    const p = lastYearTotals.months ? pctChange(totals[key], lastYearTotals[key]) : null;
    if (p != null) return `${p > 0 ? "+" : ""}${p}% t.o.v. ${yearLabel}`;
    const q = prevTotals.months ? pctChange(totals[key], prevTotals[key]) : null;
    return q != null ? `${q > 0 ? "+" : ""}${q}% t.o.v. ${periodLabel(fin.prev, true)}` : fallback;
  };
  const tiles: Tile[] = [
    { key: "omzet", label: "Omzet", value: formatEuroRound(totals.revenue), sub: vs("revenue", "exclusief btw") },
    { key: "kosten", label: "Kosten", value: formatEuroRound(totals.expenses), sub: vs("expenses", "exclusief btw") },
    { key: "winst", label: "Winst", value: formatEuroRound(totals.profit), sub: vs("profit", "voor belasting"), alert: totals.months > 0 && totals.profit < 0 },
    { key: "marge", label: "Winstmarge", value: margin == null ? "–" : `${margin}%`, sub: "winst gedeeld door omzet" },
  ];
  const noData = fin.series.every((s) => s.totals.months === 0);

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Zakelijk · MLC" title="Geld">
        <div className="flex flex-wrap items-center gap-4">
          <MoneySwitch active="zakelijk" />
          <span className="h-4 w-px bg-lijn" aria-hidden />
          {FIN_VIEWS.map((v) => (
            <Link key={v.key} href={link(v.key, anchor)} className={v.key === view ? "tab-active" : "tab"}>{v.label}</Link>
          ))}
        </div>
      </PageHeader>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1">
          <Link href={link(view, periodStart(prevP))} className="btn-ghost" aria-label="Vorige periode">←</Link>
          <span className="hud-mono min-w-32 text-center text-sm font-bold text-nacht">
            {periodLabel(period)}
            {fin.running && <span className="ml-1.5 font-normal text-steen">loopt nog</span>}
          </span>
          {!isCurrent && <Link href={link(view, periodStart(nextP))} className="btn-ghost" aria-label="Volgende periode">→</Link>}
          {!isCurrent && <Link href={link(view, t)} className="btn-ghost text-sm">Nu</Link>}
        </div>
        {fin.configured && <SyncButton view={view} anchor={anchor} />}
      </div>

      {!fin.configured ? (
        <div className="card p-4 text-sm">
          <p className="font-bold text-nacht">Moneybird is nog niet gekoppeld</p>
          <p className="mt-1 text-grafiet">
            Maak in Moneybird een persoonlijke API-sleutel (Instellingen → Ontwikkelaars → API-tokens; alleen lezen is genoeg, met rechten op rapportages) en zet hem op de server in <code>/opt/marc-os/.env</code> als{" "}
            <code>MONEYBIRD_TOKEN=...</code>. Heeft de sleutel toegang tot meer administraties, zet dan ook <code>MONEYBIRD_ADMINISTRATION_ID</code> op die van MLC. Daarna <code>docker compose up -d</code>.
          </p>
        </div>
      ) : (
        <p className="text-xs text-steen">
          {fin.state.administration ? `Uit Moneybird: ${fin.state.administration.name}` : "Uit Moneybird"}
          {fin.state.lastSync ? ` · bijgewerkt ${whenFmt.format(new Date(fin.state.lastSync))}` : ""}
          {toSync.length ? ` · ${toSync.length} ${toSync.length === 1 ? "maand wordt" : "maanden worden"} nu opgehaald, ververs zo` : ""}
          {fin.state.lastError ? ` · laatste fout: ${fin.state.lastError}` : ""}
        </p>
      )}

      <KpiTiles kpis={tiles} />
      {fin.running && fin.lastYearToDate.months > 0 && (
        <p className="-mt-4 text-xs text-steen">
          Onder de bedragen: {view === "maand" ? "dezelfde maand vorig jaar (hele maand)" : `dezelfde maanden vorig jaar, t/m ${monthLabel(t.slice(0, 7))}`}.
        </p>
      )}
      {totals.missing > 0 && fin.configured && <p className="-mt-4 text-xs text-steen">Nog niet alle maanden van deze periode zijn binnen ({totals.missing} ontbreken).</p>}

      <Panel title={view === "maand" ? "Laatste 12 maanden" : view === "kwartaal" ? "Laatste 8 kwartalen" : "Laatste jaren"} aside={<span>bedragen exclusief btw</span>}>
        <div className="p-4">
          {noData ? (
            <p className="text-sm text-steen">Nog geen cijfers. {fin.configured ? "Ze worden nu opgehaald; ververs de pagina over een minuut." : "Koppel eerst Moneybird."}</p>
          ) : (
            <FinBars
              format={formatEuroRound}
              bars={fin.series.map((s) => ({
                label: periodLabel(s.period, true),
                revenue: s.totals.revenue,
                expenses: s.totals.expenses,
                profit: s.totals.profit,
                empty: s.totals.months === 0,
                current: periodStart(shiftPeriod(s.period, 1)) > t,
              }))}
            />
          )}
        </div>
      </Panel>

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Omzet" aside={<span>per grootboekrekening</span>}>
          <Lines rows={fin.revenueLines.map((l) => ({ name: l.name, cents: l.cents }))} total={totals.revenue} empty="Geen omzet in deze periode." />
        </Panel>
        <Panel title="Kosten" aside={<span>grootste eerst</span>}>
          <Lines rows={fin.costLines.map((l) => ({ name: l.name, sub: l.group !== "Kosten" ? l.group : undefined, cents: l.cents }))} total={totals.expenses} empty="Geen kosten in deze periode." />
        </Panel>
      </div>

      {view !== "maand" && (
        <Panel title="Per maand">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-[0.12em] text-steen">
                  <th className="px-4 py-2 font-normal">Maand</th>
                  <th className="px-4 py-2 text-right font-normal">Omzet</th>
                  <th className="px-4 py-2 text-right font-normal">Kosten</th>
                  <th className="px-4 py-2 text-right font-normal">Winst</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-lijn border-t border-lijn tabular-nums">
                {fin.months.map((m) => (
                  <tr key={m.month} className={m.known ? "" : "text-steen/60"}>
                    <td className="px-4 py-2">
                      <Link href={link("maand", `${m.month}-01`)} className="hover:underline">{monthLabel(m.month)} {m.month.slice(0, 4)}</Link>
                    </td>
                    <td className="px-4 py-2 text-right">{m.known ? formatEuroRound(m.revenue) : "–"}</td>
                    <td className="px-4 py-2 text-right">{m.known ? formatEuroRound(m.expenses) : "–"}</td>
                    <td className={`px-4 py-2 text-right ${m.known && m.profit < 0 ? "font-bold text-nacht" : ""}`}>{m.known ? formatEuroRound(m.profit) : "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
    </div>
  );
}

function Lines({ rows, total, empty }: { rows: { name: string; sub?: string; cents: number }[]; total: number; empty: string }) {
  if (!rows.length) return <p className="p-4 text-sm text-steen">{empty}</p>;
  const max = Math.max(...rows.map((r) => Math.abs(r.cents)), 1);
  return (
    <ul className="divide-y divide-lijn">
      {rows.slice(0, 12).map((r) => (
        <li key={r.name} className="px-4 py-2 text-sm">
          <div className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 truncate text-grafiet">
              {r.name}
              {r.sub && <span className="text-xs text-steen"> · {r.sub}</span>}
            </span>
            <span className="shrink-0 tabular-nums text-nacht">
              {formatEuroRound(r.cents)}
              {total ? <span className="ml-2 text-xs text-steen">{Math.round((r.cents / total) * 100)}%</span> : null}
            </span>
          </div>
          <div className="mt-1 h-1 overflow-hidden rounded-[1px] bg-parel">
            <div className="h-full bg-nacht/70" style={{ width: `${Math.round((Math.abs(r.cents) / max) * 100)}%` }} />
          </div>
        </li>
      ))}
      {rows.length > 12 && <li className="px-4 py-2 text-xs text-steen">en nog {rows.length - 12} rekeningen</li>}
    </ul>
  );
}
