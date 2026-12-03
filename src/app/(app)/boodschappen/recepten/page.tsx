import Link from "next/link";
import { DeleteButton } from "@/components/delete-button";
import { Swipe } from "@/components/swipe";
import { deleteRecipeAction } from "@/app/grocery-actions";
import { PageHeader } from "@/components/brand";
import { formatNear } from "@/lib/dates";
import { listRecipes } from "@/lib/groceries";
import { GroceryTabs } from "../shared";

export const dynamic = "force-dynamic";
export const metadata = { title: "Recepten" };

export default async function RecipesPage({ searchParams }: { searchParams: Promise<{ label?: string }> }) {
  const { label } = await searchParams;
  const all = await listRecipes();
  const tags = [...new Set(all.flatMap((r) => r.tags))].sort();
  const list = label ? all.filter((r) => r.tags.includes(label)) : all;
  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Leven" title="Recepten">
        <GroceryTabs active="recepten" />
      </PageHeader>
      <div className="flex flex-wrap items-center gap-2">
        <Link href="/boodschappen/recepten/nieuw" className="btn-primary">Nieuw recept</Link>
        {tags.length > 0 && (
          <span className="ml-2 flex flex-wrap gap-1.5">
            <Link href="/boodschappen/recepten" className={`chip ${!label ? "border-diep text-diep" : ""}`}>alles</Link>
            {tags.map((t) => (
              <Link key={t} href={`/boodschappen/recepten?label=${encodeURIComponent(t)}`} className={`chip ${label === t ? "border-diep text-diep" : ""}`}>{t}</Link>
            ))}
          </span>
        )}
      </div>
      {list.length === 0 ? (
        <p className="text-sm text-steen">Nog geen recepten. Bewaar je vaste gerechten, dan zet je de ingrediënten met één knop op de boodschappenlijst.</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {list.map((r) => {
            const n = r.ingredients.split("\n").filter((l) => l.trim()).length;
            return (
              <div key={r.id} className="card relative overflow-hidden transition-colors hover:border-steen">
                <Swipe label={r.title} onDelete={deleteRecipeAction.bind(null, r.id)}>
                  <div className="group relative">
                    <Link href={`/boodschappen/recepten/${r.id}`} className="block p-4 pr-10">
                      <p className="text-lg font-bold leading-snug text-nacht">{r.favorite ? "★ " : ""}{r.title}</p>
                      <p className="mt-1 text-xs text-steen">
                        {[`${r.servings} personen`, r.prepMinutes ? `${r.prepMinutes} min` : null, `${n} ingrediënten`, r.lastCookedAt ? `laatst op de lijst ${formatNear(r.lastCookedAt)}` : null].filter(Boolean).join(" · ")}
                      </p>
                      {r.tags.length > 0 && <p className="mt-2 flex flex-wrap gap-1">{r.tags.map((t) => <span key={t} className="chip text-[11px]">{t}</span>)}</p>}
                    </Link>
                    <span className="absolute right-2 top-2">
                      <DeleteButton label={r.title} confirm={`${r.title} weghalen?`} onDelete={deleteRecipeAction.bind(null, r.id)} />
                    </span>
                  </div>
                </Swipe>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
