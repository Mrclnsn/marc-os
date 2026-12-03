import { after } from "next/server";
import { PageHeader } from "@/components/brand";
import { Panel } from "@/components/cockpit";
import Link from "next/link";
import { AddItemsForm, ClearCheckedButton, OfferBadge, ShoppingRow, SyncPricesButton, type ShopKey, type SlimRow } from "@/components/grocery-parts";
import { EarlierListActions, ListSettings, NewListButton } from "@/components/grocery-list-parts";
import { catalogStatus, compareList, offersStatus, listLists, listRecipes, longDate, matchList, searchProducts, shortDate, SHOPS, syncCatalog, refreshOffersIfStale, UNIT_LABEL } from "@/lib/groceries";
import { formatEuro } from "@/lib/money";
import { GroceryTabs, OffersCredit, slim } from "./shared";

export const dynamic = "force-dynamic";
export const metadata = { title: "Boodschappen" };

const whenFmt = new Intl.DateTimeFormat("nl-NL", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Amsterdam" });

/**
 * Boodschappen (1 december): de lijst met per regel de prijs bij AH, Jumbo en Lidl, totaal per winkel,
 * slim gesplitst, ruilvoorstellen en los een prijs opzoeken (?q=).
 */
export default async function GroceriesPage({ searchParams }: { searchParams: Promise<{ q?: string; lijst?: string; eerder?: string }> }) {
  const sp = await searchParams;
  const q = (sp.q ?? "").trim();
  const all = await listLists({ includeClosed: true });
  const lists = all.filter((l) => !l.closedAt);
  const earlier = all.filter((l) => l.closedAt).sort((a, b) => b.closedAt!.getTime() - a.closedAt!.getTime());
  // Alleen een open lijst op id; een onbekende of afgesloten lijst valt terug op de vaste lijst
  const list = matchList(lists, sp.lijst && /^[0-9a-f-]{36}$/i.test(sp.lijst) ? sp.lijst : null) ?? lists[0]!;
  const showEarlier = sp.eerder === "1";
  const [cmp, status, offers, recipes, found] = await Promise.all([compareList(list.id), catalogStatus(), offersStatus(), listRecipes(), q.length >= 2 ? searchProducts(q, 6) : Promise.resolve(null)]);
  if (status.stale) after(() => syncCatalog());
  else after(() => refreshOffersIfStale());
  const recipeName = new Map(recipes.map((r) => [r.id, r.title]));

  const rows: SlimRow[] = cmp.items.map((i) => ({
    id: i.item.id,
    name: i.item.name,
    amount: i.item.amount,
    qty: i.item.qty,
    checked: i.item.checked,
    recipe: i.item.recipeId ? (recipeName.get(i.item.recipeId) ?? null) : null,
    cheapest: i.cheapestShop,
    shop: i.shop,
    productName: i.item.productName ?? null,
    shops: Object.fromEntries(
      (Object.keys(SHOPS) as ShopKey[]).map((s) => {
        const p = i.shops[s];
        return [s, p ? { product: slim(p.product), chosen: p.chosen, sameFormat: p.sameFormat, alternatives: p.alternatives.map(slim) } : null];
      }),
    ) as SlimRow["shops"],
  }));
  const open = rows.filter((r) => !r.checked);
  const checked = rows.filter((r) => r.checked);
  const swaps = cmp.items.filter((i) => !i.item.checked && i.swap);
  const cheapestTotal = cmp.bestShop;

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Leven"
        title="Boodschappen"
        sub={[list.name, list.forDate ? `voor ${longDate(list.forDate)}` : null, `${open.length} op de lijst${checked.length ? ` · ${checked.length} afgevinkt` : ""}`].filter(Boolean).join(" · ")}
      >
        <GroceryTabs active="lijst" />
      </PageHeader>

      <nav aria-label="Boodschappenlijsten" className="-mt-4 flex items-center gap-2 overflow-x-auto pb-1">
        {lists.map((l) => {
          const active = l.id === list.id;
          return (
            <Link
              key={l.id}
              href={l.isDefault ? "/boodschappen" : `/boodschappen?lijst=${l.id}`}
              aria-current={active ? "page" : undefined}
              className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-sm border px-3.5 py-2 text-sm ${active ? "border-diep bg-parel font-bold text-nacht" : "border-lijn bg-vlak text-grafiet hover:border-steen"}`}
            >
              {l.name}
              {l.forDate && <span className="hidden text-xs font-normal text-steen md:inline">{shortDate(l.forDate)}</span>}
              <span className={`rounded-full px-1.5 text-xs font-bold tabular-nums ${active ? "bg-diep text-op-nacht" : "bg-parel text-grafiet"}`}>{l.open}</span>
            </Link>
          );
        })}
        <NewListButton
          earlier={[...earlier, ...lists].map((l) => ({ id: l.id, name: l.name, count: l.open + l.checked }))}
          recipes={recipes.map((r) => ({ id: r.id, title: r.title }))}
        />
        {earlier.length > 0 && (
          <Link href={showEarlier ? (list.isDefault ? "/boodschappen" : `/boodschappen?lijst=${list.id}`) : `/boodschappen?${list.isDefault ? "" : `lijst=${list.id}&`}eerder=1`} className="ml-auto shrink-0 whitespace-nowrap pl-2 text-sm text-steen hover:text-nacht">
            Eerdere lijsten ({earlier.length})
          </Link>
        )}
      </nav>

      {showEarlier && earlier.length > 0 && (
        <Panel title="Eerdere lijsten">
          <ul className="divide-y divide-lijn">
            {earlier.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                <span className="min-w-0">
                  <span className="block truncate text-sm font-bold text-nacht">{l.name}</span>
                  <span className="block text-xs text-steen">
                    {[l.forDate ? longDate(l.forDate) : null, `${l.open + l.checked} ${l.open + l.checked === 1 ? "product" : "producten"}`].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <EarlierListActions id={l.id} name={l.name} />
              </li>
            ))}
          </ul>
        </Panel>
      )}

      {!list.isDefault && (
        <Panel title="Deze lijst">
          <ListSettings list={{ id: list.id, name: list.name, forDate: list.forDate, remind: list.remind, dateLabel: list.forDate ? longDate(list.forDate) : null }} />
        </Panel>
      )}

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
                <p className="text-[11px] uppercase tracking-[0.14em] text-steen">{t.label}{best ? " · goedkoopst" : ""}</p>
                <p className={`mt-2 text-3xl font-bold leading-none tabular-nums ${best ? "text-ok" : "text-nacht"}`}>{formatEuro(t.cents)}</p>
                <p className="mt-1.5 truncate text-xs text-steen">
                  {t.missing ? [t.missing - t.otherFormat ? `${t.missing - t.otherFormat} niet gevonden` : null, t.otherFormat ? `${t.otherFormat} alleen in ander formaat` : null].filter(Boolean).join(", ") : "alles gevonden"}
                </p>
              </div>
            );
          })}
          <div className="card relative overflow-hidden px-4 pb-3 pt-4">
            <p className="text-[11px] uppercase tracking-[0.14em] text-steen">Slim gesplitst</p>
            <p className="mt-2 text-3xl font-bold leading-none tabular-nums text-diep">{formatEuro(cmp.split)}</p>
            <p className="mt-1.5 truncate text-xs text-steen">
              {cheapestTotal && !cheapestTotal.missing && cheapestTotal.cents > cmp.split ? `${formatEuro(cheapestTotal.cents - cmp.split)} minder dan alleen ${cheapestTotal.label}` : "elk product waar het goedkoopst is"}
            </p>
          </div>
        </div>
      )}

      {open.length > 0 && !cmp.catalogEmpty && cmp.plan.chosen > 0 && (
        <section className="card flex flex-wrap items-baseline gap-x-6 gap-y-2 px-4 py-3">
          <p className="text-[11px] uppercase tracking-[0.14em] text-steen">Jouw keuze</p>
          <p className="text-2xl font-bold leading-none tabular-nums text-nacht">{formatEuro(cmp.plan.cents)}</p>
          <p className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-grafiet">
            {(Object.keys(SHOPS) as ShopKey[])
              .filter((s) => cmp.plan.byShop[s])
              .map((s) => (
                <span key={s}>
                  <b className="text-nacht">{SHOPS[s].label}</b> {formatEuro(cmp.plan.byShop[s]!.cents)}
                  <span className="text-steen"> ({cmp.plan.byShop[s]!.count} {cmp.plan.byShop[s]!.count === 1 ? "product" : "producten"})</span>
                </span>
              ))}
          </p>
          <p className="text-xs text-steen">
            {cmp.plan.chosen} {cmp.plan.chosen === 1 ? "product" : "producten"} met een gekozen winkel, de rest waar het goedkoopst is
            {cmp.plan.cents > cmp.split ? `; slim gesplitst is ${formatEuro(cmp.plan.cents - cmp.split)} goedkoper` : ""}
            {cmp.plan.missing ? `; ${cmp.plan.missing} niet gevonden` : ""}.
          </p>
        </section>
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

      <Panel title={list.name} aside={<ClearCheckedButton count={checked.length} listId={list.id} />}>
        <div className="border-b border-lijn p-3">
          <AddItemsForm key={list.id} listId={list.id} placeholder={list.isDefault ? undefined : `Wat moet er op ${list.name}?`} />
        </div>
        {rows.length === 0 ? (
          <p className="px-4 py-4 text-sm text-steen">De lijst is leeg. Zet er iets op, of kies een recept.</p>
        ) : (
          <>
            <div className="hidden grid-cols-[auto_minmax(0,1fr)_repeat(3,84px)_auto_auto] gap-x-3 border-b border-lijn px-3 py-1.5 text-[11px] uppercase tracking-[0.14em] text-steen md:grid">
              <span className="w-5" />
              <span>Product</span>
              <span className="text-right">AH</span>
              <span className="text-right">Jumbo</span>
              <span className="text-right">Lidl</span>
              <span className="w-7" />
              <span className="w-7" />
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
                          {v.offer && <span className="ml-1.5"><OfferBadge offer={v.offer} /></span>}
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
          {status.fetchedAt ? `, bijgewerkt ${whenFmt.format(status.fetchedAt)}` : ""}. <OffersCredit />
          {offers.fetchedAt ? `, bijgewerkt ${whenFmt.format(offers.fetchedAt)}` : ""}: acties als 1+1 gratis en 25% korting tellen mee in de prijzen en totalen, ledenprijzen zoals Lidl Plus tellen niet mee. Indicatief; controleer bij twijfel in de app van de winkel.
          Klik op een regel om een ander product te kiezen; Marc OS onthoudt dat voor de volgende keer.
        </p>
        {!cmp.catalogEmpty && <SyncPricesButton />}
      </footer>
    </div>
  );
}
