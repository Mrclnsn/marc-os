import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/brand";
import { Panel } from "@/components/cockpit";
import { RecipeForm, RecipeToList } from "@/components/grocery-parts";
import { OffersCredit } from "../../shared";
import { compareNames, getRecipe, listLists, parseIngredient } from "@/lib/groceries";
import { formatEuro } from "@/lib/money";

export const dynamic = "force-dynamic";

export default async function RecipePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ bewerken?: string }> }) {
  const { id } = await params;
  const edit = (await searchParams).bewerken === "1";
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const r = await getRecipe(id);
  if (!r) notFound();
  const lines = r.ingredients.split("\n").map((l) => l.trim()).filter(Boolean);
  const parsed = lines.map((l) => parseIngredient(l));
  // Indicatie van de kosten: per ingrediënt de goedkoopste verpakking, per winkel opgeteld
  const [cmp, lists] = await Promise.all([compareNames(parsed.map((p, i) => ({ id: String(i), name: p.name, amount: p.amount, qty: 1, checked: false, recipeId: null }))), listLists()]);

  return (
    <div className="space-y-8">
      <PageHeader eyebrow={<Link href="/boodschappen/recepten" className="hover:text-nacht">Recepten</Link>} title={`${r.favorite ? "★ " : ""}${r.title}`}>
        <Link href={edit ? `/boodschappen/recepten/${r.id}` : `/boodschappen/recepten/${r.id}?bewerken=1`} className="btn-ghost text-sm">{edit ? "Klaar met bewerken" : "Bewerken"}</Link>
      </PageHeader>
      {edit ? (
        <Panel title="Recept bewerken">
          <div className="p-4"><RecipeForm recipe={r} /></div>
        </Panel>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[360px_minmax(0,1fr)]">
          <aside className="space-y-5">
            <Panel title="Ingrediënten" aside={`${r.servings} personen${r.prepMinutes ? ` · ${r.prepMinutes} min` : ""}`}>
              <ul className="divide-y divide-lijn">
                {parsed.map((p, i) => (
                  <li key={i} className="flex justify-between gap-3 px-4 py-2 text-sm">
                    <span className="text-nacht">{p.name}</span>
                    <span className="shrink-0 tabular-nums text-steen">{p.amount}</span>
                  </li>
                ))}
              </ul>
              <div className="border-t border-lijn p-4">
                <RecipeToList id={r.id} servings={r.servings} lists={lists.map((l) => ({ id: l.id, name: l.name }))} />
              </div>
            </Panel>
            {!cmp.catalogEmpty && (
              <Panel title="Wat kost het ongeveer">
                <ul className="divide-y divide-lijn text-sm">
                  {cmp.totals.map((t) => (
                    <li key={t.shop} className={`flex justify-between px-4 py-2 ${cmp.bestShop?.shop === t.shop ? "font-bold text-ok" : "text-grafiet"}`}>
                      <span>{t.label}{t.missing ? <span className="font-normal text-steen"> ({t.missing} niet gevonden)</span> : null}</span>
                      <span className="tabular-nums">{formatEuro(t.cents)}</span>
                    </li>
                  ))}
                </ul>
                <p className="border-t border-lijn px-4 py-2 text-xs text-steen">Hele verpakkingen, dus wat je overhoudt telt mee. Met lopende acties; <OffersCredit />.</p>
              </Panel>
            )}
          </aside>
          <div className="space-y-5">
            <Panel title="Bereiding">
              <div className="whitespace-pre-wrap p-4 text-[15px] leading-relaxed text-grafiet">{r.method || "Nog geen bereiding. Klik op Bewerken om die toe te voegen."}</div>
            </Panel>
            {(r.notes || r.url || r.tags.length > 0) && (
              <section className="card space-y-2 p-4 text-sm">
                {r.notes && <p className="whitespace-pre-wrap text-grafiet">{r.notes}</p>}
                {r.url && <a href={r.url} target="_blank" rel="noreferrer" className="block font-bold text-diep hover:underline">Origineel recept →</a>}
                {r.tags.length > 0 && <p className="flex flex-wrap gap-1">{r.tags.map((t) => <span key={t} className="chip text-[11px]">{t}</span>)}</p>}
              </section>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
