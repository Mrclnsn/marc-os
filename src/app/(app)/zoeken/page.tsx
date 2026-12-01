import Link from "next/link";
import { PageHeader } from "@/components/brand";
import { Panel } from "@/components/cockpit";
import { KIND_LABEL, searchEverything, type GlobalKind } from "@/lib/global-search";

export const dynamic = "force-dynamic";
export const metadata = { title: "Zoeken" };

/** Alle resultaten van het zoekveld, per soort (1 december). */
export default async function SearchPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const q = ((await searchParams).q ?? "").trim();
  const hits = q ? await searchEverything(q, { perKind: 25, limit: 300 }) : [];
  const groups = new Map<GlobalKind, typeof hits>();
  for (const h of hits) groups.set(h.kind, [...(groups.get(h.kind) ?? []), h]);

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Overal" title="Zoeken" />
      <form action="/zoeken" role="search" className="flex gap-2">
        <input name="q" defaultValue={q} autoFocus placeholder="Zoek in alles" aria-label="Zoeken" className="input w-full max-w-xl" />
        <button className="btn-primary">Zoeken</button>
      </form>
      {q && (
        <p className="text-sm text-steen">
          {hits.length ? `${hits.length} ${hits.length === 1 ? "resultaat" : "resultaten"} voor "${q}".` : `Niets gevonden voor "${q}".`}{" "}
          <Link href={`/notities/zoeken?q=${encodeURIComponent(q)}`} className="text-diep hover:underline">Zoek ook op betekenis in de second brain →</Link>
        </p>
      )}
      <div className="grid gap-5 lg:grid-cols-2">
        {[...groups].map(([kind, list]) => (
          <Panel key={kind} title={KIND_LABEL[kind]} aside={String(list.length)}>
            <ul className="divide-y divide-lijn">
              {list.map((h) => (
                <li key={`${h.kind}-${h.id}`}>
                  <Link href={h.href} className="block px-4 py-2.5 hover:bg-parel/60">
                    <span className="block truncate text-sm font-bold text-nacht">{h.title}</span>
                    {h.sub && <span className="block truncate text-xs text-steen">{h.sub}</span>}
                  </Link>
                </li>
              ))}
            </ul>
          </Panel>
        ))}
      </div>
    </div>
  );
}
