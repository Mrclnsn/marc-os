import Link from "next/link";
import { PageHeader, SectionTitle } from "@/components/brand";
import { DeleteButton } from "@/components/delete-button";
import { Swipe } from "@/components/swipe";
import { deleteTemplateAction } from "@/app/template-actions";
import { TemplateForm, TemplateUse } from "@/components/template-parts";
import { today } from "@/lib/dates";
import { formatDuration } from "@/lib/duration";
import { getOptions } from "@/lib/options";
import { listTemplates } from "@/lib/templates";

export const metadata = { title: "Sjablonen" };

/** Taaksjablonen (1 december): terugkerend werk met vaste stappen in één klik. */
export default async function TemplatesPage() {
  const [list, options] = await Promise.all([listTemplates(), getOptions()]);
  const t = today();
  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Taken" title="Sjablonen">
        <Link href="/taken" className="btn-ghost text-sm">← Taken</Link>
      </PageHeader>

      <section className="space-y-3">
        <SectionTitle aside={<span className="text-xs text-steen">{list.length}</span>}>Je sjablonen</SectionTitle>
        {list.length === 0 && <p className="text-sm text-steen">Nog geen sjablonen. Maak er hieronder een, bijvoorbeeld voor een nieuwe klant of de maandafsluiting.</p>}
        <div className="grid gap-4 lg:grid-cols-2">
          {list.map((x) => (
            <article key={x.id} className="card relative overflow-hidden">
              <Swipe label={x.name} onDelete={deleteTemplateAction.bind(null, x.id)}>
                <div className="group p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[11px] uppercase tracking-[0.14em] text-steen">{x.area === "prive" ? "Privé" : "Zakelijk"}{x.estimateMin ? ` · ${formatDuration(x.estimateMin)}` : ""}</p>
                      <h2 className="text-[17px] font-bold text-nacht">{x.name}</h2>
                      <p className="text-sm text-steen">Taak: {x.title}</p>
                    </div>
                    <DeleteButton label={x.name} confirm={`Sjabloon "${x.name}" weghalen? Taken die je ermee maakte, blijven staan.`} onDelete={deleteTemplateAction.bind(null, x.id)} />
                  </div>
                  {x.subtasks.length > 0 && (
                    <ol className="mt-3 list-decimal space-y-0.5 pl-5 text-sm text-grafiet">
                      {x.subtasks.map((st, i) => <li key={i}>{st}</li>)}
                    </ol>
                  )}
                  <div className="mt-4 border-t border-lijn pt-3">
                    <TemplateUse id={x.id} clients={options.clients} projects={options.projects} today={t} />
                  </div>
                  <details className="mt-3">
                    <summary className="cursor-pointer text-xs text-steen">Aanpassen</summary>
                    <div className="mt-3"><TemplateForm tpl={{ ...x, subtasks: x.subtasks ?? [] }} /></div>
                  </details>
                </div>
              </Swipe>
            </article>
          ))}
        </div>
      </section>

      <section className="space-y-3">
        <SectionTitle>Nieuw sjabloon</SectionTitle>
        <div className="card p-4"><TemplateForm /></div>
      </section>
    </div>
  );
}
