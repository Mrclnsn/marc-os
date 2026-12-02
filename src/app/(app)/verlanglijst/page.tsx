import Link from "next/link";
import { PageHeader } from "@/components/brand";
import { Panel } from "@/components/cockpit";
import { WishBoard, type WishCard } from "@/components/wish-board";
import { AddWishForm, CategoryManager, CheckPricesButton } from "@/components/wish-parts";
import { formatEuro } from "@/lib/money";
import { listWishCategories, listWishes, type WishStatus } from "@/lib/wishlist";

export const dynamic = "force-dynamic";

const dateFmt = new Intl.DateTimeFormat("nl-NL", { day: "numeric", month: "short", year: "numeric" });

/**
 * Verlanglijst (1 december): wensen privé en zakelijk in eigen categorieën (slepen), met de goedkoopste
 * winkel en prijsverloop. Prijzen worden elke ochtend gelezen; een flinke daling geeft een melding.
 */
export default async function WishlistPage({ searchParams }: { searchParams: Promise<{ status?: string; voor?: string }> }) {
  const sp = await searchParams;
  const status: WishStatus = sp.status === "gekocht" ? "bought" : sp.status === "afgevallen" ? "dropped" : "open";
  const area = sp.voor === "prive" || sp.voor === "zakelijk" ? sp.voor : undefined;
  const [list, categories] = await Promise.all([listWishes({ status, area }), listWishCategories()]);
  const cats = categories.map((c) => ({ id: c.id, name: c.name }));
  const link = (st: string | null, voor: string | undefined) => {
    const q = new URLSearchParams();
    if (st) q.set("status", st);
    if (voor) q.set("voor", voor);
    const s = q.toString();
    return `/verlanglijst${s ? `?${s}` : ""}`;
  };
  const stKey = status === "bought" ? "gekocht" : status === "dropped" ? "afgevallen" : null;
  const total = list.reduce((s, w) => s + (w.best?.priceCents ?? 0), 0);
  const below = list.filter((w) => w.belowTarget).length;

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Leven" title="Verlanglijst">
        <div className="flex flex-wrap gap-4">
          <Link href={link(null, area)} className={status === "open" ? "tab-active" : "tab"}>Op de lijst</Link>
          <Link href={link("gekocht", area)} className={status === "bought" ? "tab-active" : "tab"}>Gekocht</Link>
          <Link href={link("afgevallen", area)} className={status === "dropped" ? "tab-active" : "tab"}>Afgevallen</Link>
        </div>
      </PageHeader>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {[
            { k: undefined, l: "Alles" },
            { k: "prive", l: "Privé" },
            { k: "zakelijk", l: "Zakelijk" },
          ].map((x) => (
            <Link key={x.l} href={link(stKey, x.k)} className={`chip ${area === x.k ? "bg-nacht text-op-nacht" : ""}`}>{x.l}</Link>
          ))}
        </div>
        {status === "open" && (
          <p className="text-sm text-steen">
            {list.length} {list.length === 1 ? "wens" : "wensen"}
            {total ? ` · samen ${formatEuro(total)} bij de goedkoopste winkels` : ""}
            {below ? ` · ${below} onder je doelprijs` : ""}
          </p>
        )}
      </div>

      {status === "open" ? (
        <>
          <Panel title="Op de lijst zetten" aside={<span>een link wordt meteen gelezen</span>}>
            <div className="p-4">
              <AddWishForm categories={cats} />
            </div>
          </Panel>
          {list.length === 0 && !categories.length ? (
            <p className="text-sm text-steen">Nog niets op de lijst. Plak hierboven een productlink van bijvoorbeeld bol, Coolblue of MediaMarkt; Marc OS leest de prijs en volgt hem.</p>
          ) : (
            <WishBoard
              categories={cats}
              cards={list.map(
                (w): WishCard => ({
                  id: w.id,
                  title: w.title,
                  categoryId: w.categoryId,
                  area: w.area,
                  imageUrl: w.imageUrl,
                  best: w.best ? { shop: w.best.shop, priceCents: w.best.priceCents, url: w.best.url } : null,
                  offers: w.offers.length,
                  firstPriceCents: w.firstPriceCents,
                  targetPriceCents: w.targetPriceCents,
                  belowTarget: w.belowTarget,
                }),
              )}
            />
          )}
          <div className="grid gap-6 lg:grid-cols-2">
            <Panel title="Categorieën" aside={<span>sleep om de volgorde te kiezen</span>}>
              <div className="p-4">
                <CategoryManager categories={cats} />
              </div>
            </Panel>
            <Panel title="Prijzen volgen">
              <div className="space-y-3 p-4 text-sm text-grafiet">
                <p>Elke ochtend leest Marc OS de prijs bij elke winkel. Zakt een prijs minstens 5% en is het de goedkoopste, of komt hij onder je doelprijs, dan krijg je een melding.</p>
                <p>Goedkoper zoeken: open een wens voor links naar Tweakers, Kieskeurig en Google Shopping, en voeg een andere winkel toe met zijn link. Je chief of staff kan dat ook voor je doen.</p>
                <CheckPricesButton />
              </div>
            </Panel>
          </div>
        </>
      ) : list.length === 0 ? (
        <p className="text-sm text-steen">{status === "bought" ? "Nog niets gekocht via de lijst." : "Niets afgevallen."}</p>
      ) : (
        <Panel title={status === "bought" ? "Gekocht" : "Afgevallen"}>
          <ul className="divide-y divide-lijn">
            {list.map((w) => (
              <li key={w.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-2.5 text-sm">
                <Link href={`/verlanglijst/${w.id}`} className="min-w-0 flex-1 font-bold text-nacht hover:underline">{w.title}</Link>
                <span className="text-xs text-steen">
                  {[w.categoryName, w.area === "zakelijk" ? "zakelijk" : null, w.boughtAt ? dateFmt.format(new Date(`${w.boughtAt}T12:00:00`)) : null].filter(Boolean).join(" · ")}
                </span>
                {status === "bought" && <span className="tabular-nums text-nacht">{w.boughtPriceCents != null ? formatEuro(w.boughtPriceCents) : "–"}</span>}
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}
