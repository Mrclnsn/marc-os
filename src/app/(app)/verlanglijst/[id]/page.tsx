import Link from "next/link";
import { Swipe } from "@/components/swipe";
import { deleteOfferAction } from "@/app/wish-actions";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/brand";
import { Panel } from "@/components/cockpit";
import { TrendLine } from "@/components/health-charts";
import { AddOfferForm, CheckPricesButton, OfferActions, WishEditForm, WishStatusButtons } from "@/components/wish-parts";
import { formatEuro } from "@/lib/money";
import { compareLinks } from "@/lib/price-parse";
import { getWish, listWishCategories } from "@/lib/wishlist";

export const dynamic = "force-dynamic";

const whenFmt = new Intl.DateTimeFormat("nl-NL", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Amsterdam" });
const dayFmt = new Intl.DateTimeFormat("nl-NL", { day: "numeric", month: "short" });
const STATUS: Record<string, string> = { open: "Op de lijst", bought: "Gekocht", dropped: "Afgevallen" };

export default async function WishPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [w, categories] = await Promise.all([getWish(id), listWishCategories()]);
  if (!w) notFound();
  const offers = [...w.offers].sort((a, b) => (a.priceCents ?? Infinity) - (b.priceCents ?? Infinity));
  const lowestEver = w.history.length ? Math.min(...w.history.map((h) => h.priceCents)) : null;
  const history = w.history.slice(-60);

  return (
    <div className="space-y-8">
      <PageHeader eyebrow={<Link href="/verlanglijst" className="hover:text-nacht">Verlanglijst{w.categoryName ? ` · ${w.categoryName}` : ""}</Link>} title={w.title} />

      <div className="flex flex-wrap items-start gap-5">
        {w.imageUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={w.imageUrl} alt="" referrerPolicy="no-referrer" className="h-28 w-28 rounded-sm border border-lijn bg-white object-contain" />
        )}
        <div className="min-w-0 flex-1 space-y-3">
          <p className="text-sm text-steen">
            {STATUS[w.status]}
            {w.area === "zakelijk" ? " · zakelijk (MLC)" : " · privé"}
            {w.status === "bought" && w.boughtPriceCents != null ? ` · betaald ${formatEuro(w.boughtPriceCents)}` : ""}
          </p>
          {w.best ? (
            <p className="text-sm text-grafiet">
              <span className="hud-mono text-2xl font-bold text-nacht">{formatEuro(w.best.priceCents)}</span> bij{" "}
              <a href={w.best.url} target="_blank" rel="noopener noreferrer" className="underline">{w.best.shop}</a>
              {w.best.available === false ? " (niet op voorraad)" : ""}
              {lowestEver != null && lowestEver < w.best.priceCents ? ` · laagste ooit ${formatEuro(lowestEver)}` : ""}
              {w.targetPriceCents ? ` · doelprijs ${formatEuro(w.targetPriceCents)}${w.belowTarget ? ", gehaald" : ""}` : ""}
            </p>
          ) : (
            <p className="text-sm text-steen">Nog geen prijs bekend. Voeg hieronder een winkel toe.</p>
          )}
          <WishStatusButtons id={w.id} title={w.title} status={w.status} bestCents={w.best?.priceCents ?? null} />
        </div>
      </div>

      <Panel title="Winkels" aside={<CheckPricesButton wishId={w.id} label="Nu controleren" />}>
        {offers.length > 0 && (
          <ul className="divide-y divide-lijn">
            {offers.map((o) => (
              <li key={o.id}>
                <Swipe label={o.shop} onDelete={deleteOfferAction.bind(null, o.id)}>
                  <div className="group flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 text-sm">
                    <a href={o.url} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 truncate font-bold text-nacht hover:underline">{o.shop}</a>
                    <span className="text-xs text-steen">
                      {[
                        o.available === false ? "niet op voorraad" : null,
                        o.lowest30 != null && o.priceCents != null && o.lowest30 < o.priceCents ? `30 dagen laagste ${formatEuro(o.lowest30)}` : null,
                        o.source === "hand" ? "met de hand" : null,
                        o.lastError ? o.lastError : o.lastCheckedAt ? `gelezen ${whenFmt.format(o.lastCheckedAt)}` : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                    <span className={`w-24 text-right tabular-nums ${o.id === w.best?.offerId ? "font-bold text-nacht" : "text-grafiet"}`}>{o.priceCents != null ? formatEuro(o.priceCents) : "–"}</span>
                    <OfferActions id={o.id} shop={o.shop} priceCents={o.priceCents} />
                  </div>
                </Swipe>
              </li>
            ))}
          </ul>
        )}
        <div className={`p-4 ${offers.length ? "border-t border-lijn" : ""}`}>
          <AddOfferForm wishId={w.id} />
        </div>
      </Panel>

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Prijsverloop" aside={<span>laagste prijs per dag</span>}>
          <div className="p-4">
            {history.length < 2 ? (
              <p className="text-sm text-steen">Na een paar dagen prijzen lezen staat hier het verloop.</p>
            ) : (
              <TrendLine title="Laagste prijs" points={history.map((h) => ({ label: dayFmt.format(new Date(`${h.date}T12:00:00`)), value: h.priceCents / 100 }))} goal={w.targetPriceCents ? w.targetPriceCents / 100 : null} format={(v) => formatEuro(Math.round(v * 100))} />
            )}
          </div>
        </Panel>
        <Panel title="Goedkoper zoeken" aside={<span>{w.ean ? `op ${w.ean}` : "op de omschrijving"}</span>}>
          <div className="space-y-3 p-4 text-sm">
            <div className="flex flex-wrap gap-1.5">
              {compareLinks(w.ean || w.title).map((l) => (
                <a key={l.label} href={l.url} target="_blank" rel="noopener noreferrer" className="chip hover:bg-parel">{l.label} ↗</a>
              ))}
            </div>
            <p className="text-xs text-steen">Gevonden? Plak de link hierboven bij Winkels. Je chief of staff zoekt ook mee bij de wekelijkse prijsscan.</p>
          </div>
        </Panel>
      </div>

      <Panel title="Gegevens">
        <div className="p-4">
          <WishEditForm wish={w} categories={categories.map((c) => ({ id: c.id, name: c.name }))} />
        </div>
      </Panel>
    </div>
  );
}
