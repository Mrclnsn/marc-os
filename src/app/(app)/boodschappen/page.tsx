import { after } from "next/server";
import { PageHeader } from "@/components/brand";
import { Panel } from "@/components/cockpit";
import { AddItemsForm, ClearCheckedButton, ShoppingRow, SyncPricesButton, type ShopKey, type SlimRow } from "@/components/grocery-parts";
import { catalogStatus, compareList, listRecipes, searchProducts, SHOPS, syncCatalog, UNIT_LABEL } from "@/lib/groceries";
import { formatEuro } from "@/lib/money";
import { GroceryTabs, slim } from "./shared";

export const dynamic = "force-dynamic";
export const metadata = { title: "Boodschappen" };

const whenFmt = new Intl.DateTimeFormat("nl-NL", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Amsterdam" });

/**
 * Boodschappen (1 december): de lijst met per regel de prijs bij AH, Jumbo en Lidl, totaal per winkel,
 * slim gesplitst, ruilvoorstellen en los een prijs opzoeken (?q=).
 */
export default async function GroceriesPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const q = ((await searchParams).q ?? "").trim();
  const [cmp, status, recipes, found] = await Promise.all([compareList(), catalogStatus(), listRecipes(), q.length >= 2 ? searchProducts(q, 6) : Promise.resolve(null)]);
  if (status.stale) after(() => syncCatalog());
  const recipeName = new Map(recipes.map((r) => [r.id, r.title]));

  const rows: SlimRow[] = cmp.items.map((i) => ({
    id: i.item.id,
    name: i.item.name,
    amount: i.item.amount,
    qty: i.item.qty,
    checked: i.item.checked,
    recipe: i.item.recipeId ? (recipeName.get(i.item.recipeId) ?? null) : null,
    cheapest: i.cheapestShop,
    shops: Object.fromEntries(
      (Object.keys(SHOPS) as ShopKey[]).map((s) => {
        const p = i.shops[s];
        return [s, p ? { product: slim(p.product), chosen: p.chosen, alternatives: p.alternatives.map(slim) } : null];
      }),
    ) as SlimRow["shops"],
  }));
  const open = rows.filter((r) => !r.checked);
  const checked = rows.filter((r) => r.checked);
  const swaps = cmp.items.filter((i) => !i.item.checked && i.swap);
  const cheapestTotal = cmp.bestShop;

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Leven" title="Boodschappen">
        <GroceryTabs active="lijst" />
      </PageHeader>

      {cmp.catalogEmpty && (
        <section className="card border-diep/40 p-4">
          <p className="text-sm text-nacht">Er zijn nog geen prijzen opgehaald. Dat gebeurt elke ochtend vanzelf; nu meteen kan ook.</p>
          <div className="mt-3"><SyncPricesButton label="Prijzen ophalen" /></div>
        </section>
      )}

      {open.length > 0 && !cmp.catalogEmpty && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {cmp.totals.map((t) => {
            const best = cheapestTotal?.shop === t.shop;
            return (
              <div key={t.shop} className={`card relative overflow-hidden px-4 pb-3 pt-4 ${best ? "border-ok" : ""}`}>
                <span aria-hidden className={`absolute inset-x-0 top-0 h-[3px] ${best ? "bg-ok" : "bg-nacht"}`} />
                <p className="text-[11px] uppercase tracking-[0.14em] text-steen">{t.label}{best ? " · goedkoopst" : ""}</p>
                <p className={`mt-2 text-3xl font-bold leading-none tabular-nums ${best ? "text-ok" : "text-nacht"}`}>{formatEuro(t.cents)}</p>
                <p className="mt-1.5 truncate text-xs text-steen">{t.missing ? `${t.missing} niet gevonden` : "alles gevonden"}</p>
              </div>
            );
          })}
          <div className="card relative overflow-hidden px-4 pb-3 pt-4">
            <span aria-hidden className="absolute inset-x-0 top-0 h-[3px] bg-diep" />
            <p className="text-[11px] uppercase tracking-[0.14em] text-steen">Slim gesplitst</p>
            <p className="mt-2 text-3xl font-bold leading-none tabular-nums text-diep">{formatEuro(cmp.split)}</p>
            <p className="mt-1.5 truncate text-xs text-steen">
              {cheapestTotal && !cheapestTotal.missing && cheapestTotal.cents > cmp.split ? `${formatEuro(cheapestTotal.cents - cmp.split)} minder dan alleen ${cheapestTotal.label}` : "elk product waar het goedkoopst is"}
            </p>
          </div>
        </div>
      )}

      {swaps.length > 0 && (
        <Panel title="Goedkoper alternatief">
          <ul className="divide-y divide-lijn">
            {swaps.map((i) => (
              <li key={i.item.id} className="px-4 py-2.5 text-sm">
                <p className="text-nacht">
                  <b>{i.swap!.to.name}</b> bij {SHOPS[i.swap!.to.shop].label} in plaats van {i.swap!.from.name}
                </p>
                <p className="text-xs text-steen">
                  {formatEuro(i.swap!.to.perUnitCents!)} tegen {formatEuro(i.swap!.from.perUnitCents!)} {UNIT_LABEL[i.swap!.unit]}, {i.swap!.savingPct}% goedkoper.{" "}
                  <a href={i.swap!.to.link} target="_blank" rel="noreferrer" className="text-diep hover:underline">Bekijken</a>
                </p>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <Panel title="Lijst" aside={<ClearCheckedButton count={checked.length} />}>
        <div className="border-b border-lijn p-3">
          <AddItemsForm />
        </div>
        {rows.length === 0 ? (
          <p className="px-4 py-4 text-sm text-steen">De lijst is leeg. Zet er iets op, of kies een recept.</p>
        ) : (
          <>
            <div className="hidden grid-cols-[auto_minmax(0,1fr)_repeat(3,84px)_auto] gap-x-3 border-b border-lijn px-3 py-1.5 text-[11px] uppercase tracking-[0.14em] text-steen md:grid">
              <span className="w-5" />
              <span>Product</span>
              <span className="text-right">AH</span>
              <span className="text-right">Jumbo</span>
              <span className="text-right">Lidl</span>
              <span className="w-6" />
            </div>
            <ul className="divide-y divide-lijn">
              {[...open, ...checked].map((r) => (
                <ShoppingRow key={r.id} row={r} />
              ))}
            </ul>
          </>
        )}
      </Panel>

      <Panel title="Prijs opzoeken">
        <form action="/boodschappen" className="flex gap-2 p-3">
          <input name="q" defaultValue={q} placeholder="Bijv. olijfolie of Douwe Egberts" aria-label="Product zoeken" className="input w-full" />
          <button className="btn shrink-0">Zoeken</button>
        </form>
        {found && (
          <div className="grid gap-3 border-t border-lijn p-3 md:grid-cols-3">
            {(Object.keys(SHOPS) as ShopKey[]).map((s) => (
              <div key={s}>
                <p className="label">{SHOPS[s].label}</p>
                {found[s].length === 0 ? (
                  <p className="text-xs text-steen">Niets gevonden.</p>
                ) : (
                  <ul className="space-y-1.5">
                    {found[s].map((p) => {
                      const v = slim(p);
                      return (
                        <li key={p.link} className="text-xs">
                          <a href={p.link} target="_blank" rel="noreferrer" className="block text-grafiet hover:underline">{p.name}</a>
                          <span className="tabular-nums text-steen"><b className="text-nacht">{formatEuro(p.priceCents)}</b> · {v.sizeText}{v.perUnit ? ` · ${v.perUnit}` : ""}</span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            ))}
          </div>
        )}
      </Panel>

      <footer className="space-y-2 text-xs text-steen">
        <p>
          Prijzen van AH, Jumbo en Lidl uit Checkjebon (open data; Lidl via boodschaapje.nl)
          {status.fetchedAt ? `, bijgewerkt ${whenFmt.format(status.fetchedAt)}` : ""}. Aanbiedingen zoals de Bonus of de Lidl-folder zitten er alleen in als de winkel ze als gewone prijs toont; controleer bij twijfel in de app van de winkel.
          Klik op een regel om een ander product te kiezen; Marc OS onthoudt dat voor de volgende keer.
        </p>
        {!cmp.catalogEmpty && <SyncPricesButton />}
      </footer>
    </div>
  );
}
