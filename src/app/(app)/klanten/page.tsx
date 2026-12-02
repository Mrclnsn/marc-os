import { PageHeader } from "@/components/brand";
import Link from "next/link";
import { listAgreements, listClients, listClientTags } from "@/lib/data";
import { CLIENT_STATUS, type ClientStatus } from "@/lib/labels";
import { formatEuroRound } from "@/lib/money";
import { createClientAction } from "../../actions";
import { getModules } from "@/lib/settings";
import { Badge, Empty } from "@/components/ui";

type Search = { alles?: string; tag?: string; status?: string; q?: string };

function href(current: Search, patch: Partial<Search>) {
  const next = { ...current, ...patch };
  const qs = new URLSearchParams(Object.entries(next).filter(([, v]) => v) as [string, string][]).toString();
  return qs ? `/klanten?${qs}` : "/klanten";
}

const TONE: Record<ClientStatus, "ok" | "diep" | "steen"> = { lead: "diep", active: "ok", on_hold: "steen", past: "steen" };

export default async function ClientsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams;
  const status = sp.status && sp.status in CLIENT_STATUS ? (sp.status as ClientStatus) : undefined;
  const modules = await getModules();
  const [all, allTags, agreements] = await Promise.all([
    listClients({ includePast: !!sp.alles, tag: modules.dossier ? sp.tag : undefined, status }),
    listClientTags(),
    listAgreements(),
  ]);
  const tags = modules.dossier ? allTags : [];
  const q = sp.q?.trim().toLowerCase();
  const rows = q ? all.filter((r) => r.client.name.toLowerCase().includes(q) || r.primaryContact?.toLowerCase().includes(q)) : all;

  const mrr = new Map<string, number>();
  for (const a of agreements) if (a.running) mrr.set(a.clientId, (mrr.get(a.clientId) ?? 0) + a.monthlyCents);

  const active = all.filter((r) => r.client.status === "active").length;
  const leads = all.filter((r) => r.client.status === "lead").length;

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Zakelijk" title="Klanten" sub={`${active} actief · ${leads} ${leads === 1 ? "lead" : "leads"}`}>
        {!status && (
          <Link href={href(sp, { alles: sp.alles ? undefined : "1" })} className="px-2 text-sm font-bold text-diep hover:underline">
            {sp.alles ? "Verberg oud-klanten" : "Toon oud-klanten"}
          </Link>
        )}
        <a href="#nieuw" className="btn-primary">Klant toevoegen</a>
      </PageHeader>

      <div className="flex flex-wrap items-center justify-between gap-4">
        <nav className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <Link href={href(sp, { status: undefined })} className={!status ? "tab-active" : "tab"}>Alle</Link>
          {Object.entries(CLIENT_STATUS).map(([k, v]) => (
            <Link key={k} href={href(sp, { status: k, alles: undefined })} className={status === k ? "tab-active" : "tab"}>{v}</Link>
          ))}
        </nav>
        <form action="/klanten" className="w-full md:w-72">
          {sp.status && <input type="hidden" name="status" value={sp.status} />}
          {sp.alles && <input type="hidden" name="alles" value={sp.alles} />}
          {sp.tag && <input type="hidden" name="tag" value={sp.tag} />}
          <input name="q" defaultValue={sp.q} placeholder="Zoek op naam of contactpersoon" className="input w-full" />
        </form>
      </div>

      {tags.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {tags.map((t) => (
            <Link key={t} href={href(sp, { tag: sp.tag === t ? undefined : t })} className={`badge ${sp.tag === t ? "border-diep bg-diep text-op-nacht" : "border-lijn text-steen hover:text-nacht"}`}>{t}</Link>
          ))}
        </div>
      )}

      {rows.length === 0 && <Empty>Geen klanten gevonden.</Empty>}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {rows.map(({ client, openTasks, activeProjects, websiteCount, primaryContact }) => {
          const m = mrr.get(client.id) ?? 0;
          const parts = [
            activeProjects > 0 || openTasks > 0 ? `${activeProjects} ${activeProjects === 1 ? "project" : "projecten"}` : null,
            modules.websites && websiteCount > 0 ? (websiteCount === 1 ? "website" : `${websiteCount} websites`) : null,
            `${openTasks} open`,
          ].filter(Boolean);
          return (
            <Link key={client.id} href={`/klanten/${client.id}`} className="block rounded-md border border-lijn bg-vlak px-4 py-4 transition-colors hover:border-steen">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-[17px] font-bold text-nacht">{client.name}</p>
                  {(primaryContact || (modules.dossier && client.city)) && (
                    <p className="mt-0.5 truncate text-xs text-steen">{[primaryContact, modules.dossier && client.city].filter(Boolean).join(" · ")}</p>
                  )}
                </div>
                <Badge tone={TONE[client.status]}>{CLIENT_STATUS[client.status]}</Badge>
              </div>
              <div className="mt-3 flex items-center justify-between gap-3 border-t border-lijn pt-3 text-xs">
                <span className="truncate text-steen">{parts.join(" · ")}</span>
                {m > 0 && <span className="shrink-0 font-bold tabular-nums text-nacht">{formatEuroRound(m)} p/m</span>}
              </div>
              {modules.dossier && client.tags.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1">
                  {client.tags.map((t) => (
                    <span key={t} className="badge border-lijn text-steen">{t}</span>
                  ))}
                </div>
              )}
            </Link>
          );
        })}
      </div>

      <section id="nieuw" className="rounded-md border border-lijn bg-vlak">
        <header className="border-b border-lijn px-5 py-3.5">
          <h2 className="text-xs uppercase tracking-[0.18em] text-steen">Nieuwe klant</h2>
        </header>
        <form action={createClientAction} className="grid grid-cols-1 gap-2 px-5 py-4 md:grid-cols-[2fr_2fr_2fr_auto]">
          <input name="name" required placeholder="Bedrijfsnaam" className="input" />
          <input name="contactPerson" placeholder="Contactpersoon" className="input" />
          <input name="contactEmail" type="email" placeholder="E-mail contactpersoon" className="input" />
          <button className="btn-primary">Klant toevoegen</button>
        </form>
      </section>
    </div>
  );
}
